-- =========================================================
-- CoreDesk Assistant — Learning memory
-- The Assistant doesn't retrain itself; instead CoreDesk remembers:
--   * lessons      — short rules learned from the team's corrections (admins approve them)
--   * examples     — work the team approved (locked specs / architectures, saved documents, emails)
--   * feedback     — 👍 / 👎 on answers, with an optional "what was wrong"
--   * corrections  — what the team changed in a draft before approving it
-- Before each task the Assistant reads the matching lessons and similar approved work.
-- Run once in Supabase → SQL Editor. Safe to run again. Needs supabase-knowledge.sql first (pgvector).
-- =========================================================
create extension if not exists vector with schema extensions;

create or replace function public.coredesk_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

-- ---------------------------------------------------------------- lessons
create table if not exists agent_lessons (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(text) between 5 and 600),
  stage text not null default 'General'
    check (stage in ('General', 'Requirements', 'Approach', 'Proposal', 'POC', 'Quote', 'Vendors', 'Emails')),
  client_id uuid references clients(id) on delete cascade,  -- set only when the lesson is about one client
  status text not null default 'proposed' check (status in ('proposed', 'active', 'retired')),
  source text not null default 'chat' check (source in ('chat', 'edits', 'feedback', 'manual')),
  why text default '',
  evidence jsonb not null default '{}'::jsonb,
  embedding extensions.vector(768),
  uses int not null default 0,
  last_used_at timestamptz,
  created_by uuid references auth.users(id) default auth.uid(),
  created_by_email text default '',
  approved_by_email text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists agent_lessons_status_idx on agent_lessons (status);

-- ---------------------------------------------------------------- approved examples
create table if not exists agent_examples (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('problem', 'architecture', 'document', 'email')),
  client_id uuid references clients(id) on delete cascade,
  ref text unique,                          -- e.g. 'solution:<version id>' so the same approval isn't saved twice
  title text not null default '',
  text text not null,                       -- readable version the Assistant reads
  content jsonb not null default '{}'::jsonb,
  embedding extensions.vector(768),
  created_by uuid references auth.users(id) default auth.uid(),
  created_by_email text default '',
  created_at timestamptz default now()
);
create index if not exists agent_examples_kind_idx on agent_examples (kind, created_at desc);

-- ---------------------------------------------------------------- feedback
create table if not exists agent_feedback (
  id uuid primary key default gen_random_uuid(),
  rating smallint not null check (rating in (-1, 1)),
  comment text default '',
  question text default '',
  answer text default '',
  model text default '',
  reviewed boolean not null default false,
  created_by uuid references auth.users(id) default auth.uid(),
  created_by_email text default '',
  created_at timestamptz default now()
);

-- ---------------------------------------------------------------- corrections
create table if not exists agent_corrections (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                       -- problem, architecture, document, email
  client_id uuid references clients(id) on delete set null,
  title text default '',
  before_text text default '',              -- the Assistant's first draft
  after_text text default '',               -- what the team approved
  chat_notes text default '',               -- what the user asked for in between
  change_ratio real,                        -- 0 = untouched, 1 = rewritten
  reviewed boolean not null default false,
  created_by uuid references auth.users(id) default auth.uid(),
  created_by_email text default '',
  created_at timestamptz default now()
);

