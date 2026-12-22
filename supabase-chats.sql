-- =========================================================
-- CoreDesk Assistant — Saved chats
-- Every Assistant conversation is saved here, so it's there on every device,
-- can be searched, reopened and continued, and related chats can be found.
-- Each person sees only their own chats; admins can also read them (for logs).
-- Run once in Supabase → SQL Editor. Safe to run again.
-- =========================================================
create table if not exists agent_chats (
  id uuid primary key,                              -- made by the browser, so saving never creates duplicates
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  user_email text default '',
  title text not null default 'New chat',
  title_locked boolean not null default false,      -- true once the user renames it
  client_ids uuid[] not null default '{}',          -- clients the chat is about (from cards, sources and names)
  messages jsonb not null default '[]'::jsonb,      -- the conversation with its cards, steps, sources and timings
  message_count int not null default 0,
  search_text text not null default '',             -- plain text of the conversation, for search and "related"
  fts tsvector generated always as (to_tsvector('english', coalesce(title, '') || ' ' || search_text)) stored,
  pinned boolean not null default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists agent_chats_user_idx on agent_chats (user_id, updated_at desc);
create index if not exists agent_chats_fts_idx on agent_chats using gin (fts);
create index if not exists agent_chats_clients_idx on agent_chats using gin (client_ids);

-- Chats like this one: same clients count most, then shared words. Only the caller's own chats.
create or replace function related_chats(target uuid, match_count int default 5)
returns table (id uuid, title text, client_ids uuid[], updated_at timestamptz, message_count int, score float)
language sql stable
as $$
  with t as (
    select c.fts, c.client_ids from agent_chats c where c.id = target and c.user_id = auth.uid()
  ),
  terms as (  -- the chat's 40 most frequent words, as an OR search
    select string_agg(quote_literal(word), ' | ') as q
    from (select word from ts_stat('select fts from agent_chats where id = ''' || target::text || '''')
          order by nentry desc, ndoc desc limit 40) w
  )
  select c.id, c.title, c.client_ids, c.updated_at, c.message_count,
         (case when c.client_ids && t.client_ids then 1.0 else 0 end)
         + coalesce(ts_rank_cd(c.fts, to_tsquery('english', terms.q)), 0) as score
  from agent_chats c, t, terms
  where c.user_id = auth.uid() and c.id <> target and c.message_count > 0
    and (c.client_ids && t.client_ids or (terms.q is not null and c.fts @@ to_tsquery('english', terms.q)))
  order by score desc, c.updated_at desc
  limit least(match_count, 20);
$$;

alter table agent_chats enable row level security;

drop policy if exists "Own chats" on agent_chats;
create policy "Own chats" on agent_chats for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Admins read all chats" on agent_chats;
create policy "Admins read all chats" on agent_chats for select
  using (exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
