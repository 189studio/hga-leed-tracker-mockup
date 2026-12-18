/* Shared comments + "Top 3 outcomes" tab.
   Storage: Supabase (see supabase-setup.sql). Keys live in config.js.
   Anyone with the link can read, comment and write. No login. */
(function () {
  const CFG = window.CX_CONFIG || {};
  const PAGE = CFG.page || "page";
  const ready = !!(CFG.url && CFG.key && window.supabase);
  const db = ready ? window.supabase.createClient(CFG.url, CFG.key) : null;

  let comments = [];          // all comments for this page
  let outcomes = {};          // "row:field" -> {value, updated_by, updated_at}
  let view = "";              // current view key
  let openKey = null;         // section key whose thread is open, or "*" for all
  let labels = {};            // section key -> heading label
  let quotes = {};            // markup key -> highlighted text

  const FIELDS = [
    ["outcome", "Outcome"],
    ["measure", "How we will know we achieved it"],
    ["tracking", "How we will track and document it"]
  ];

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const getName = () => localStorage.getItem("cx-name") || "";
  const setName = n => localStorage.setItem("cx-name", n.trim());
  function when(iso) {
    const d = new Date(iso), s = (Date.now() - d) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + " min ago";
    if (s < 86400) return Math.floor(s / 3600) + " h ago";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  }
  const countFor = key => comments.filter(c => c.section === key).length;

  // ---------- data ----------
  async function loadComments() {
    if (!db) return;
    const { data, error } = await db.from("comments").select("*").eq("page", PAGE).order("created_at");
    if (!error) { comments = data; data.forEach(c => { if (c.label && !labels[c.section]) labels[c.section] = c.label; if (c.quote) quotes[c.section] = c.quote; }); refreshBadges(); highlight(); if (openKey) renderDrawer(); }
  }
  async function loadOutcomes() {
    if (!db) return;
    const { data, error } = await db.from("outcomes").select("*").eq("page", PAGE);
    if (!error) { data.forEach(o => { const k = o.row_n + ":" + o.field, l = outcomes[k]; if (!(l && l.local && new Date(l.updated_at) > new Date(o.updated_at))) outcomes[k] = o; }); fillOutcomes(); }
  }
  async function postComment(section, label, author, body) {
    const { error } = await db.from("comments").insert({ page: PAGE, section, label, author, body, quote: quotes[section] || null });
    if (error) throw error;
    await loadComments();
  }
  // Every keystroke in Top 3 outcomes is also kept in this browser, so nothing typed is lost
  // even if the shared database is down or not set up.
  const LOCAL = "cx-outcomes-" + PAGE;
  const localGet = () => { try { return JSON.parse(localStorage.getItem(LOCAL)) || {}; } catch (e) { return {}; } };
  function localSave(row, field, value) { const all = localGet(); all[row + ":" + field] = { value, updated_at: new Date().toISOString() }; localStorage.setItem(LOCAL, JSON.stringify(all)); }
  function loadLocal() { const all = localGet(); Object.keys(all).forEach(k => { if (!outcomes[k]) outcomes[k] = { ...all[k], local: true }; }); }

  const saveTimers = {};
  function saveOutcome(row, field, value, statusEl) {
    clearTimeout(saveTimers[row + field]);
    if (!db) { statusEl.textContent = "Saved in this browser only. Others can't see it."; statusEl.classList.add("cx-warn"); return; }
    statusEl.textContent = "Saving…"; statusEl.classList.remove("cx-warn");
    saveTimers[row + field] = setTimeout(async () => {
      const rec = { page: PAGE, row_n: row, field, value, updated_by: getName() || null, updated_at: new Date().toISOString() };
      const { error } = await db.from("outcomes").upsert(rec, { onConflict: "page,row_n,field" });
      if (error) { statusEl.textContent = "Not shared yet: kept in this browser. Check your connection."; statusEl.classList.add("cx-warn"); return; }
      outcomes[row + ":" + field] = rec;
      statusEl.textContent = stamp(rec);
    }, 600);
  }
  const stamp = o => o && o.local ? "Saved in this browser only" : o && o.updated_at ? `Saved ${when(o.updated_at)}${o.updated_by ? " · " + o.updated_by : ""}` : "";

  function subscribe() {
    if (!db) return;
    db.channel("cx-" + PAGE)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "comments", filter: `page=eq.${PAGE}` }, p => {
        if (!comments.some(c => c.id === p.new.id)) { comments.push(p.new); if (p.new.label) labels[p.new.section] = labels[p.new.section] || p.new.label; if (p.new.quote) quotes[p.new.section] = p.new.quote; refreshBadges(); highlight(); if (openKey) renderDrawer(); }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "outcomes", filter: `page=eq.${PAGE}` }, p => {
        if (!p.new) return; outcomes[p.new.row_n + ":" + p.new.field] = p.new; fillOutcomes();
      })
      .subscribe();
    setInterval(() => { loadComments(); loadOutcomes(); }, 30000); // fallback if live updates drop
  }

  // ---------- comment buttons on every section ----------
  function addBtn(host, label, seen) {
    let key = view + "/" + slug(label);
    seen[key] = (seen[key] || 0) + 1; if (seen[key] > 1) key += "-" + seen[key];
    labels[key] = label;
    const b = el("button", "cx-btn"); b.type = "button"; b.dataset.cxKey = key;
    b.title = "Comment on this section"; b.setAttribute("aria-label", "Comments on " + label);
    host.appendChild(b);
  }
  function decorate() {
    const main = document.getElementById("main"); if (!main) return;
    const seen = {};
    main.querySelectorAll("h1, h2, h3, h4, h5").forEach(h => {
      if (h.closest("[data-cx-skip]") || h.querySelector(".cx-btn")) return;
      const label = h.textContent.replace(/\s+/g, " ").trim(); if (!label) return;
      addBtn(h, label, seen);
    });
    // cards with no heading of their own get a button in the top-right corner
    main.querySelectorAll(".card").forEach(c => {
      if (c.closest("[data-cx-skip], #cx-outcomes, .doclist") || c.querySelector("h1, h2, h3, h4, h5, .cx-btn")) return;
      const t = c.querySelector("b, strong, .t");
      const label = (t ? t.textContent : c.textContent).replace(/\s+/g, " ").trim().slice(0, 80); if (!label) return;
      c.classList.add("cx-rel"); addBtn(c, label, seen);
      c.lastChild.classList.add("cx-corner");
    });
    refreshBadges();
    highlight();
  }

  // ---------- markup: highlight text and comment on it ----------
  function hash(str) { let h = 5381; for (const ch of str) h = (h * 33 ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); }
  function textNodes(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n =>
      n.parentElement.closest(".cx-btn, .cx-mark, textarea, script, style, #cx-outcomes") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const out = []; while (w.nextNode()) out.push(w.currentNode); return out;
  }
  function wrap(node, start, len, key) {
    const r = document.createRange(); r.setStart(node, start); r.setEnd(node, start + len);
    const m = el("mark", "cx-mark"); m.dataset.cxKey = key; m.title = "Open comments on this text";
    try { r.surroundContents(m); } catch (e) {}
  }
  function highlight() {
    const main = document.getElementById("main"); if (!main || !view) return;
    const prefix = view + "/q/";
    Object.keys(quotes).filter(k => k.startsWith(prefix) && countFor(k) && !main.querySelector(`.cx-mark[data-cx-key="${k}"]`)).forEach(k => {
      const q = quotes[k].replace(/\s+/g, " ").trim(); if (!q) return;
      const nodes = textNodes(main);
      for (const n of nodes) { const i = n.data.indexOf(q); if (i >= 0) return wrap(n, i, q.length, k); }
      const head = q.slice(0, Math.min(q.length, 30)); // selection crossed formatting: mark its start
      for (const n of nodes) { const i = n.data.indexOf(head); if (i >= 0) { const rest = n.data.length - i; return wrap(n, i, Math.min(rest, q.length), k); } }
    });
  }
  let selBtn;
  function showSelBtn() {
    const sel = window.getSelection(); const main = document.getElementById("main");
    if (selBtn) selBtn.hidden = true;
    if (window.Collab.quiet) return;
    if (!sel || sel.isCollapsed || !main || !main.contains(sel.anchorNode)) return;
    if (sel.anchorNode.parentElement && sel.anchorNode.parentElement.closest("textarea, input, #cx-outcomes")) return;
    const text = sel.toString().replace(/\s+/g, " ").trim(); if (text.length < 3) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (!selBtn) { selBtn = el("button", "cx-selbtn"); selBtn.type = "button"; selBtn.textContent = "Comment on this text"; document.body.appendChild(selBtn); }
    selBtn.dataset.quote = text.slice(0, 500);
    selBtn.style.top = Math.max(8, r.top - 40) + "px"; selBtn.style.left = Math.min(window.innerWidth - 190, Math.max(8, r.left + r.width / 2 - 85)) + "px";
    selBtn.hidden = false;
  }
  function startMarkup(quote) {
    const key = view + "/q/" + hash(quote + Date.now());
    quotes[key] = quote; labels[key] = "“" + (quote.length > 90 ? quote.slice(0, 90) + "…" : quote) + "”";
    window.getSelection().removeAllRanges(); selBtn.hidden = true;
    open(key);
  }

  function refreshBadges() {
    document.querySelectorAll(".cx-btn").forEach(b => {
      const n = countFor(b.dataset.cxKey);
      b.innerHTML = `<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h11A1.5 1.5 0 0 1 17 4.5v8a1.5 1.5 0 0 1-1.5 1.5H8l-4 3v-3h0.5A1.5 1.5 0 0 1 3 12.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>${n ? `<span>${n}</span>` : ""}`;
      b.classList.toggle("has", n > 0);
    });
    const all = $("#cx-all"); if (all) all.querySelector("span").textContent = comments.length ? `All comments (${comments.length})` : "All comments";
  }

  // ---------- drawer ----------
  function buildShell() {
    const d = el("aside", "cx-drawer"); d.id = "cx-drawer"; d.hidden = true; d.setAttribute("aria-label", "Comments");
    document.body.appendChild(d);
    const all = el("button", "cx-all"); all.id = "cx-all"; all.type = "button";
    all.innerHTML = `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h11A1.5 1.5 0 0 1 17 4.5v8a1.5 1.5 0 0 1-1.5 1.5H8l-4 3v-3h0.5A1.5 1.5 0 0 1 3 12.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><span>All comments</span>`;
    document.body.appendChild(all);
  }
  function open(key) { openKey = key; renderDrawer(); $("#cx-drawer").hidden = false; document.body.classList.add("cx-open"); }
  function close() { openKey = null; $("#cx-drawer").hidden = true; document.body.classList.remove("cx-open"); }

  function thread(key, withForm) {
    const wrap = el("div", "cx-thread");
    const list = comments.filter(c => c.section === key);
    if (!list.length) wrap.appendChild(el("p", "cx-empty", "No comments yet. Start the discussion."));
    list.forEach(c => {
      const item = el("div", "cx-c");
      const meta = el("div", "cx-meta"); meta.appendChild(el("b", null, c.author)); meta.appendChild(el("span", null, when(c.created_at)));
      item.appendChild(meta); item.appendChild(el("p", null, c.body)); wrap.appendChild(item);
    });
    if (withForm) {
      const f = el("form", "cx-form");
      f.innerHTML = `<label>Your name<input name="n" maxlength="60" required autocomplete="name"></label>
        <label>Comment<textarea name="b" rows="4" maxlength="4000" required></textarea></label>
        <div class="cx-row"><button type="submit">Post</button><span class="cx-msg" role="status"></span></div>`;
      f.n.value = getName();
      f.addEventListener("submit", async e => {
        e.preventDefault();
        const name = f.n.value.trim(), body = f.b.value.trim(); if (!name || !body) return;
        setName(name); const msg = f.querySelector(".cx-msg"); msg.textContent = "Posting…";
        try { await postComment(key, labels[key] || key, name, body); f.b.value = ""; msg.textContent = ""; }
        catch (err) { msg.textContent = "Not posted. Try again."; }
      });
      wrap.appendChild(f);
    }
    return wrap;
  }
  function renderDrawer() {
    const d = $("#cx-drawer"); d.innerHTML = "";
    const head = el("div", "cx-head");
    const title = el("div", "cx-title");
    title.appendChild(el("small", null, openKey === "*" ? "Everything discussed on this page" : "Comments on"));
    title.appendChild(el("b", null, openKey === "*" ? "All comments" : (labels[openKey] || openKey)));
    const x = el("button", "cx-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close comments"); x.dataset.cxClose = "1";
    head.appendChild(title); head.appendChild(x); d.appendChild(head);
    const body = el("div", "cx-body"); d.appendChild(body);
    if (!db) { body.appendChild(el("div", "cx-alert", "Comments are turned off: the shared database isn't connected yet, so comments can't be posted or seen.")); return; }
    if (openKey === "*") {
      const keys = [...new Set(comments.map(c => c.section))];
      if (!keys.length) body.appendChild(el("p", "cx-empty", "No comments yet. Use the speech-bubble button next to any heading or card, or select any text and choose “Comment on this text”."));
      keys.forEach(k => {
        const g = el("section", "cx-group");
        const h = el("button", "cx-glabel", labels[k] || k); h.type = "button"; h.dataset.cxKey = k; h.title = "Reply in this thread";
        g.appendChild(h); g.appendChild(thread(k, false)); body.appendChild(g);
      });
    } else {
      if (quotes[openKey]) body.appendChild(el("blockquote", "cx-quote", quotes[openKey]));
      body.appendChild(thread(openKey, true));
    }
  }

  // ---------- Meeting files tab ----------
  function filesView(title, lede) {
    const files = window.CX_FILES || [];
    return `<div class="cx-out"><h2>${title || "Meeting files"}</h2>
      <p class="cx-lead">${lede || "The documents that go with this mockup. Word and Excel files download; pages marked “opens in browser” open in a new tab."}</p>
      <div class="cx-files">${files.map(f => `<a class="cx-file" href="${f.href}" ${f.web ? 'target="_blank" rel="noopener"' : "download"}>
        <span class="cx-ext cx-${f.ext}">${f.ext.toUpperCase()}</span>
        <span class="cx-fname">${f.name}<small>${f.web ? "Opens in browser" : "Download"} · ${f.size}</small></span></a>`).join("")}</div></div>`;
  }

  // ---------- Top 3 outcomes tab ----------
  function outcomesView(intro) {
    return `<div class="cx-out" id="cx-outcomes">
      <h2>Top 3 outcomes</h2>
      ${db ? "" : `<div class="cx-alert" role="alert"><b>Not shared yet.</b> The shared database isn't connected, so what you type here is saved only in this browser. Other people won't see it.</div>`}
      <p class="cx-lead">${intro}</p>
      ${[1, 2, 3].map(n => `<div class="cx-card" data-row="${n}">
        <h3>Outcome ${n}</h3>
        ${FIELDS.map(([f, l]) => `<label class="cx-field"><span>${l}</span>
          <textarea rows="3" data-row="${n}" data-field="${f}" maxlength="4000"></textarea>
          <small class="cx-stamp" data-stamp="${n}:${f}"></small></label>`).join("")}
      </div>`).join("")}
    </div>`;
  }
  function fillOutcomes() {
    document.querySelectorAll("#cx-outcomes textarea").forEach(t => {
      const o = outcomes[t.dataset.row + ":" + t.dataset.field];
      if (o && document.activeElement !== t && t.value !== (o.value || "")) t.value = o.value || "";
      const s = document.querySelector(`[data-stamp="${t.dataset.row}:${t.dataset.field}"]`);
      if (s && document.activeElement !== t) s.textContent = stamp(o);
    });
  }

  // ---------- events ----------
  document.addEventListener("click", e => {
    if (e.target.closest(".cx-file")) { e.stopPropagation(); return; } // let downloads through
    if (selBtn && e.target === selBtn) { e.stopPropagation(); return startMarkup(selBtn.dataset.quote); }
    const t = e.target.closest(".cx-btn, .cx-mark, .cx-glabel, #cx-all, [data-cx-close], #cx-drawer");
    if (!t) return;
    e.stopPropagation(); // keep the mockup's own click handler out of it
    if (t.dataset.cxClose) return close();
    if (t.id === "cx-all") return openKey === "*" ? close() : open("*");
    if (t.dataset.cxKey) { e.preventDefault(); return open(t.dataset.cxKey); }
  }, true);
  document.addEventListener("input", e => {
    const t = e.target; if (!t.matches("#cx-outcomes textarea")) return;
    localSave(+t.dataset.row, t.dataset.field, t.value);
    saveOutcome(+t.dataset.row, t.dataset.field, t.value, document.querySelector(`[data-stamp="${t.dataset.row}:${t.dataset.field}"]`));
  });
  document.addEventListener("mouseup", e => { if (!(e.target.closest && e.target.closest(".cx-selbtn, #cx-drawer"))) setTimeout(showSelBtn, 0); });
  document.addEventListener("keyup", e => { if (e.shiftKey) showSelBtn(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && openKey) close(); });

  // ---------- public hooks used by the page ----------
  window.Collab = {
    db, page: PAGE,
    get view() { return view; },
    quiet: false,               // edit.js sets this while you are editing text
    outcomesView,
    filesView,
    after(viewKey) { view = viewKey; decorate(); if (document.getElementById("cx-outcomes")) fillOutcomes(); }
  };

  function start() { loadLocal(); buildShell(); loadComments(); loadOutcomes(); subscribe(); decorate(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
