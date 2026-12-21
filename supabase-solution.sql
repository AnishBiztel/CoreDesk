-- =========================================================
-- CoreDesk Assistant — the Solution file (Stage 1: Problem spec)
-- Each client's Solution file is a set of sections (Problem spec now;
-- Architecture, BOM and Quotes later). Every "lock" saves a NEW version,
-- so the history is kept and nothing is overwritten.
-- Run once in Supabase → SQL Editor. Safe to run again.
-- =========================================================
create table if not exists solution_sections (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  section text not null check (section in ('problem', 'architecture', 'bom', 'quotes')),
  version int not null default 0,          -- set automatically: 1, 2, 3… per client + section
  status text not null default 'locked' check (status in ('draft', 'locked')),
  data jsonb not null default '{}'::jsonb, -- the section itself (e.g. the Problem spec)
  calc jsonb not null default '{}'::jsonb, -- calculator results saved with it
  note text default '',                    -- optional "what changed"
  created_by uuid references auth.users(id) default auth.uid(),
  created_by_email text default '',
  created_at timestamptz default now(),
  unique (client_id, section, version)
);

create index if not exists solution_sections_client_idx on solution_sections (client_id, section, version desc);

-- Number each new version automatically (1 for the first lock, then 2, 3…).
create or replace function solution_sections_next_version() returns trigger
language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtext(new.client_id::text || new.section));
  select coalesce(max(version), 0) + 1 into new.version
    from solution_sections where client_id = new.client_id and section = new.section;
  return new;
end $$;

drop trigger if exists solution_sections_version on solution_sections;
create trigger solution_sections_version
  before insert on solution_sections
  for each row execute function solution_sections_next_version();

alter table solution_sections enable row level security;

-- Everyone signed in can read Solution files (same as clients).
drop policy if exists "Authenticated can view solution sections" on solution_sections;
create policy "Authenticated can view solution sections"
  on solution_sections for select
  using (auth.role() = 'authenticated');

-- Anyone signed in can lock a new version, as themselves.
drop policy if exists "Users add solution versions as themselves" on solution_sections;
create policy "Users add solution versions as themselves"
  on solution_sections for insert
  with check (auth.uid() = created_by);

-- Versions are never edited. Only admins can delete one.
drop policy if exists "Admins can delete solution sections" on solution_sections;
create policy "Admins can delete solution sections"
  on solution_sections for delete
  using (exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
