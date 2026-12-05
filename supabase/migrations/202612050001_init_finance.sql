-- Neraca Finance MVP: tenant foundation, immutable posted journals, and starter CoA.
create extension if not exists pgcrypto;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(), name text not null default 'Workspace Finance', created_at timestamptz not null default now()
);
create table if not exists public.memberships (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role in ('admin','finance','viewer')),
  created_at timestamptz not null default now(), primary key (organization_id,user_id)
);
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null, name text not null, category text not null check (category in ('asset','liability','equity','revenue','expense','cogs')),
  normal_side text not null check (normal_side in ('debit','credit')), is_active boolean not null default true,
  created_at timestamptz not null default now(), unique (organization_id,code), unique (organization_id,id)
);
create table if not exists public.journal_sequences (
  organization_id uuid not null references public.organizations(id) on delete cascade, year integer not null,
  last_value integer not null default 0, primary key (organization_id,year)
);
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  journal_no text not null, entry_date date not null, memo text not null, status text not null default 'posted' check (status in ('posted','reversed')),
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
  unique (organization_id,journal_no), unique (organization_id,id)
);
create table if not exists public.journal_lines (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete cascade,
  journal_entry_id uuid not null, account_id uuid not null, description text not null default '',
  debit numeric(20,2) not null default 0 check (debit >= 0), credit numeric(20,2) not null default 0 check (credit >= 0),
  created_at timestamptz not null default now(),
  foreign key (organization_id,journal_entry_id) references public.journal_entries(organization_id,id),
  foreign key (organization_id,account_id) references public.accounts(organization_id,id),
  check ((debit = 0 and credit > 0) or (credit = 0 and debit > 0))
);
create index if not exists journal_entries_org_date_idx on public.journal_entries(organization_id,entry_date desc);
create index if not exists journal_lines_entry_idx on public.journal_lines(journal_entry_id);

create or replace function public.is_org_member(p_org uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.memberships where organization_id=p_org and user_id=auth.uid()) $$;

create or replace function public.bootstrap_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare org_id uuid;
begin
  insert into public.organizations(name) values (coalesce(nullif(new.raw_user_meta_data->>'company_name',''),'Workspace Finance')) returning id into org_id;
  insert into public.memberships(organization_id,user_id,role) values (org_id,new.id,'admin');
  insert into public.accounts(organization_id,code,name,category,normal_side) values
    (org_id,'1000','Kas dan Bank','asset','debit'),(org_id,'1100','Piutang Usaha','asset','debit'),
    (org_id,'1200','Persediaan','asset','debit'),(org_id,'2000','Utang Usaha','liability','credit'),
    (org_id,'3000','Modal','equity','credit'),(org_id,'4000','Pendapatan Penjualan','revenue','credit'),
    (org_id,'5000','Harga Pokok Penjualan','cogs','debit'),(org_id,'6000','Beban Operasional','expense','debit');
  return new;
end $$;
drop trigger if exists on_auth_user_created_finance on auth.users;
create trigger on_auth_user_created_finance after insert on auth.users for each row execute procedure public.bootstrap_new_user();

alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.accounts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;
create policy "members can read own organization" on public.organizations for select using (public.is_org_member(id));
create policy "members can read memberships" on public.memberships for select using (public.is_org_member(organization_id));
create policy "members can read accounts" on public.accounts for select using (public.is_org_member(organization_id));
create policy "members can read journal entries" on public.journal_entries for select using (public.is_org_member(organization_id));
create policy "members can read journal lines" on public.journal_lines for select using (public.is_org_member(organization_id));
grant select on public.organizations, public.memberships, public.accounts, public.journal_entries, public.journal_lines to authenticated;
-- Posted journal data is intentionally read-only to browser clients. Use create_journal RPC to post.

create or replace function public.create_journal(p_entry_date date,p_memo text,p_lines jsonb)
returns public.journal_entries language plpgsql security definer set search_path = public
as $$
declare org_id uuid; entry_id uuid; seq integer; journal_year integer; journal_number text; total_debit numeric(20,2); total_credit numeric(20,2); line jsonb;
begin
  select organization_id into org_id from public.memberships where user_id=auth.uid() order by created_at limit 1;
  if org_id is null then raise exception 'Akun belum terhubung ke organisasi.'; end if;
  if not exists(select 1 from public.memberships where organization_id=org_id and user_id=auth.uid() and role in ('admin','finance')) then raise exception 'Anda tidak memiliki izin membuat jurnal.'; end if;
  if p_entry_date is null or p_memo is null or length(trim(p_memo))=0 then raise exception 'Tanggal dan deskripsi wajib diisi.'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines)<2 then raise exception 'Jurnal minimal terdiri dari dua baris.'; end if;
  select coalesce(sum((x->>'debit')::numeric),0),coalesce(sum((x->>'credit')::numeric),0) into total_debit,total_credit from jsonb_array_elements(p_lines) x;
  if total_debit<=0 or total_debit<>total_credit then raise exception 'Jurnal tidak seimbang. Total debit harus sama dengan kredit.'; end if;
  if exists(select 1 from jsonb_array_elements(p_lines) x where ((coalesce((x->>'debit')::numeric,0)=0)=(coalesce((x->>'credit')::numeric,0)=0)) or coalesce((x->>'debit')::numeric,0)<0 or coalesce((x->>'credit')::numeric,0)<0) then raise exception 'Setiap baris harus berisi debit atau kredit positif.'; end if;
  if exists(select 1 from jsonb_array_elements(p_lines) x where not exists(select 1 from public.accounts a where a.organization_id=org_id and a.id=(x->>'account_id')::uuid and a.is_active)) then raise exception 'Akun tidak valid atau tidak aktif.'; end if;
  journal_year:=extract(year from p_entry_date)::integer;
  insert into public.journal_sequences(organization_id,year,last_value) values(org_id,journal_year,1) on conflict(organization_id,year) do update set last_value=journal_sequences.last_value+1 returning last_value into seq;
  journal_number:=format('JE-%s-%s',journal_year,lpad(seq::text,5,'0'));
  insert into public.journal_entries(organization_id,journal_no,entry_date,memo,created_by) values(org_id,journal_number,p_entry_date,trim(p_memo),auth.uid()) returning id into entry_id;
  for line in select * from jsonb_array_elements(p_lines) loop
    insert into public.journal_lines(organization_id,journal_entry_id,account_id,description,debit,credit)
    values(org_id,entry_id,(line->>'account_id')::uuid,coalesce(line->>'description',''),coalesce((line->>'debit')::numeric,0),coalesce((line->>'credit')::numeric,0));
  end loop;
  return (select e from public.journal_entries e where e.id=entry_id);
end $$;
revoke all on function public.create_journal(date,text,jsonb) from public;
grant execute on function public.create_journal(date,text,jsonb) to authenticated;
