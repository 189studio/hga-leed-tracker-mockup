-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Creates the two tables both mockup pages share, lets anyone with the
-- link read and add (no deleting), and turns on live updates.

create table if not exists public.comments (
  id         bigint generated always as identity primary key,
  page       text not null check (char_length(page) <= 40),
  section    text not null check (char_length(section) <= 200),
  label      text check (char_length(label) <= 200),
  author     text not null check (char_length(author) between 1 and 60),
  body       text not null check (char_length(body) between 1 and 4000),
  quote      text check (char_length(quote) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists public.outcomes (
  page       text not null check (char_length(page) <= 40),
  row_n      int  not null check (row_n between 1 and 3),
  field      text not null check (field in ('outcome', 'measure', 'tracking')),
  value      text check (char_length(value) <= 4000),
  updated_by text check (char_length(updated_by) <= 60),
  updated_at timestamptz not null default now(),
  primary key (page, row_n, field)
);

-- Let the public page (the "anon" role, or "authenticated" once someone signs in to edit) reach the tables. The policies below decide what it may do.
grant usage on schema public to anon, authenticated;
grant select, insert on public.comments to anon, authenticated;
grant select, insert, update on public.outcomes to anon, authenticated;

alter table public.comments enable row level security;
alter table public.outcomes enable row level security;

create policy "read comments"   on public.comments for select to anon, authenticated using (true);
create policy "add comments"    on public.comments for insert to anon, authenticated with check (true);
create policy "read outcomes"   on public.outcomes for select to anon, authenticated using (true);
create policy "add outcomes"    on public.outcomes for insert to anon, authenticated with check (true);
create policy "edit outcomes"   on public.outcomes for update to anon, authenticated using (true) with check (true);

alter publication supabase_realtime add table public.comments, public.outcomes;

-- ---------- Owner-only text editing (edit.js) ----------
-- Everyone sees saved text edits. Only accounts listed in "editors" can add, change or remove them.
-- Add an editor after they have signed in once:  insert into public.editors (user_id) select id from auth.users where email = '...';

create table if not exists public.editors (
  user_id  uuid primary key references auth.users on delete cascade,
  added_at timestamptz not null default now()
);

create table if not exists public.text_edits (
  page       text not null check (char_length(page) <= 40),
  key        text not null check (char_length(key) <= 40),
  scope      text check (char_length(scope) <= 200),
  original   text check (char_length(original) <= 20000),
  html       text not null check (char_length(html) <= 20000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (page, key)
);

grant select on public.editors to authenticated;
grant select on public.text_edits to anon, authenticated;
grant insert, update, delete on public.text_edits to authenticated;

alter table public.editors enable row level security;
alter table public.text_edits enable row level security;

create policy "see own editor row"   on public.editors for select to authenticated using (user_id = (select auth.uid()));
create policy "read edits"           on public.text_edits for select to anon, authenticated using (true);
create policy "editors add edits"    on public.text_edits for insert to authenticated with check (exists (select 1 from public.editors e where e.user_id = (select auth.uid())));
create policy "editors change edits" on public.text_edits for update to authenticated using (exists (select 1 from public.editors e where e.user_id = (select auth.uid()))) with check (exists (select 1 from public.editors e where e.user_id = (select auth.uid())));
create policy "editors remove edits" on public.text_edits for delete to authenticated using (exists (select 1 from public.editors e where e.user_id = (select auth.uid())));

alter publication supabase_realtime add table public.text_edits;

-- ---------- Open mode: anyone with the link can edit text (turned on 2026-12-17) ----------
-- To go back to editors-only: drop these three policies, revoke insert, update, delete on public.text_edits from anon,
-- and set OPEN = false in edit.js.
grant insert, update, delete on public.text_edits to anon;
create policy "open mode add edits"    on public.text_edits for insert to anon, authenticated with check (true);
create policy "open mode change edits" on public.text_edits for update to anon, authenticated using (true) with check (true);
create policy "open mode remove edits" on public.text_edits for delete to anon, authenticated using (true);
