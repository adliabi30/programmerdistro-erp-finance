create table public.super_admin_pending_invites (
  invite_token text primary key,
  email text not null unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role text not null check (role in ('admin', 'finance')),
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null
);

alter table public.super_admin_pending_invites enable row level security;
revoke all on public.super_admin_pending_invites from public, anon, authenticated;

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

  insert into public.organizations(name)
  values (coalesce(nullif(new.raw_user_meta_data ->> 'company_name', ''), 'Workspace Finance'))
  returning id into org_id;
  insert into public.memberships(organization_id,user_id,role)
  values (org_id,new.id,'admin');
  insert into public.accounts(organization_id,code,name,category,normal_side) values
    (org_id,'1000','Kas dan Bank','asset','debit'),(org_id,'1100','Piutang Usaha','asset','debit'),
    (org_id,'1200','Persediaan','asset','debit'),(org_id,'2000','Utang Usaha','liability','credit'),
    (org_id,'3000','Modal','equity','credit'),(org_id,'4000','Pendapatan Penjualan','revenue','credit'),
    (org_id,'5000','Harga Pokok Penjualan','cogs','debit'),(org_id,'6000','Beban Operasional','expense','debit');
  return new;
end;
$$;
