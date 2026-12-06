alter table public.organizations
  add column if not exists status text not null default 'active';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'organizations_status_check'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_status_check check (status in ('active', 'archived'));
  end if;
end;
$$;

grant select, insert, update on public.organizations to service_role;

create or replace function public.is_org_member(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    where membership.organization_id = p_org
      and membership.user_id = auth.uid()
      and access.status = 'active'
  );
$$;

create or replace function public.get_current_organization_admin_context()
returns table (
  organization_id uuid,
  is_super_admin boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_is_super_admin boolean;
  active_org_id uuid;
begin
  if actor_id is null then
    raise exception 'Sesi login diperlukan.';
  end if;

  select exists (
    select 1
    from public.platform_user_roles platform_role
    where platform_role.user_id = actor_id
      and platform_role.role = 'super_admin'
      and platform_role.status = 'active'
  ) into actor_is_super_admin;

  if actor_is_super_admin then
    select membership.organization_id into active_org_id
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    join public.organizations organization_row
      on organization_row.id = membership.organization_id
    where membership.user_id = actor_id
      and access.status = 'active'
      and organization_row.status = 'active'
    order by membership.created_at
    limit 1;

    return query select active_org_id, true;
    return;
  end if;

  select membership.organization_id into active_org_id
  from public.memberships membership
  join public.organization_user_access access
    on access.organization_id = membership.organization_id
    and access.user_id = membership.user_id
  join public.organizations organization_row
    on organization_row.id = membership.organization_id
  where membership.user_id = actor_id
    and membership.role = 'admin'
    and access.access_role = 'admin'
    and access.status = 'active'
    and organization_row.status = 'active'
  order by membership.created_at
  limit 1;

  if active_org_id is not null then
    return query select active_org_id, false;
  end if;
end;
$$;

create or replace function public.create_organization_with_starter_accounts(p_name text)
returns setof public.organizations
language plpgsql
security definer
set search_path = public
as $$
declare
  new_organization public.organizations;
  organization_name text := trim(coalesce(p_name, ''));
begin
  if length(organization_name) < 2 or length(organization_name) > 120 then
    raise exception 'Nama organisasi harus terdiri dari 2 sampai 120 karakter.';
  end if;

  if exists (
    select 1 from public.organizations organization_row
    where lower(organization_row.name) = lower(organization_name)
      and organization_row.status = 'active'
  ) then
    raise exception 'Organisasi aktif dengan nama tersebut sudah ada.';
  end if;

  insert into public.organizations (name, status)
  values (organization_name, 'active')
  returning * into new_organization;

  insert into public.accounts (organization_id, code, name, category, normal_side) values
    (new_organization.id, '1000', 'Kas dan Bank', 'asset', 'debit'),
    (new_organization.id, '1100', 'Piutang Usaha', 'asset', 'debit'),
    (new_organization.id, '1200', 'Persediaan', 'asset', 'debit'),
    (new_organization.id, '2000', 'Utang Usaha', 'liability', 'credit'),
    (new_organization.id, '3000', 'Modal', 'equity', 'credit'),
    (new_organization.id, '4000', 'Pendapatan Penjualan', 'revenue', 'credit'),
    (new_organization.id, '5000', 'Harga Pokok Penjualan', 'cogs', 'debit'),
    (new_organization.id, '6000', 'Beban Operasional', 'expense', 'debit');

  return next new_organization;
end;
$$;
revoke all on function public.create_organization_with_starter_accounts(text) from public, anon, authenticated;
grant execute on function public.create_organization_with_starter_accounts(text) to service_role;

create or replace function public.ensure_active_organization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  organization_status text;
begin
  select organization_row.status into organization_status
  from public.organizations organization_row
  where organization_row.id = new.organization_id
  for share;

  if organization_status is distinct from 'active' then
    raise exception 'Organisasi tidak aktif; perubahan data ditolak.';
  end if;
  return new;
end;
$$;
revoke all on function public.ensure_active_organization() from public, anon, authenticated;

do $$
declare
  table_name text;
begin
  for table_name in
    select distinct columns.table_name
    from information_schema.columns columns
    where columns.table_schema = 'public'
      and columns.column_name = 'organization_id'
    order by columns.table_name
  loop
    execute format('drop trigger if exists ensure_active_organization on public.%I', table_name);
    execute format(
      'create trigger ensure_active_organization before insert or update on public.%I for each row execute function public.ensure_active_organization()',
      table_name
    );
  end loop;
end;
$$;

notify pgrst, 'reload schema';
