create or replace function public.get_admin_organization_user_access(p_organization_id uuid)
returns table (
  user_id uuid,
  email text,
  membership_role text,
  status text,
  can_finance boolean,
  can_check boolean,
  can_approve boolean,
  is_super_admin boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_is_super_admin boolean := public.is_platform_super_admin();
begin
  if actor_id is null then
    raise exception 'Sesi login diperlukan.';
  end if;
  if p_organization_id is null or not exists (
    select 1 from public.organizations organization_row
    where organization_row.id = p_organization_id
      and organization_row.status = 'active'
  ) then
    raise exception 'Organisasi aktif tidak ditemukan.';
  end if;
  if not actor_is_super_admin and not exists (
    select 1
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    where membership.organization_id = p_organization_id
      and membership.user_id = actor_id
      and membership.role = 'admin'
      and access.access_role = 'admin'
      and access.status = 'active'
  ) then
    raise exception 'Hanya Admin organisasi aktif atau Super Admin yang dapat melihat daftar anggota.';
  end if;

  return query
    select membership.user_id, auth_user.email::text, access.access_role,
           access.status, access.can_finance, access.can_check, access.can_approve,
           exists (
             select 1 from public.platform_user_roles platform_role
             where platform_role.user_id = membership.user_id
               and platform_role.role = 'super_admin'
               and platform_role.status = 'active'
           )
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    join auth.users auth_user on auth_user.id = membership.user_id
    where membership.organization_id = p_organization_id
    order by auth_user.email;
end;
$$;
revoke all on function public.get_admin_organization_user_access(uuid) from public, anon;
grant execute on function public.get_admin_organization_user_access(uuid) to authenticated;

create or replace function public.set_admin_organization_user_access(
  p_organization_id uuid,
  p_user_id uuid,
  p_membership_role text,
  p_status text,
  p_can_check boolean,
  p_can_approve boolean
)
returns public.organization_user_access
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_is_super_admin boolean := public.is_platform_super_admin();
  target public.memberships;
  target_access public.organization_user_access;
  result public.organization_user_access;
  effective_membership_role text;
begin
  if actor_id is null then
    raise exception 'Sesi login diperlukan.';
  end if;
  if p_organization_id is null or not exists (
    select 1 from public.organizations organization_row
    where organization_row.id = p_organization_id
      and organization_row.status = 'active'
  ) then
    raise exception 'Organisasi aktif tidak ditemukan.';
  end if;
  if not actor_is_super_admin and not exists (
    select 1
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    where membership.organization_id = p_organization_id
      and membership.user_id = actor_id
      and membership.role = 'admin'
      and access.access_role = 'admin'
      and access.status = 'active'
  ) then
    raise exception 'Hanya Admin organisasi aktif atau Super Admin yang dapat mengubah hak anggota.';
  end if;
  if p_user_id = actor_id and not actor_is_super_admin then
    raise exception 'Admin organisasi tidak dapat mengubah hak akses akunnya sendiri.';
  end if;
  if p_membership_role is null or p_membership_role not in ('admin','finance','viewer')
     or p_status is null or p_status not in ('active','suspended') then
    raise exception 'Role organisasi atau status pengguna tidak valid.';
  end if;
  if (coalesce(p_can_check, false) or coalesce(p_can_approve, false))
     and (p_membership_role not in ('admin','finance') or p_status <> 'active') then
    raise exception 'Checker dan approver harus pengguna aktif dengan role Admin atau Finance.';
  end if;

  perform 1 from public.organizations organization_row
  where organization_row.id = p_organization_id for update;
  if not exists (
    select 1 from public.organizations organization_row
    where organization_row.id = p_organization_id
      and organization_row.status = 'active'
  ) then
    raise exception 'Organisasi aktif tidak ditemukan.';
  end if;
  if not actor_is_super_admin and not exists (
    select 1
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    where membership.organization_id = p_organization_id
      and membership.user_id = actor_id
      and membership.role = 'admin'
      and access.access_role = 'admin'
      and access.status = 'active'
  ) then
    raise exception 'Hak Admin organisasi sudah tidak aktif.';
  end if;

  select membership.* into target
  from public.memberships membership
  where membership.organization_id = p_organization_id
    and membership.user_id = p_user_id
  for update;
  if not found then
    raise exception 'Pengguna belum menjadi anggota organisasi ini.';
  end if;
  select access.* into target_access
  from public.organization_user_access access
  where access.organization_id = p_organization_id
    and access.user_id = p_user_id
  for update;
  if not found then
    raise exception 'Data akses pengguna belum tersedia.';
  end if;

  if not actor_is_super_admin and target_access.access_role = 'admin'
     and target_access.status = 'active'
     and (p_membership_role <> 'admin' or p_status <> 'active')
     and not exists (
       select 1
       from public.memberships other_membership
       join public.organization_user_access other_access
         on other_access.organization_id = other_membership.organization_id
         and other_access.user_id = other_membership.user_id
       where other_membership.organization_id = p_organization_id
         and other_membership.user_id <> p_user_id
         and other_access.access_role = 'admin'
         and other_access.status = 'active'
     ) then
    raise exception 'Organisasi harus memiliki setidaknya satu admin aktif.';
  end if;

  effective_membership_role := case when p_status = 'active' then p_membership_role else 'viewer' end;
  update public.memberships set role = effective_membership_role
  where organization_id = p_organization_id and user_id = p_user_id;

  update public.organization_user_access set
    access_role = p_membership_role,
    status = p_status,
    can_finance = p_status = 'active' and p_membership_role in ('admin','finance'),
    can_check = p_status = 'active' and coalesce(p_can_check, false),
    can_approve = p_status = 'active' and coalesce(p_can_approve, false),
    updated_by = actor_id,
    updated_at = now()
  where organization_id = p_organization_id and user_id = p_user_id
  returning * into result;

  insert into public.finance_approval_assignments (
    organization_id, user_id, can_check, can_approve, created_by, updated_at
  ) values (
    p_organization_id, p_user_id,
    p_status = 'active' and coalesce(p_can_check, false),
    p_status = 'active' and coalesce(p_can_approve, false),
    actor_id, now()
  ) on conflict (organization_id, user_id) do update set
    can_check = excluded.can_check,
    can_approve = excluded.can_approve,
    updated_at = now();

  insert into public.audit_logs (
    organization_id, actor_id, action, table_name, record_id, before_data, after_data
  ) values (
    p_organization_id, actor_id, 'UPDATE', 'organization_user_access', p_user_id,
    jsonb_build_object(
      'role', target_access.access_role,
      'status', target_access.status,
      'can_check', target_access.can_check,
      'can_approve', target_access.can_approve
    ),
    jsonb_build_object(
      'role', result.access_role,
      'status', result.status,
      'can_check', result.can_check,
      'can_approve', result.can_approve
    )
  );
  return result;
end;
$$;
revoke all on function public.set_admin_organization_user_access(uuid,uuid,text,text,boolean,boolean) from public, anon;
grant execute on function public.set_admin_organization_user_access(uuid,uuid,text,text,boolean,boolean) to authenticated;

notify pgrst, 'reload schema';
