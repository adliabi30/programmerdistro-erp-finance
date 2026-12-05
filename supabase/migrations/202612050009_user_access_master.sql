create table public.organization_user_access (
  organization_id uuid not null,
  user_id uuid not null,
  access_role text not null default 'finance' check (access_role in ('admin','finance','viewer')),
  status text not null default 'active' check (status in ('active','suspended')),
  can_finance boolean not null default false,
  can_check boolean not null default false,
  can_approve boolean not null default false,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id),
  foreign key (organization_id, user_id)
    references public.memberships(organization_id, user_id) on delete cascade
);
alter table public.organization_user_access enable row level security;
create policy members_can_read on public.organization_user_access
  for select using (public.is_org_member(organization_id));
revoke all on public.organization_user_access from public, anon, authenticated;
grant select on public.organization_user_access to authenticated;

create table public.platform_user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('super_admin')),
  status text not null default 'active' check (status in ('active','suspended')),
  granted_at timestamptz not null default now()
);
alter table public.platform_user_roles enable row level security;
revoke all on public.platform_user_roles from public, anon, authenticated;

insert into public.organization_user_access (
  organization_id, user_id, access_role, status, can_finance, can_check, can_approve
)
select membership.organization_id, membership.user_id, membership.role, 'active',
       membership.role in ('admin','finance'),
       membership.role in ('admin','finance') and coalesce(assignment.can_check, false),
       membership.role in ('admin','finance') and coalesce(assignment.can_approve, false)
from public.memberships membership
left join public.finance_approval_assignments assignment
  on assignment.organization_id = membership.organization_id
  and assignment.user_id = membership.user_id
on conflict (organization_id, user_id) do update set
access_role = excluded.access_role,
  can_check = public.organization_user_access.can_check or excluded.can_check,
  can_approve = public.organization_user_access.can_approve or excluded.can_approve,
  can_finance = public.organization_user_access.can_finance or excluded.can_finance;

insert into public.platform_user_roles (user_id, role, status)
select auth_user.id, 'super_admin', 'active'
from auth.users auth_user
where lower(auth_user.email) = 'adliabi30@gmail.com'
on conflict (user_id) do update set role = 'super_admin', status = 'active';

create function public.is_platform_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_user_roles platform_role
    where platform_role.user_id = auth.uid()
      and platform_role.role = 'super_admin'
      and platform_role.status = 'active'
  );
$$;
revoke all on function public.is_platform_super_admin() from public, anon;
grant execute on function public.is_platform_super_admin() to authenticated;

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

create function public.sync_organization_user_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.organization_user_access (
    organization_id, user_id, access_role, status, can_finance, updated_by, updated_at
  ) values (
    new.organization_id, new.user_id, new.role, 'active',
    new.role in ('admin','finance'), new.user_id, now()
  )
  on conflict (organization_id, user_id) do update set
    access_role = excluded.access_role,
    can_finance = excluded.can_finance,
    status = case
      when old.role is distinct from new.role then 'active'
      else public.organization_user_access.status
    end,
    updated_at = now();

  insert into public.finance_approval_assignments (
    organization_id, user_id, can_check, can_approve, created_by, updated_at
  ) values (
    new.organization_id, new.user_id, false, false, new.user_id, now()
  ) on conflict (organization_id, user_id) do nothing;
  return new;
end;
$$;
revoke all on function public.sync_organization_user_access() from public, anon, authenticated;
create trigger sync_organization_user_access
  after insert or update of role on public.memberships
  for each row execute function public.sync_organization_user_access();

create function public.bootstrap_platform_super_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if lower(coalesce(new.email, '')) = 'adliabi30@gmail.com' then
    insert into public.platform_user_roles (user_id, role, status)
    values (new.id, 'super_admin', 'active')
    on conflict (user_id) do update set role = 'super_admin', status = 'active';
  end if;
  return new;
end;
$$;
revoke all on function public.bootstrap_platform_super_admin() from public, anon, authenticated;
create trigger bootstrap_platform_super_admin
  after insert or update of email on auth.users
  for each row execute function public.bootstrap_platform_super_admin();

create or replace function public.bootstrap_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  org_id uuid;
  invited_org_id uuid;
  invited_role text;
  initial_role text;
