-- =========================================================
-- CoreDesk: Product Owner, names, and sign-in for chosen outside addresses
-- Run once in Supabase -> SQL Editor. Safe to run again.
--
-- The Product Owner is an admin (role = 'admin') with owner = true, so every
-- admin permission already applies. Only a Product Owner can change who the
-- owner is, and the owner's role can't be lowered by other admins.
--
-- Accounts are still @biztel.ai only, except addresses listed in
-- signup_allowlist. To add someone (e.g. the Product Owner), run this after
-- the file, with their details, then create the account in
-- Authentication -> Users -> Add user:
--
--   insert into signup_allowlist (email, full_name, owner)
--   values ('name@example.com', 'Full Name', true)
--   on conflict (email) do update set full_name = excluded.full_name, owner = excluded.owner;
--
-- supabase-setup.sql holds the same definitions, so re-running it keeps this.
-- =========================================================

alter table profiles add column if not exists full_name text;
alter table profiles add column if not exists owner boolean not null default false;

create table if not exists signup_allowlist (
  email text primary key,
  full_name text,
  owner boolean not null default false,
  created_at timestamptz default now()
);
-- No policies on purpose: only the SQL Editor and the sign-up trigger can read or change it.
alter table signup_allowlist enable row level security;

-- New accounts: @biztel.ai or listed in signup_allowlist. The first account
-- ever becomes admin; an allowlisted owner becomes admin + owner.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  invited public.signup_allowlist%rowtype;
  is_invited boolean;
begin
  select * into invited from public.signup_allowlist a where lower(a.email) = lower(new.email);
  is_invited := found;
  if new.email !~* '@biztel\.ai$' and not is_invited then
    raise exception 'Only @biztel.ai accounts are allowed';
  end if;
  insert into public.profiles (id, email, role, owner, full_name)
  values (
    new.id,
    new.email,
    case when coalesce(invited.owner, false) or not exists (select 1 from public.profiles) then 'admin' else 'member' end,
    coalesce(invited.owner, false),
    invited.full_name
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Guards the Product Owner. Changes made in the SQL Editor (no signed-in user) are always allowed.
create or replace function public.coredesk_protect_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.owner is distinct from old.owner
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.owner) then
    raise exception 'Only the Product Owner can change who the Product Owner is.';
  end if;
  if new.owner and new.role is distinct from 'admin' then
    raise exception 'The Product Owner is always an admin.';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_owner on profiles;
create trigger protect_owner
  before update on profiles
  for each row execute procedure public.coredesk_protect_owner();
