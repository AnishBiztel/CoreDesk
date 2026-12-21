-- CoreDesk Team Library (Settings → Knowledge library).
-- Reference documents for the whole team — formula sheets, camera / lens catalogs, dimension
-- tables, standards — not tied to any client. The Assistant reads them into its knowledge base.
-- Everyone signed in can read them; only admins can add or remove them.
-- Run once in Supabase → SQL Editor. Safe to run again.

insert into storage.buckets (id, name, public)
values ('knowledge-library', 'knowledge-library', false)
on conflict (id) do nothing;

drop policy if exists "Team reads library" on storage.objects;
create policy "Team reads library" on storage.objects for select
  using (bucket_id = 'knowledge-library' and auth.role() = 'authenticated');

drop policy if exists "Admins add to library" on storage.objects;
create policy "Admins add to library" on storage.objects for insert
  with check (bucket_id = 'knowledge-library'
              and exists (select 1 from profiles where id = auth.uid() and role = 'admin'));

drop policy if exists "Admins update library" on storage.objects;
create policy "Admins update library" on storage.objects for update
  using (bucket_id = 'knowledge-library'
         and exists (select 1 from profiles where id = auth.uid() and role = 'admin'));

drop policy if exists "Admins remove from library" on storage.objects;
create policy "Admins remove from library" on storage.objects for delete
  using (bucket_id = 'knowledge-library'
         and exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