begin
  select pending.organization_id, pending.role
    into invited_org_id, invited_role
  from public.super_admin_pending_invites pending
  where pending.email = lower(trim(new.email))
    and pending.invite_token = new.raw_user_meta_data ->> 'finance_super_admin_invite_token'
    and pending.expires_at > now()
  for update;

  if invited_org_id is not null then
    insert into public.memberships (organization_id, user_id, role)
    values (invited_org_id, new.id, invited_role);
    delete from public.super_admin_pending_invites
    where invite_token = new.raw_user_meta_data ->> 'finance_super_admin_invite_token';
    return new;
  end if;

  initial_role := case
    when lower(coalesce(new.email, '')) = 'adliabi30@gmail.com' then 'admin'
    else 'finance'
  end;
  insert into public.organizations(name)
  values (coalesce(nullif(new.raw_user_meta_data ->> 'company_name', ''), 'Workspace Finance'))
  returning id into org_id;
  insert into public.memberships(organization_id, user_id, role)
  values (org_id, new.id, initial_role);
  insert into public.accounts(organization_id,code,name,category,normal_side) values
    (org_id,'1000','Kas dan Bank','asset','debit'),(org_id,'1100','Piutang Usaha','asset','debit'),
    (org_id,'1200','Persediaan','asset','debit'),(org_id,'2000','Utang Usaha','liability','credit'),
    (org_id,'3000','Modal','equity','credit'),(org_id,'4000','Pendapatan Penjualan','revenue','credit'),
    (org_id,'5000','Harga Pokok Penjualan','cogs','debit'),(org_id,'6000','Beban Operasional','expense','debit');
  return new;
end;
$$;

create function public.get_organization_user_access()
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
  org_id uuid;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at
  limit 1;
  if org_id is null then raise exception 'Keanggotaan organisasi tidak ditemukan.'; end if;
  if not public.is_platform_super_admin() and not exists (
    select 1 from public.memberships own_membership
    where own_membership.organization_id = org_id
      and own_membership.user_id = auth.uid()
      and own_membership.role = 'admin'
  ) then
    raise exception 'Hanya admin organisasi atau Super Admin yang dapat melihat master pengguna.';
  end if;
  return query
    select membership.user_id, auth_user.email::text, access.access_role,
           access.status, access.can_finance, access.can_check, access.can_approve,
           exists (
             select 1 from public.platform_user_roles platform_role
             where platform_role.user_id = membership.user_id
               and platform_role.role = 'super_admin' and platform_role.status = 'active'
           )
    from public.memberships membership
    join public.organization_user_access access
      on access.organization_id = membership.organization_id
      and access.user_id = membership.user_id
    join auth.users auth_user on auth_user.id = membership.user_id
    where membership.organization_id = org_id
    order by auth_user.email;
end;
$$;
revoke all on function public.get_organization_user_access() from public, anon;
grant execute on function public.get_organization_user_access() to authenticated;

