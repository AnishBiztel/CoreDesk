-- =========================================================
-- CoreDesk: Roadmap for product heads
-- Each product gets its own roadmap and changelog. Ideas get a value and
-- effort score, an owner, a target date and a promise to a client, and a
-- record of which clients asked for them (with the deal value at stake).
-- Needs supabase-products.sql first. Safe to run again.
-- =========================================================

-- Ideas and releases belong to a product.
alter table feature_items add column if not exists product_id uuid references products(id) on delete set null;
alter table releases add column if not exists product_id uuid references products(id) on delete set null;
create index if not exists idx_feature_items_product on feature_items(product_id);
create index if not exists idx_releases_product on releases(product_id);

-- Planning fields on each idea.
alter table feature_items add column if not exists value_score smallint check (value_score between 1 and 5);
alter table feature_items add column if not exists effort_score smallint check (effort_score between 1 and 5);
alter table feature_items add column if not exists owner_email text default '';
alter table feature_items add column if not exists target_date date;
alter table feature_items add column if not exists promise_client_id uuid references clients(id) on delete set null;
alter table feature_items add column if not exists promise_date date;

-- Which clients asked for an idea, and how much business depends on it.
create table if not exists feature_requests (
  id uuid primary key default gen_random_uuid(),
  feature_id uuid not null references feature_items(id) on delete cascade,
  client_id uuid not null references clients(id) on delete cascade,
  deal_value numeric(12, 2) check (deal_value >= 0),   -- in lakh rupees
  note text default '',                                 -- what the client said
  created_by uuid,
  created_at timestamptz default now(),
  unique (feature_id, client_id)
);
create index if not exists idx_feature_requests_feature on feature_requests(feature_id);

alter table feature_requests enable row level security;

drop policy if exists "Authenticated can manage feature requests" on feature_requests;
create policy "Authenticated can manage feature requests"
  on feature_requests for all
  using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'feature_requests'
  ) then
    alter publication supabase_realtime add table feature_requests;
  end if;
end $$;

-- Ideas and releases made before products existed were all for AI Supervisor.
update feature_items
set product_id = (select id from products where name = 'AI Supervisor' limit 1)
where product_id is null;

update releases
set product_id = (select id from products where name = 'AI Supervisor' limit 1)
where product_id is null;
