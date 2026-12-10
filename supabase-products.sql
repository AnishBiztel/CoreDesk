-- =========================================================
-- CoreDesk: Products (company-wide, multi-product)
-- Each product has its own requirement-gathering questions and
-- go-to-deployment steps; every client project belongs to a product.
-- Safe to run more than once. Click "Backup" in the app first.
-- =========================================================
create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  color text default '#2563EB',
  gathering_questions jsonb default '[]'::jsonb,
  gtd_steps jsonb default '[]'::jsonb,
  sort int default 0,
  created_at timestamptz default now()
);

alter table products enable row level security;

drop policy if exists "Authenticated can view products" on products;
create policy "Authenticated can view products"
  on products for select
  using (auth.role() = 'authenticated');

drop policy if exists "Admins can manage products" on products;
create policy "Admins can manage products"
  on products for all
  using (exists (select 1 from profiles where id = auth.uid() and role = 'admin'))
  with check (exists (select 1 from profiles where id = auth.uid() and role = 'admin'));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'products'
  ) then
    alter publication supabase_realtime add table products;
  end if;
end $$;

-- Every client project belongs to a product.
alter table clients add column if not exists product_id uuid references products(id) on delete set null;
create index if not exists idx_clients_product on clients(product_id);

-- Seed BIZTEL's three products (each only once, by name).
-- AI Supervisor takes today's shared templates; the other two start with
-- general AI-deployment templates, editable in Settings → Products.
update products set name = 'AI Supervisor' where name = 'AI Supervisor (Vision)';

insert into products (name, color, gathering_questions, gtd_steps, sort)
select 'AI Supervisor', '#2563EB',
       coalesce(ws.gathering_questions, '[]'::jsonb), coalesce(ws.gtd_steps, '[]'::jsonb), 0
from (select 1) one
left join workspace_settings ws on ws.id = 1
where not exists (select 1 from products where name = 'AI Supervisor');

insert into products (name, color, gathering_questions, gtd_steps, sort)
select v.name, v.color, v.gq::jsonb, v.gs::jsonb, v.sort
from (values
  ('AI Process Engineer', '#059669', 1),
  ('AI Team mate', '#7C3AED', 2)
) as v0(name, color, sort)
cross join lateral (select v0.name, v0.color, v0.sort,
  '["What process or problem do you want the AI to handle?",
    "How is it done today, and by whom?",
    "Which systems, documents or data does it depend on?",
    "Who will use it day to day, and how many users?",
    "What does success look like — which metric should improve?",
    "Any IT, security or data-access constraints?",
    "Who signs off, and what is the target go-live date?"]' as gq,
  '[{"id":"step0","label":"Kickoff call and scope agreed"},
    {"id":"step1","label":"Data and system access received"},
    {"id":"step2","label":"Configured for the client''s process"},
    {"id":"step3","label":"Integration with client systems tested"},
    {"id":"step4","label":"User acceptance testing (UAT) passed"},
    {"id":"step5","label":"Users trained"},
    {"id":"step6","label":"Go-live"},
    {"id":"step7","label":"Handoff to live support"}]' as gs
) v
where not exists (select 1 from products p where p.name = v.name);

-- Existing clients have been AI Supervisor projects so far.
update clients
set product_id = (select id from products where name = 'AI Supervisor' limit 1)
where product_id is null;