create function public.set_organization_user_access(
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
  org_id uuid;
  actor_id uuid := auth.uid();
  is_super_admin boolean := public.is_platform_super_admin();
  target public.memberships;
  target_access public.organization_user_access;
  result public.organization_user_access;
  effective_membership_role text;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = actor_id
  order by membership.created_at
  limit 1;
  if org_id is null then raise exception 'Keanggotaan organisasi tidak ditemukan.'; end if;
  if not is_super_admin and not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = actor_id
      and membership.role = 'admin'
  ) then raise exception 'Hanya admin organisasi atau Super Admin yang dapat mengubah hak pengguna.'; end if;
  perform 1 from public.organizations organization_row where organization_row.id = org_id for update;
  if not is_super_admin and not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = actor_id
      and membership.role = 'admin'
  ) then raise exception 'Hak Admin organisasi sudah tidak aktif.'; end if;
  if p_user_id = actor_id and not is_super_admin then
    raise exception 'Admin organisasi tidak dapat mengubah hak akses akunnya sendiri.';
  end if;
  if p_membership_role is null or p_membership_role not in ('admin','finance','viewer')
     or p_status is null or p_status not in ('active','suspended') then
    raise exception 'Role organisasi atau status pengguna tidak valid.';
  end if;
  if coalesce(p_can_check, false) or coalesce(p_can_approve, false) then
    if p_membership_role not in ('admin','finance') or p_status <> 'active' then
      raise exception 'Checker dan approver harus pengguna aktif dengan role Admin atau Finance.';
    end if;
  end if;

  select membership.* into target
  from public.memberships membership
  where membership.organization_id = org_id and membership.user_id = p_user_id
  for update;
  if not found then raise exception 'Pengguna belum menjadi anggota organisasi ini.'; end if;
  select access.* into target_access
  from public.organization_user_access access
  where access.organization_id = org_id and access.user_id = p_user_id
  for update;
  if not found then raise exception 'Data akses pengguna belum tersedia.'; end if;

  if not is_super_admin and target_access.access_role = 'admin' and target_access.status = 'active'
     and (p_membership_role <> 'admin' or p_status <> 'active')
     and not exists (
       select 1 from public.memberships other_membership
       join public.organization_user_access other_access
         on other_access.organization_id = other_membership.organization_id
         and other_access.user_id = other_membership.user_id
       where other_membership.organization_id = org_id
         and other_membership.user_id <> p_user_id
         and other_access.access_role = 'admin' and other_access.status = 'active'
     ) then
    raise exception 'Organisasi harus memiliki setidaknya satu admin aktif.';
  end if;

  effective_membership_role := case when p_status = 'active' then p_membership_role else 'viewer' end;
  update public.memberships set role = effective_membership_role
  where organization_id = org_id and user_id = p_user_id;

  update public.organization_user_access set
    access_role = p_membership_role,
    status = p_status,
    can_finance = p_status = 'active' and p_membership_role in ('admin','finance'),
    can_check = p_status = 'active' and coalesce(p_can_check, false),
    can_approve = p_status = 'active' and coalesce(p_can_approve, false),
    updated_by = actor_id,
    updated_at = now()
  where organization_id = org_id and user_id = p_user_id
  returning * into result;

  insert into public.finance_approval_assignments (
    organization_id, user_id, can_check, can_approve, created_by, updated_at
  ) values (
    org_id, p_user_id,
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
    org_id, actor_id, 'UPDATE', 'organization_user_access', p_user_id,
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
revoke all on function public.set_organization_user_access(uuid,text,text,boolean,boolean) from public, anon;
grant execute on function public.set_organization_user_access(uuid,text,text,boolean,boolean) to authenticated;

create or replace function public.get_finance_approval_members()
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
  select membership.user_id, auth_user.email::text, membership.role,
         access.can_check, access.can_approve
  from public.memberships membership
  join public.organization_user_access access
    on access.organization_id = membership.organization_id
    and access.user_id = membership.user_id
  join auth.users auth_user on auth_user.id = membership.user_id
  where membership.organization_id = (
    select own_membership.organization_id
    from public.memberships own_membership
    where own_membership.user_id = auth.uid()
    order by own_membership.created_at
    limit 1
  )
  and access.status = 'active'
  and membership.role in ('admin','finance')
  and exists (
    select 1 from public.memberships own_membership
    join public.organization_user_access own_access
      on own_access.organization_id = own_membership.organization_id
      and own_access.user_id = own_membership.user_id
    where own_membership.organization_id = membership.organization_id
      and own_membership.user_id = auth.uid()
      and own_access.status = 'active'
  )
  order by auth_user.email;
$$;
revoke all on function public.get_finance_approval_members() from public, anon;
grant execute on function public.get_finance_approval_members() to authenticated;

create or replace function public.set_finance_approval_assignment(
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
  target_role text;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or (not public.is_platform_super_admin() and not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role = 'admin'
  )) then
    raise exception 'Hanya admin organisasi atau Super Admin yang dapat mengelola hak approval.';
  end if;
  select membership.role into target_role
  from public.memberships membership
  join public.organization_user_access access
    on access.organization_id = membership.organization_id and access.user_id = membership.user_id
  where membership.organization_id = org_id and membership.user_id = p_user_id
    and access.status = 'active';
  if not found or target_role not in ('admin','finance') then
    raise exception 'Checker/approver harus pengguna aktif dengan role Admin atau Finance.';
  end if;
  update public.organization_user_access set
    can_check = coalesce(p_can_check, false),
    can_approve = coalesce(p_can_approve, false),
    updated_by = auth.uid(),
    updated_at = now()
  where organization_id = org_id and user_id = p_user_id;
  insert into public.finance_approval_assignments (
    organization_id, user_id, can_check, can_approve, created_by, updated_at
  ) values (
    org_id, p_user_id, coalesce(p_can_check, false), coalesce(p_can_approve, false), auth.uid(), now()
  ) on conflict (organization_id, user_id) do update set
    can_check = excluded.can_check, can_approve = excluded.can_approve, updated_at = now()
  returning * into result;
  return result;
end;
$$;
revoke all on function public.set_finance_approval_assignment(uuid,boolean,boolean) from public, anon;
grant execute on function public.set_finance_approval_assignment(uuid,boolean,boolean) to authenticated;

create or replace function public.review_journal_draft(
  p_draft_id uuid,
  p_decision text,
  p_comment text default ''
)
returns public.journal_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid;
  draft public.journal_drafts;
  active_step public.journal_approval_steps;
  lines_json jsonb;
  posted_entry public.journal_entries;
  has_approval_access boolean;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not public.is_org_member(org_id) then
    raise exception 'Akun organisasi tidak aktif atau tidak memiliki akses.';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then raise exception 'Keputusan tidak valid.'; end if;
  if p_decision = 'reject' and length(trim(coalesce(p_comment, ''))) = 0 then
    raise exception 'Alasan penolakan wajib diisi.';
  end if;

  select * into draft
  from public.journal_drafts
  where organization_id = org_id and id = p_draft_id
  for update;
  if not found then raise exception 'Draft jurnal tidak ditemukan.'; end if;
  if draft.created_by = auth.uid() then raise exception 'Maker tidak boleh menyetujui atau menolak draft sendiri.'; end if;

  select step.* into active_step
  from public.journal_approval_steps step
  where step.organization_id = org_id
    and step.draft_id = p_draft_id
    and step.status = 'pending'
  order by step.step_no
  limit 1
  for update;
  if not found or active_step.assigned_to <> auth.uid() then
    raise exception 'Draft ini bukan giliran Anda untuk ditinjau.';
  end if;
  select case active_step.role
    when 'checker' then access.can_check
    when 'approver' then access.can_approve
    else false
  end into has_approval_access
  from public.organization_user_access access
  where access.organization_id = org_id and access.user_id = auth.uid()
    and access.status = 'active'
    and access.access_role in ('admin','finance');
  if coalesce(has_approval_access, false) is false then
    raise exception 'Hak Checker/Approver pengguna ini sudah tidak aktif.';
  end if;
  if (active_step.role = 'checker' and draft.status <> 'pending_checker')
     or (active_step.role = 'approver' and draft.status <> 'pending_approver') then
    raise exception 'Tahap persetujuan draft tidak sesuai.';
  end if;

  update public.journal_approval_steps
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      action_by = auth.uid(), action_at = now(),
      comment = nullif(trim(coalesce(p_comment, '')), '')
  where organization_id = org_id and draft_id = p_draft_id and step_no = active_step.step_no;

  if p_decision = 'reject' then
    update public.journal_approval_steps
    set status = 'skipped', action_by = auth.uid(), action_at = now(), comment = 'Tahap sebelumnya menolak draft.'
    where organization_id = org_id and draft_id = p_draft_id and status = 'pending';
    update public.journal_drafts set status = 'rejected', updated_at = now()
    where organization_id = org_id and id = p_draft_id returning * into draft;
    return draft;
  end if;

  if active_step.role = 'checker' then
    update public.journal_drafts set status = 'pending_approver', updated_at = now()
    where organization_id = org_id and id = p_draft_id returning * into draft;
    return draft;
  end if;

  select jsonb_agg(jsonb_build_object(
    'account_id', line.account_id, 'description', line.description,
    'debit', line.debit, 'credit', line.credit, 'dimensions', line.dimensions
  ) order by line.line_no)
  into lines_json
  from public.journal_draft_lines line
  where line.organization_id = org_id and line.draft_id = p_draft_id;
  posted_entry := public.create_journal(draft.entry_date, draft.memo, lines_json);
  update public.journal_drafts
  set status = 'posted', posted_journal_entry_id = posted_entry.id, updated_at = now()
  where organization_id = org_id and id = p_draft_id returning * into draft;
  if draft.source_type = 'accrual' then
    update public.accruals set status = 'posted', source_journal_entry_id = posted_entry.id
    where organization_id = org_id and id = draft.source_id;
  end if;
  return draft;
end;
$$;
revoke all on function public.review_journal_draft(uuid,text,text) from public, anon;
grant execute on function public.review_journal_draft(uuid,text,text) to authenticated;
