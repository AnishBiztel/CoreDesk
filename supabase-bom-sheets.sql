-- =========================================================
-- CoreDesk: BOM sheets (Hardware / BOM -> Sheets)
-- Excel-style workbooks: cells, formulas and tabs, saved as they're edited.
-- Run once in Supabase -> SQL Editor. Safe to run again.
-- =========================================================
create table if not exists bom_sheets (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Untitled sheet',
  client_id uuid references clients(id) on delete set null,
  sheets jsonb not null default '[]'::jsonb,   -- the workbook's tabs: name, cells (value + formula), column widths, merges
  created_by uuid references auth.users(id) on delete set null,
  updated_by_email text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists bom_sheets_client_idx on bom_sheets (client_id);

alter table bom_sheets enable row level security;

drop policy if exists "Authenticated can manage BOM sheets" on bom_sheets;
create policy "Authenticated can manage BOM sheets"
  on bom_sheets for all
  using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');
