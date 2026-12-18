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

-- Let the public page (the "anon" role) reach the tables. The policies below decide what it may do.
grant usage on schema public to anon;
grant select, insert on public.comments to anon;
grant select, insert, update on public.outcomes to anon;

alter table public.comments enable row level security;
alter table public.outcomes enable row level security;

create policy "read comments"   on public.comments for select to anon using (true);
create policy "add comments"    on public.comments for insert to anon with check (true);
create policy "read outcomes"   on public.outcomes for select to anon using (true);
create policy "add outcomes"    on public.outcomes for insert to anon with check (true);
create policy "edit outcomes"   on public.outcomes for update to anon using (true) with check (true);

alter publication supabase_realtime add table public.comments, public.outcomes;