-- ---------------------------------------------------------------- search helpers
-- Active lessons, closest in meaning first (all of them when there's no question to compare with).
create or replace function match_lessons(query_embedding extensions.vector(768) default null, match_count int default 25)
returns table (id uuid, text text, stage text, client_id uuid, uses int, similarity float)
language sql stable
set search_path = public, extensions
as $$
  select l.id, l.text, l.stage, l.client_id, l.uses,
         case when query_embedding is null or l.embedding is null then 0
              else 1 - (l.embedding <=> query_embedding) end as similarity
  from agent_lessons l
  where l.status = 'active'
  order by similarity desc, l.uses desc, l.created_at desc
  limit least(match_count, 60);
$$;

-- Approved work most like the task. Specs and architectures: only each client's latest version.
create or replace function match_examples(query_embedding extensions.vector(768), filter_kind text default null,
                                          match_count int default 2, exclude_client uuid default null)
returns table (id uuid, kind text, client_id uuid, title text, text text, created_by_email text,
               created_at timestamptz, similarity float)
language sql stable
set search_path = public, extensions
as $$
  with latest as (
    select distinct on (case when e.kind in ('problem', 'architecture') then coalesce(e.client_id::text, '') || e.kind
                             else e.id::text end) e.*
    from agent_examples e
    where (filter_kind is null or e.kind = filter_kind)
      and (exclude_client is null or e.client_id is distinct from exclude_client)
    order by case when e.kind in ('problem', 'architecture') then coalesce(e.client_id::text, '') || e.kind
                  else e.id::text end, e.created_at desc
  )
  select l.id, l.kind, l.client_id, l.title, l.text, l.created_by_email, l.created_at,
         1 - (l.embedding <=> query_embedding) as similarity
  from latest l
  where l.embedding is not null
  order by l.embedding <=> query_embedding
  limit least(match_count, 5);
$$;

-- Count how often each lesson is used (anyone signed in may bump; nothing else changes).
create or replace function bump_lessons(ids uuid[]) returns void
language sql security definer set search_path = public as $$
  update agent_lessons set uses = uses + 1, last_used_at = now() where id = any(ids) and status = 'active';
$$;
grant execute on function bump_lessons(uuid[]) to authenticated;

-- ---------------------------------------------------------------- who can do what
alter table agent_lessons enable row level security;
alter table agent_examples enable row level security;
alter table agent_feedback enable row level security;
alter table agent_corrections enable row level security;

-- Lessons: everyone signed in reads them and may suggest one; only admins make it active, edit or delete.
drop policy if exists "Read lessons" on agent_lessons;
create policy "Read lessons" on agent_lessons for select using (auth.role() = 'authenticated');
drop policy if exists "Suggest lessons" on agent_lessons;
create policy "Suggest lessons" on agent_lessons for insert
  with check (auth.uid() = created_by and (status = 'proposed' or coredesk_is_admin()));
drop policy if exists "Admins change lessons" on agent_lessons;
create policy "Admins change lessons" on agent_lessons for update using (coredesk_is_admin()) with check (coredesk_is_admin());
drop policy if exists "Admins delete lessons" on agent_lessons;
create policy "Admins delete lessons" on agent_lessons for delete using (coredesk_is_admin());

-- Examples: saved by whoever approved the work; only admins remove a bad one.
drop policy if exists "Read examples" on agent_examples;
create policy "Read examples" on agent_examples for select using (auth.role() = 'authenticated');
drop policy if exists "Save examples" on agent_examples;
create policy "Save examples" on agent_examples for insert with check (auth.uid() = created_by);
drop policy if exists "Admins delete examples" on agent_examples;
create policy "Admins delete examples" on agent_examples for delete using (coredesk_is_admin());

-- Feedback and corrections: everyone adds their own; admins mark them reviewed or delete them.
drop policy if exists "Read feedback" on agent_feedback;
create policy "Read feedback" on agent_feedback for select using (auth.role() = 'authenticated');
drop policy if exists "Give feedback" on agent_feedback;
create policy "Give feedback" on agent_feedback for insert with check (auth.uid() = created_by);
drop policy if exists "Admins review feedback" on agent_feedback;
create policy "Admins review feedback" on agent_feedback for update using (coredesk_is_admin()) with check (coredesk_is_admin());
drop policy if exists "Admins delete feedback" on agent_feedback;
create policy "Admins delete feedback" on agent_feedback for delete using (coredesk_is_admin());

drop policy if exists "Read corrections" on agent_corrections;
create policy "Read corrections" on agent_corrections for select using (auth.role() = 'authenticated');
drop policy if exists "Record corrections" on agent_corrections;
create policy "Record corrections" on agent_corrections for insert with check (auth.uid() = created_by);
drop policy if exists "Admins review corrections" on agent_corrections;
create policy "Admins review corrections" on agent_corrections for update using (coredesk_is_admin()) with check (coredesk_is_admin());
drop policy if exists "Admins delete corrections" on agent_corrections;
create policy "Admins delete corrections" on agent_corrections for delete using (coredesk_is_admin());
