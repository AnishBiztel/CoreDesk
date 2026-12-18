-- =========================================================
-- CoreDesk Assistant — audit log of approved actions (PRD FR8)
-- Run once in Supabase → SQL Editor. Safe to run again.
-- =========================================================
create table if not exists assistant_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) default auth.uid(),
  user_email text default '',
  action text not null,               -- update_client | update_gathering | add_issue | write_document | draft_email
  client_id uuid references clients(id) on delete set null,
  input jsonb default '{}'::jsonb,    -- what was approved (the card's contents)
  result text default '',             -- applied | opened in Gmail | saved to Files as …
  created_at timestamptz default now()
);

create index if not exists assistant_audit_client_idx on assistant_audit (client_id, created_at desc);
create index if not exists assistant_audit_user_idx on assistant_audit (user_id, created_at desc);

alter table assistant_audit enable row level security;

-- Anyone signed in can add their own entries; nobody can edit or delete them.
drop policy if exists "Users add their own audit entries" on assistant_audit;
create policy "Users add their own audit entries"
  on assistant_audit for insert
  with check (auth.uid() = user_id);

-- People see their own entries; admins see everything.
drop policy if exists "Users read own audit entries, admins read all" on assistant_audit;
create policy "Users read own audit entries, admins read all"
  on assistant_audit for select
  using (auth.uid() = user_id or exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
