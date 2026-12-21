-- =========================================================
-- CoreDesk Assistant — Knowledge base (Stage 3)
-- Turns on pgvector and stores every client file and note as small
-- "chunks" with an embedding (meaning numbers), so the Assistant can
-- search by meaning ("glare" finds "reflection") as well as by words.
-- Run once in Supabase → SQL Editor. Safe to run again.
-- =========================================================
create extension if not exists vector with schema extensions;

-- One row per thing that was read: a file, or one part of a client record
-- (summary, gathering Q&A, comments…). "hash" tells us when it changed.
create table if not exists knowledge_sources (
  ref text primary key,                     -- e.g. 'file:<client>/<file>' or '<client>:comments'
  client_id uuid references clients(id) on delete cascade,
  kind text not null,                       -- File, Summary, Gathering, Comment, Solution file…
  title text not null default '',
  hash text not null default '',
  chunks int not null default 0,
  status text not null default 'ok' check (status in ('ok', 'error', 'empty')),
  error text default '',
  indexed_by_email text default '',
  indexed_at timestamptz default now()
);

create table if not exists knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  source_ref text not null references knowledge_sources(ref) on delete cascade,
  chunk_index int not null,
  client_id uuid references clients(id) on delete cascade,
  kind text not null,
  title text not null default '',
  content text not null,
  source_when timestamptz,
  embedding extensions.vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(title, '') || ' ' || content)) stored,
  created_at timestamptz default now(),
  unique (source_ref, chunk_index)
);

create index if not exists knowledge_chunks_client_idx on knowledge_chunks (client_id);
create index if not exists knowledge_chunks_fts_idx on knowledge_chunks using gin (fts);
create index if not exists knowledge_chunks_embedding_idx on knowledge_chunks
  using hnsw (embedding extensions.vector_cosine_ops);
create index if not exists knowledge_sources_client_idx on knowledge_sources (client_id);

-- Hybrid search: meaning (vector) + words (full text), merged by rank.
create or replace function search_knowledge(
  query_text text,
  query_embedding extensions.vector(768),
  match_count int default 12,
  filter_client_ids uuid[] default null,
  filter_kinds text[] default null
)
returns table (id uuid, client_id uuid, kind text, title text, content text, source_ref text,
               source_when timestamptz, similarity float, score float)
language sql stable
set search_path = public, extensions
as $$
  with base as (
    select k.* from knowledge_chunks k
    where (filter_client_ids is null or k.client_id = any(filter_client_ids))
      and (filter_kinds is null or k.kind = any(filter_kinds))
  ),
  words as (
    select b.id, row_number() over (order by ts_rank_cd(b.fts, websearch_to_tsquery('english', query_text)) desc) as r
    from base b
    where query_text <> '' and b.fts @@ websearch_to_tsquery('english', query_text)
    limit 40
  ),
  meaning as (
    select b.id, row_number() over (order by b.embedding <=> query_embedding) as r
    from base b
    where b.embedding is not null
    order by b.embedding <=> query_embedding
    limit 40
  )
  select k.id, k.client_id, k.kind, k.title, k.content, k.source_ref, k.source_when,
         1 - (k.embedding <=> query_embedding) as similarity,
         coalesce(1.0 / (50 + w.r), 0) + coalesce(1.0 / (50 + m.r), 0) as score
  from words w
  full outer join meaning m on w.id = m.id
  join knowledge_chunks k on k.id = coalesce(w.id, m.id)
  order by score desc
  limit least(match_count, 30);
$$;

alter table knowledge_sources enable row level security;
alter table knowledge_chunks enable row level security;

-- Same rule as clients: everyone signed in can read; the Assistant keeps it up to date as the signed-in user.
drop policy if exists "Authenticated read knowledge sources" on knowledge_sources;
create policy "Authenticated read knowledge sources" on knowledge_sources for select using (auth.role() = 'authenticated');
drop policy if exists "Authenticated write knowledge sources" on knowledge_sources;
create policy "Authenticated write knowledge sources" on knowledge_sources for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

drop policy if exists "Authenticated read knowledge chunks" on knowledge_chunks;
create policy "Authenticated read knowledge chunks" on knowledge_chunks for select using (auth.role() = 'authenticated');
drop policy if exists "Authenticated write knowledge chunks" on knowledge_chunks;
create policy "Authenticated write knowledge chunks" on knowledge_chunks for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
