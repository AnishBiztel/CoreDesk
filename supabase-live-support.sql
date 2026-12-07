-- =========================================================
-- CoreDesk: Live Support action log
-- One row per support action for a client in the "Live Support" stage.
-- Safe to run more than once. Click "Backup" in the app first.
-- =========================================================
create table if not exists live_support_actions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  title text not null default '',
  status text not null default 'Open',          -- Open | In Progress | Resolved
  owner_email text default '',
  details text default '',
  created_by uuid,
  created_by_email text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  resolved_at timestamptz
);

-- Added later: free-text details / resolution notes per action
alter table live_support_actions add column if not exists details text default '';

alter table live_support_actions enable row level security;

drop policy if exists "Authenticated can manage live support actions" on live_support_actions;
create policy "Authenticated can manage live support actions"
  on live_support_actions for all
  using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_support_actions'
  ) then
    alter publication supabase_realtime add table live_support_actions;
  end if;
end $$;

create index if not exists idx_live_support_client on live_support_actions(client_id);
create index if not exists idx_live_support_status on live_support_actions(status);
