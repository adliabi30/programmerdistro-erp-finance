create table public.finance_approval_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  can_check boolean not null default false,
  can_approve boolean not null default false,
  created_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id),
  foreign key (organization_id, user_id)
    references public.memberships(organization_id, user_id) on delete cascade
);

alter table public.finance_approval_assignments enable row level security;
create policy members_can_read on public.finance_approval_assignments
  for select using (public.is_org_member(organization_id));
revoke all on public.finance_approval_assignments from public, anon, authenticated;
grant select on public.finance_approval_assignments to authenticated;

create trigger audit_change
  after insert or update or delete on public.finance_approval_assignments
  for each row execute function public.write_audit_log();

insert into public.finance_approval_assignments (
  organization_id, user_id, can_check, can_approve, created_by
)
select membership.organization_id, membership.user_id, false, false, membership.user_id
from public.memberships membership
where membership.role in ('admin', 'finance')
on conflict (organization_id, user_id) do nothing;

drop function public.get_finance_approval_members();
create function public.get_finance_approval_members()
returns table (
  user_id uuid,
  email text,
  role text,
  can_check boolean,
  can_approve boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select membership.user_id,
         auth_user.email::text,
         membership.role,
         coalesce(assignment.can_check, false),
         coalesce(assignment.can_approve, false)
  from public.memberships membership
  join auth.users auth_user on auth_user.id = membership.user_id
  left join public.finance_approval_assignments assignment
    on assignment.organization_id = membership.organization_id
    and assignment.user_id = membership.user_id
  where membership.organization_id = (
    select own_membership.organization_id
    from public.memberships own_membership
    where own_membership.user_id = auth.uid()
    order by own_membership.created_at
    limit 1
  )
  and membership.role in ('admin', 'finance')
  and exists (
    select 1 from public.memberships own_membership
    where own_membership.organization_id = membership.organization_id
      and own_membership.user_id = auth.uid()
      and own_membership.role in ('admin', 'finance')
  )
  order by auth_user.email;
$$;
revoke all on function public.get_finance_approval_members() from public, anon;
grant execute on function public.get_finance_approval_members() to authenticated;

create function public.set_finance_approval_assignment(
  p_user_id uuid,
  p_can_check boolean,
  p_can_approve boolean
)
returns public.finance_approval_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid;
  result public.finance_approval_assignments;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
    and membership.role in ('admin', 'finance')
  order by membership.created_at
  limit 1;
  if org_id is null then
    raise exception 'Hanya anggota admin/finance yang dapat mengelola master approval.';
  end if;
  if not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id
      and membership.user_id = p_user_id
      and membership.role in ('admin', 'finance')
  ) then
    raise exception 'Anggota tidak ditemukan atau bukan admin/finance pada organisasi ini.';
  end if;

  insert into public.finance_approval_assignments (
    organization_id, user_id, can_check, can_approve, created_by, updated_at
  ) values (
    org_id, p_user_id, coalesce(p_can_check, false), coalesce(p_can_approve, false), auth.uid(), now()
  )
  on conflict (organization_id, user_id) do update
  set can_check = excluded.can_check,
      can_approve = excluded.can_approve,
      updated_at = now()
  returning * into result;
  return result;
end;
$$;
revoke all on function public.set_finance_approval_assignment(uuid,boolean,boolean) from public, anon;
grant execute on function public.set_finance_approval_assignment(uuid,boolean,boolean) to authenticated;

create function public.validate_finance_approval_step()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.finance_approval_assignments assignment
    join public.memberships membership
      on membership.organization_id = assignment.organization_id
      and membership.user_id = assignment.user_id
    where assignment.organization_id = new.organization_id
      and assignment.user_id = new.assigned_to
      and membership.role in ('admin', 'finance')
      and case new.role
        when 'checker' then assignment.can_check
        when 'approver' then assignment.can_approve
        else false
      end
  ) then
    raise exception 'Anggota yang dipilih belum diaktifkan sebagai checker atau approver di master approval.';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_finance_approval_step() from public, anon, authenticated;
create trigger validate_finance_approval_assignment
  before insert on public.journal_approval_steps
  for each row execute function public.validate_finance_approval_step();

create function public.validate_recurring_approval_assignees()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.finance_approval_assignments assignment
    join public.memberships membership
      on membership.organization_id = assignment.organization_id
      and membership.user_id = assignment.user_id
    where assignment.organization_id = new.organization_id
      and assignment.user_id = new.checker_id
      and membership.role in ('admin', 'finance')
      and assignment.can_check
  ) or not exists (
    select 1 from public.finance_approval_assignments assignment
    join public.memberships membership
      on membership.organization_id = assignment.organization_id
      and membership.user_id = assignment.user_id
    where assignment.organization_id = new.organization_id
      and assignment.user_id = new.approver_id
      and membership.role in ('admin', 'finance')
      and assignment.can_approve
  ) then
    raise exception 'Pilih checker dan approver aktif dari master approval.';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_recurring_approval_assignees() from public, anon, authenticated;
create trigger validate_recurring_approval_assignment
  before insert or update of checker_id, approver_id on public.recurring_journals
  for each row execute function public.validate_recurring_approval_assignees();
