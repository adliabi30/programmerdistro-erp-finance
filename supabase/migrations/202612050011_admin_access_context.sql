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
    where membership.user_id = actor_id
      and access.status = 'active'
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
  where membership.user_id = actor_id
    and membership.role = 'admin'
    and access.access_role = 'admin'
    and access.status = 'active'
  order by membership.created_at
  limit 1;

  if active_org_id is not null then
    return query select active_org_id, false;
  end if;
end;
$$;
revoke all on function public.get_current_organization_admin_context() from public, anon;
grant execute on function public.get_current_organization_admin_context() to authenticated;
