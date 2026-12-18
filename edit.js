/* Owner-only text editing.
   Everyone sees saved edits. Only signed-in accounts listed in the "editors" table can save them
   (enforced by the database rules in supabase-setup.sql, not just by this page).
   Open the page with ?edit at the end of the link to see the "Edit text" button. */
(function () {
  const C = window.Collab;
  if (!C || !C.db) return;
  if (window.CX_CONFIG && window.CX_CONFIG.edit === false) return;  // editing switched off for this site (config.js)
  const db = C.db, PAGE = C.page;
  // OPEN = anyone with the link sees "Edit text" and can edit, no sign-in (the database allows it too; see supabase-setup.sql).
  // Set to false, and drop the "open mode" policies, to go back to editors-only.
  const OPEN = true;

  // Never edit our own controls, form fields or drawings.
  const SKIP = "script, style, textarea, input, select, option, svg, .cx-btn, .cx-selbtn, .cx-drawer, .cx-all, .cx-epill, .cx-epanel, .cx-file, .toast";
  const INLINE = /^(B|STRONG|I|EM|SMALL|SPAN|A|CODE|U|MARK|SUB|SUP)$/;
  const CACHE = "cx-edits-" + PAGE;

  let edits = {};       // key -> saved row {key, scope, original, html, updated_at}
  let originals = {};   // key -> original html, for restoring
  let session = null, isEditor = false, editing = false, active = null, hover = null;
  let panelOpen = false, note = "";
  const wanted = /[?&#]edit\b/.test(location.href);

  // ---------- helpers ----------
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function hash(str) { let h = 5381; for (const ch of str) h = (h * 33 ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); }
  function textBearing(e) { for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim()) return true; return false; }
  function clean(e) {
    const c = e.cloneNode(true);
    c.querySelectorAll(".cx-btn").forEach(n => n.remove());
    c.querySelectorAll("mark.cx-mark").forEach(m => m.replaceWith(...m.childNodes));
    c.querySelectorAll("[contenteditable], .cx-hover, .cx-active").forEach(n => { n.removeAttribute("contenteditable"); n.classList.remove("cx-hover", "cx-active"); if (!n.className) n.removeAttribute("class"); });
    return c.innerHTML.replace(/\s+/g, " ").trim();
  }
  const scopeOf = e => e.closest("#main") ? (C.view || "main") : "frame";
  const keyOf = e => hash(scopeOf(e) + "|" + e.tagName + "|" + clean(e));
  const plain = html => { const d = document.createElement("div"); d.innerHTML = html; return d.textContent.replace(/\s+/g, " ").trim(); };
  function sanitize(html) {
    const t = document.createElement("template"); t.innerHTML = html;
    t.content.querySelectorAll("script, style, iframe, object, embed, link, meta").forEach(n => n.remove());
    t.content.querySelectorAll("*").forEach(n => [...n.attributes].forEach(a => {
      if (/^on/i.test(a.name) || a.name === "contenteditable" || (/^(href|src|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
    }));
    return t.innerHTML;
  }
  function setHtml(e, html) {
    const keep = [...e.querySelectorAll(":scope > .cx-btn")];
    e.innerHTML = sanitize(html); keep.forEach(b => e.appendChild(b));
  }
  function candidates() {
    const out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, { acceptNode: e =>
      e.matches(SKIP) || e.dataset.cxOrig ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    while (w.nextNode()) if (textBearing(w.currentNode) || w.currentNode.matches("ol, ul")) out.push(w.currentNode);
    return out;
  }

  // ---------- show saved edits on the page ----------
  function apply() {
    if (!Object.keys(edits).length) return;
    for (const e of candidates()) {
      if (!e.isConnected || e === active || e.closest("[data-cx-orig]")) continue;
      const k = keyOf(e), r = edits[k]; if (!r) continue;
      originals[k] = originals[k] || clean(e);
      setHtml(e, r.html); e.dataset.cxOrig = k;
    }
  }
  // Pages redraw parts of themselves as you click around; re-apply edits before the browser paints.
  const watch = () => new MutationObserver(() => apply()).observe(document.body, { childList: true, subtree: true });

  function remember() { try { localStorage.setItem(CACHE, JSON.stringify(edits)); } catch (e) {} }
  function upsertLocal(r) {
    edits[r.key] = r; remember();
    document.querySelectorAll(`[data-cx-orig="${r.key}"]`).forEach(e => { if (e !== active) setHtml(e, r.html); });
    apply(); renderPanel();
  }
  function removeLocal(key) {
    const r = edits[key]; delete edits[key]; remember();
    document.querySelectorAll(`[data-cx-orig="${key}"]`).forEach(e => {
      setHtml(e, originals[key] || (r && r.original) || e.innerHTML); delete e.dataset.cxOrig;
    });
    renderPanel();
  }
  async function load() {
    const { data, error } = await db.from("text_edits").select("*").eq("page", PAGE);
    if (error) return;
    const fresh = {}; data.forEach(r => fresh[r.key] = r);
    Object.keys(edits).filter(k => !fresh[k]).forEach(removeLocal);
    data.forEach(r => { if (!edits[r.key] || edits[r.key].html !== r.html) upsertLocal(r); });
    edits = fresh; remember(); renderPanel();
  }

  // ---------- saving ----------
  async function save(e, key, original, html) {
    const row = { page: PAGE, key, scope: scopeOf(e), original, html, updated_at: new Date().toISOString() };
    const { error } = await db.from("text_edits").upsert(row, { onConflict: "page,key" });
    if (error) { say(error.code === "42501" ? "Not saved: this account isn't allowed to edit, or you were signed out. Sign in again." : "Not saved: " + error.message); return false; }
    originals[key] = original; upsertLocal(row); say("Saved. Everyone with the link sees it.");
    e.classList.add("cx-saved"); setTimeout(() => e.classList.remove("cx-saved"), 1200); return true;
  }
  async function restore(key) {
    const { error } = await db.from("text_edits").delete().eq("page", PAGE).eq("key", key);
    if (error) { say("Not restored: " + error.message); return; }
    removeLocal(key); say("Original text restored.");
  }

  // ---------- editing ----------
  function pick(t) {
    let e = t && (t.nodeType === 1 ? t : t.parentElement);
    if (!e || e.closest(SKIP) || !e.closest("body")) return null;
    const done = e.closest("[data-cx-orig]"); if (done) return done;
    if (!textBearing(e)) return null;
    while (e.parentElement && INLINE.test(e.tagName) && textBearing(e.parentElement) && !e.parentElement.closest(SKIP)) e = e.parentElement;
    // a list item: edit the whole list, so Enter can add an item
    const li = e.closest("li"), list = li && li.parentElement;
    if (list && list.matches("ol, ul") && !list.closest(SKIP) && !li.querySelector("button, a, select, input")) return list.closest("[data-cx-orig]") || list;
    return e;
  }
  function begin(e) {
    if (active) finish(true);
    const key = e.dataset.cxOrig || keyOf(e);
    const orig = e.dataset.cxOrig ? (originals[key] || (edits[key] && edits[key].original) || clean(e)) : clean(e);
    e._cx = { key, orig, before: e.innerHTML, btns: [...e.querySelectorAll(".cx-btn")] };
    e._cx.btns.forEach(b => b.remove());
    e.querySelectorAll("mark.cx-mark").forEach(m => m.replaceWith(...m.childNodes));
    e.classList.remove("cx-hover"); e.classList.add("cx-active");
    e.contentEditable = "true"; active = e; e.focus();
    say(e.matches("ol, ul") ? "Editing a list. Enter adds an item; click outside to save; Esc cancels." : "Editing this text. Enter saves, Esc cancels, Shift+Enter adds a line break.");
  }
  async function finish(keep) {
    const e = active; if (!e) return; active = null;
    e.removeAttribute("contenteditable"); e.classList.remove("cx-active");
    const { key, orig, before, btns } = e._cx; delete e._cx;
    if (!keep) { e.innerHTML = before; say(""); return; }
    const html = sanitize(clean(e));
    btns.forEach(b => e.appendChild(b));
    const current = edits[key] ? edits[key].html : orig;
    if (html === current) { say(""); return; }
    if (html === orig) return restore(key);
    e.dataset.cxOrig = key;
    if (!(await save(e, key, orig, html))) { e.innerHTML = before; if (!edits[key]) delete e.dataset.cxOrig; }
  }

  // While a piece of text is being edited, keep the mockup's own click and key handlers out of it.
  const guard = ev => { if (active && active.contains(ev.target)) ev.stopImmediatePropagation(); };
  ["click", "mousedown", "mouseup", "keyup", "input", "change", "submit", "dblclick"].forEach(t => document.addEventListener(t, guard, true));
  document.addEventListener("keydown", ev => {
    if (!active || !active.contains(ev.target)) return;
    ev.stopImmediatePropagation();
    const isList = active.matches("ol, ul");
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); active.blur(); }
    else if (ev.key === "Enter" && !ev.shiftKey && !isList) { ev.preventDefault(); active.blur(); }
    else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
  }, true);
  document.addEventListener("focusout", ev => { if (active && ev.target === active) finish(true); }, true);
  document.addEventListener("paste", ev => {
    if (!active || !active.contains(ev.target)) return;
    ev.preventDefault(); document.execCommand("insertText", false, (ev.clipboardData || window.clipboardData).getData("text/plain"));
  }, true);
  const CLICKY = "button, a, select, summary, label, [data-view], [data-page], [data-task], [data-act], [data-doc], [data-ver], [data-phase], [data-ask]";
  document.addEventListener("click", ev => {
    if (!editing || (active && active.contains(ev.target))) return;
    if (ev.target.closest(".cx-epill, .cx-estatus")) return;
    const e = pick(ev.target); if (!e || e.closest(CLICKY)) return;
    ev.preventDefault(); ev.stopImmediatePropagation(); begin(e);
  }, true);
  document.addEventListener("dblclick", ev => {
    if (!editing || active) return;
    const e = pick(ev.target); if (!e) return;
    ev.preventDefault(); ev.stopImmediatePropagation(); begin(e);
  }, true);
  document.addEventListener("mouseover", ev => {
    if (!editing || active) return;
    const e = pick(ev.target);
    if (hover && hover !== e) hover.classList.remove("cx-hover");
    hover = e; if (e) e.classList.add("cx-hover");
  });

  // ---------- sign in, mode switch, list of changes ----------
  let sayTimer;
  function say(t) {
    note = t; const n = document.querySelector(".cx-enote"); if (n) n.textContent = t;
    if (/^Not /.test(t)) { const p = document.querySelector(".cx-epill"); if (p) { p.textContent = "Not saved"; p.classList.add("bad"); clearTimeout(sayTimer); sayTimer = setTimeout(() => { p.classList.remove("bad"); renderPill(); }, 3000); } }
  }
  function setEditing(on) {
    editing = on && isEditor; C.quiet = editing;
    document.body.classList.toggle("cx-editing", editing);
    if (!editing && hover) { hover.classList.remove("cx-hover"); hover = null; }
    if (!editing && active) finish(true);
    renderPill(); renderPanel();
  }
  function renderPill() {
    let p = document.querySelector(".cx-epill");
    const show = OPEN || wanted || session;
    if (!show) { if (p) p.remove(); return; }
    if (!p) { p = el("button", "cx-epill"); p.type = "button"; document.body.appendChild(p);
      p.addEventListener("click", () => {
        if (OPEN) { setEditing(!editing); return; }
        if (editing) { panelOpen = false; setEditing(false); return; }
        panelOpen = true; if (isEditor) setEditing(true); else renderPanel();
      }); }
    p.textContent = editing ? "Done editing" : "Edit text";
    p.classList.toggle("on", editing);
    p.title = editing ? "Click any text to change it. Enter saves, Shift+Enter adds a line, Esc cancels. In a list, Enter adds an item and clicking outside saves. Double-click a button or tab to change its label." : "Turn on text editing";
  }
  function renderPanel() {
    let d = document.querySelector(".cx-epanel");
    if (!panelOpen || OPEN) { if (d) d.remove(); return; }
    if (!d) { d = el("aside", "cx-epanel"); d.setAttribute("aria-label", "Edit text"); document.body.appendChild(d); }
    d.innerHTML = "";
    const head = el("div", "cx-ehead");
    head.appendChild(el("b", null, editing ? "Editing text" : "Edit text"));
    const x = el("button", "cx-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    x.onclick = () => { panelOpen = false; setEditing(false); };
    head.appendChild(x); d.appendChild(head);
    const body = el("div", "cx-ebody"); d.appendChild(body);

    if (!session && !OPEN) {
      body.appendChild(el("p", null, "Sign in to edit the text on this page. We email you a sign-in link; no password."));
      const f = el("form", "cx-form");
      f.innerHTML = `<label>Your email<input name="e" type="email" required autocomplete="email"></label>
        <div class="cx-row"><button type="submit">Email me a link</button><span class="cx-msg" role="status"></span></div>`;
      f.onsubmit = async ev => {
        ev.preventDefault(); const m = f.querySelector(".cx-msg"); m.textContent = "Sending…";
        const { error } = await db.auth.signInWithOtp({ email: f.e.value.trim(), options: { emailRedirectTo: location.origin + location.pathname + "?edit=1" } });
        m.textContent = error ? "Couldn't send: " + error.message : "Check your email and click the link. It brings you back here, signed in.";
      };
      body.appendChild(f); return;
    }
    if (!isEditor) {
      body.appendChild(el("p", null, "You're signed in, but this account can't edit text on these pages."));
      body.appendChild(signOut()); return;
    }
    if (!editing) {
      const go = el("button", "cx-ego", "Start editing"); go.type = "button"; go.onclick = () => setEditing(true);
      body.appendChild(go);
    } else {
      body.appendChild(el("p", "cx-etip", "Double-click any text to change it. Enter saves, Esc cancels. Single clicks still work as normal, so you can move between tabs."));
    }
    body.appendChild(el("p", "cx-enote", note));

    const list = Object.values(edits).sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
    body.appendChild(el("h4", null, list.length ? `Changes on this page (${list.length})` : "No changes on this page yet"));
    list.forEach(r => {
      const item = el("div", "cx-echange");
      item.appendChild(el("small", null, r.scope === "frame" ? "Header, menu or pop-up" : "Tab: " + r.scope));
      item.appendChild(el("s", null, plain(r.original || "")));
      item.appendChild(el("span", null, plain(r.html) || "(text removed)"));
      const row = el("div", "cx-erow");
      const there = document.querySelector(`[data-cx-orig="${r.key}"]`);
      if (there) { const s = el("button", null, "Show"); s.type = "button"; s.onclick = () => { there.scrollIntoView({ behavior: "smooth", block: "center" }); there.classList.add("cx-flash"); setTimeout(() => there.classList.remove("cx-flash"), 1600); }; row.appendChild(s); }
      const u = el("button", null, "Restore original"); u.type = "button"; u.onclick = () => restore(r.key); row.appendChild(u);
      item.appendChild(row); body.appendChild(item);
    });
    if (session) body.appendChild(signOut());
  }
  function signOut() {
    const b = el("button", "cx-elink", "Sign out"); b.type = "button";
    b.onclick = async () => { setEditing(false); await db.auth.signOut(); };
    return b;
  }
  async function checkEditor() {
    isEditor = OPEN;
    if (!OPEN && session) {
      const { data } = await db.from("editors").select("user_id").eq("user_id", session.user.id).maybeSingle();
      isEditor = !!data;
    }
    if (!isEditor) setEditing(false);
    if (session && wanted && /access_token|edit=1/.test(location.href)) panelOpen = true;
    renderPill(); renderPanel();
  }

  // ---------- start ----------
  try { edits = JSON.parse(localStorage.getItem(CACHE)) || {}; } catch (e) { edits = {}; }
  const domReady = new Promise(r => document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", r) : r());
  db.auth.onAuthStateChange((ev, s) => { session = s; domReady.then(() => setTimeout(checkEditor, 0)); });
  db.channel("cx-edits-" + PAGE)
    .on("postgres_changes", { event: "*", schema: "public", table: "text_edits" }, p => {
      if (p.eventType === "DELETE") { if (p.old && p.old.key && edits[p.old.key] && (!p.old.page || p.old.page === PAGE)) removeLocal(p.old.key); return; }
      if (p.new && p.new.page === PAGE) upsertLocal(p.new);
    })
    .subscribe();
  const startUp = () => { watch(); apply(); load(); if (OPEN) checkEditor(); else renderPill(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp); else startUp();
})();
