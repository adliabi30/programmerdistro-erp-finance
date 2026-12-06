alter table public.super_admin_pending_invites
  add column if not exists can_check boolean not null default false,
  add column if not exists can_approve boolean not null default false;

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
  invited_by_user_id uuid;
  invited_can_check boolean := false;
  invited_can_approve boolean := false;
  initial_role text;
  invite_token_value text := new.raw_user_meta_data ->> 'finance_super_admin_invite_token';
begin
  select pending.organization_id, pending.role, pending.invited_by,
         pending.can_check, pending.can_approve
    into invited_org_id, invited_role, invited_by_user_id,
         invited_can_check, invited_can_approve
  from public.super_admin_pending_invites pending
  where pending.email = lower(trim(new.email))
    and pending.invite_token = invite_token_value
    and pending.expires_at > now()
  for update;

  if invited_org_id is not null then
    insert into public.memberships (organization_id, user_id, role)
    values (invited_org_id, new.id, invited_role)
    on conflict (organization_id, user_id) do update set role = excluded.role;

    update public.organization_user_access
    set can_check = invited_can_check,
        can_approve = invited_can_approve,
        can_finance = invited_role in ('admin','finance'),
        updated_by = invited_by_user_id,
        updated_at = now()
    where organization_id = invited_org_id and user_id = new.id;

    insert into public.finance_approval_assignments (
      organization_id, user_id, can_check, can_approve, created_by, updated_at
    ) values (
      invited_org_id, new.id, invited_can_check, invited_can_approve,
      invited_by_user_id, now()
    )
    on conflict (organization_id, user_id) do update set
      can_check = excluded.can_check,
      can_approve = excluded.can_approve,
      updated_at = now();

    delete from public.super_admin_pending_invites
    where super_admin_pending_invites.invite_token = invite_token_value;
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

notify pgrst, 'reload schema';
