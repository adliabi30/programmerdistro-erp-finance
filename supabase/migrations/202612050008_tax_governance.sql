create table public.organization_finance_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  legal_name text not null default '',
  tax_registration_number text not null default '',
  tax_country_code char(2) not null default 'ID',
  base_currency char(3) not null default 'IDR',
  timezone text not null default 'Asia/Jakarta',
  fiscal_year_start_month integer not null default 1 check (fiscal_year_start_month between 1 and 12),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.organization_finance_settings enable row level security;
create policy members_can_read on public.organization_finance_settings
  for select using (public.is_org_member(organization_id));
revoke all on public.organization_finance_settings from public, anon, authenticated;
grant select on public.organization_finance_settings to authenticated;

create table public.accounting_period_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  period_year integer not null,
  period_month integer not null,
  previous_status text not null,
  new_status text not null,
  reason text not null,
  changed_by uuid not null references auth.users(id),
  changed_at timestamptz not null default now(),
  foreign key (organization_id, period_year, period_month)
    references public.accounting_periods(organization_id, period_year, period_month),
  foreign key (organization_id, changed_by)
    references public.memberships(organization_id, user_id)
);
create index accounting_period_events_org_period_idx
  on public.accounting_period_events(organization_id, period_year desc, period_month desc, changed_at desc);
alter table public.accounting_period_events enable row level security;
create policy members_can_read on public.accounting_period_events
  for select using (public.is_org_member(organization_id));
revoke all on public.accounting_period_events from public, anon, authenticated;
grant select on public.accounting_period_events to authenticated;

create table public.finance_help_articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  category text not null,
  title text not null,
  content text not null,
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.finance_help_articles (slug, category, title, content) values
  ('tax-engine', 'Pajak', 'Mengatur kode pajak', 'Buat kode pajak dengan jenis sales, purchase, atau withholding. Pilih akun pajak aktif yang sesuai: liabilitas untuk pajak keluaran/potong dan aset untuk pajak masukan. Tarif digunakan saat membuat tagihan AP atau invoice AR.'),
  ('period-lock', 'Kontrol periode', 'Tahapan penguncian periode', 'Pindahkan periode secara berurutan: open → review → soft_locked → hard_locked → closed. Jurnal baru hanya dapat diajukan pada periode open. Setiap perubahan memerlukan alasan dan tersimpan dalam riwayat.'),
  ('audit-log', 'Kontrol periode', 'Membaca audit log', 'Audit log mencatat perubahan INSERT, UPDATE, dan DELETE pada tabel keuangan yang diaudit. Gunakan filter tabel, aksi, dan rentang waktu untuk menelusuri sebelum/sesudah perubahan.'),
  ('settings', 'Pengaturan', 'Pengaturan organisasi', 'Mata uang dasar, negara pajak, zona waktu, dan awal tahun fiskal digunakan sebagai preferensi organisasi. Pengaturan ini tidak mengubah transaksi yang sudah tersimpan.'),
  ('help-requests', 'Bantuan', 'Mengirim permintaan bantuan', 'Permintaan bantuan disimpan di organisasi Anda agar dapat ditindaklanjuti administrator. Hindari mengirim kata sandi, token, atau data rekening rahasia.');

alter table public.finance_help_articles enable row level security;
create policy published_articles_are_readable on public.finance_help_articles
  for select using (is_published);
revoke all on public.finance_help_articles from public, anon, authenticated;
grant select on public.finance_help_articles to authenticated;

create table public.finance_help_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  subject text not null,
  description text not null,
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, created_by)
    references public.memberships(organization_id, user_id)
);
create index finance_help_requests_org_created_idx
  on public.finance_help_requests(organization_id, created_at desc);
alter table public.finance_help_requests enable row level security;
create policy members_can_read on public.finance_help_requests
  for select using (public.is_org_member(organization_id));
revoke all on public.finance_help_requests from public, anon, authenticated;
grant select on public.finance_help_requests to authenticated;

create trigger audit_change
  after insert or update or delete on public.organization_finance_settings
  for each row execute function public.write_audit_log();

create function public.save_tax_code(
  p_code text,
  p_name text,
  p_tax_type text,
  p_rate numeric,
  p_tax_account_id uuid,
  p_tax_code_id uuid default null,
  p_is_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  account_category text;
  saved_id uuid;
begin
  if coalesce(length(trim(p_code)), 0) = 0 or coalesce(length(trim(p_name)), 0) = 0 then
    raise exception 'Kode dan nama pajak wajib diisi.';
  end if;
  if p_tax_type is null or p_tax_type not in ('sales','purchase','withholding')
     or p_rate is null or p_rate < 0 or p_rate > 100 then
    raise exception 'Jenis atau tarif pajak tidak valid (0 sampai 100 persen).';
  end if;
  select account.category into account_category
  from public.accounts account
  where account.organization_id = org_id and account.id = p_tax_account_id
    and account.is_active and account.is_posting;
  if not found then raise exception 'Pilih akun pajak aktif dan dapat diposting.'; end if;
  if p_tax_type in ('sales','withholding') and account_category <> 'liability' then
    raise exception 'Pajak keluaran/potong harus dipetakan ke akun liabilitas.';
  end if;
  if p_tax_type = 'purchase' and account_category not in ('asset','liability') then
    raise exception 'Pajak masukan harus dipetakan ke akun aset atau liabilitas.';
  end if;
  if exists (
    select 1 from public.account_dimension_rules rule
    where rule.organization_id = org_id and rule.account_id = p_tax_account_id and rule.is_required
  ) then
    raise exception 'Akun pajak tidak boleh memiliki mandatory dimension karena dimensi tidak disediakan oleh baris pajak otomatis.';
  end if;

  if p_tax_code_id is null then
    insert into public.tax_codes (
      organization_id, code, name, tax_type, rate, tax_account_id, is_active
    ) values (
      org_id, upper(trim(p_code)), trim(p_name), p_tax_type, p_rate, p_tax_account_id,
      coalesce(p_is_active, true)
    ) returning id into saved_id;
  else
    update public.tax_codes set
      code = upper(trim(p_code)),
      name = trim(p_name),
      tax_type = p_tax_type,
      rate = p_rate,
      tax_account_id = p_tax_account_id,
      is_active = coalesce(p_is_active, true)
    where organization_id = org_id and id = p_tax_code_id
    returning id into saved_id;
    if not found then raise exception 'Kode pajak tidak ditemukan pada organisasi aktif.'; end if;
  end if;
  return saved_id;
end;
$$;
revoke all on function public.save_tax_code(text,text,text,numeric,uuid,uuid,boolean) from public, anon;
grant execute on function public.save_tax_code(text,text,text,numeric,uuid,uuid,boolean) to authenticated;

create function public.get_tax_summary(p_period_year integer, p_period_month integer)
returns table (
  tax_type text,
  tax_code_id uuid,
  tax_code text,
  tax_name text,
  rate numeric,
  taxable_base numeric,
  tax_amount numeric,
  document_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  start_date date;
  end_date date;
begin
  if p_period_year is null or p_period_year not between 1900 and 9999
     or p_period_month is null or p_period_month not between 1 and 12 then
    raise exception 'Periode laporan pajak tidak valid.';
  end if;
  start_date := make_date(p_period_year, p_period_month, 1);
  end_date := (start_date + interval '1 month')::date;
  return query
    select 'purchase'::text, tax.id, tax.code, tax.name, tax.rate,
           sum(line.quantity * line.unit_price)::numeric,
           sum(line.tax_amount)::numeric,
           count(distinct bill.id)
    from public.ap_bill_lines line
    join public.ap_bills bill
      on bill.organization_id = line.organization_id and bill.id = line.bill_id
    join public.tax_codes tax
      on tax.organization_id = line.organization_id and tax.id = line.tax_code_id
    where line.organization_id = org_id and bill.bill_date >= start_date and bill.bill_date < end_date
      and bill.status in ('approved','partially_paid','paid')
    group by tax.id, tax.code, tax.name, tax.rate
    union all
    select 'sales'::text, tax.id, tax.code, tax.name, tax.rate,
           sum(line.quantity * line.unit_price)::numeric,
           sum(line.tax_amount)::numeric,
           count(distinct invoice.id)
    from public.ar_invoice_lines line
    join public.ar_invoices invoice
      on invoice.organization_id = line.organization_id and invoice.id = line.invoice_id
    join public.tax_codes tax
      on tax.organization_id = line.organization_id and tax.id = line.tax_code_id
    where line.organization_id = org_id and invoice.invoice_date >= start_date and invoice.invoice_date < end_date
      and invoice.status in ('approved','partially_paid','paid')
    group by tax.id, tax.code, tax.name, tax.rate
    order by 1, 3;
end;
$$;
revoke all on function public.get_tax_summary(integer,integer) from public, anon;
grant execute on function public.get_tax_summary(integer,integer) to authenticated;

create function public.initialize_accounting_year(p_period_year integer)
returns setof public.accounting_periods
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
begin
  if p_period_year is null or p_period_year not between 1900 and 9999 then
    raise exception 'Tahun buku tidak valid.';
  end if;
  insert into public.accounting_periods (organization_id, period_year, period_month, status)
  select org_id, p_period_year, month_number, 'open'
  from generate_series(1,12) as months(month_number)
  on conflict (organization_id, period_year, period_month) do nothing;
  return query
    select period.* from public.accounting_periods period
    where period.organization_id = org_id and period.period_year = p_period_year
    order by period.period_month;
end;
$$;
revoke all on function public.initialize_accounting_year(integer) from public, anon;
grant execute on function public.initialize_accounting_year(integer) to authenticated;

create function public.set_accounting_period_status(
  p_period_year integer,
  p_period_month integer,
  p_new_status text,
  p_reason text
)
returns public.accounting_periods
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  actor_role text;
  period public.accounting_periods;
  previous_status text;
  allowed_transition boolean := false;
begin
  if p_period_year is null or p_period_year not between 1900 and 9999
     or p_period_month is null or p_period_month not between 1 and 12
     or p_new_status is null or p_new_status not in ('open','review','soft_locked','hard_locked','closed')
     or coalesce(length(trim(p_reason)), 0) < 5 then
    raise exception 'Tahun, bulan, status, dan alasan minimal 5 karakter wajib valid.';
  end if;
  select membership.role into actor_role
  from public.memberships membership
  where membership.organization_id = org_id and membership.user_id = auth.uid();
  select * into period from public.accounting_periods
  where organization_id = org_id and period_year = p_period_year and period_month = p_period_month
  for update;
  if not found then raise exception 'Periode belum diinisialisasi. Muat tahun buku terlebih dahulu.'; end if;
  previous_status := period.status;
  if period.status = p_new_status then raise exception 'Periode sudah berada pada status tersebut.'; end if;

  allowed_transition :=
    (period.status = 'open' and p_new_status = 'review')
    or (period.status = 'review' and p_new_status in ('open','soft_locked'))
    or (period.status = 'soft_locked' and p_new_status in ('review','hard_locked'))
    or (period.status = 'hard_locked' and p_new_status in ('soft_locked','closed'))
    or (period.status = 'closed' and p_new_status = 'hard_locked' and actor_role = 'admin');
  if not allowed_transition then
    raise exception 'Perubahan status tidak diizinkan. Ikuti tahapan open → review → soft_locked → hard_locked → closed.';
  end if;
  update public.accounting_periods set
    status = p_new_status,
    locked_by = case when p_new_status = 'open' then null else auth.uid() end,
    locked_at = case when p_new_status = 'open' then null else now() end,
    lock_reason = case when p_new_status = 'open' then null else trim(p_reason) end,
    updated_at = now()
  where organization_id = org_id and period_year = p_period_year and period_month = p_period_month
  returning * into period;
  insert into public.accounting_period_events (
    organization_id, period_year, period_month, previous_status, new_status, reason, changed_by
  ) values (org_id, p_period_year, p_period_month, previous_status, p_new_status, trim(p_reason), auth.uid());
  return period;
end;
$$;
revoke all on function public.set_accounting_period_status(integer,integer,text,text) from public, anon;
grant execute on function public.set_accounting_period_status(integer,integer,text,text) to authenticated;

create function public.save_organization_finance_settings(
  p_legal_name text,
  p_tax_registration_number text,
  p_tax_country_code text,
  p_base_currency text,
  p_timezone text,
  p_fiscal_year_start_month integer
)
returns public.organization_finance_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  result public.organization_finance_settings;
begin
  if coalesce(length(trim(p_legal_name)), 0) = 0
     or p_tax_country_code is null or p_tax_country_code !~ '^[A-Za-z]{2}$'
     or p_base_currency is null or p_base_currency !~ '^[A-Za-z]{3}$'
     or p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone)
     or p_fiscal_year_start_month is null or p_fiscal_year_start_month not between 1 and 12 then
    raise exception 'Nama legal, kode negara/mata uang, zona waktu, atau awal tahun fiskal tidak valid.';
  end if;
  insert into public.organization_finance_settings (
    organization_id, legal_name, tax_registration_number, tax_country_code,
    base_currency, timezone, fiscal_year_start_month, updated_by, updated_at
  ) values (
    org_id, trim(p_legal_name), coalesce(trim(p_tax_registration_number), ''),
    upper(p_tax_country_code), upper(p_base_currency), p_timezone,
    p_fiscal_year_start_month, auth.uid(), now()
  )
  on conflict (organization_id) do update set
    legal_name = excluded.legal_name,
    tax_registration_number = excluded.tax_registration_number,
    tax_country_code = excluded.tax_country_code,
    base_currency = excluded.base_currency,
    timezone = excluded.timezone,
    fiscal_year_start_month = excluded.fiscal_year_start_month,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at
  returning * into result;
  return result;
end;
$$;
revoke all on function public.save_organization_finance_settings(text,text,text,text,text,integer) from public, anon;
grant execute on function public.save_organization_finance_settings(text,text,text,text,text,integer) to authenticated;

create function public.create_finance_help_request(p_subject text, p_description text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  request_id uuid;
begin
  if coalesce(length(trim(p_subject)), 0) < 4 or length(trim(p_subject)) > 160
     or coalesce(length(trim(p_description)), 0) < 10 or length(trim(p_description)) > 5000 then
    raise exception 'Judul (4–160 karakter) dan deskripsi (10–5000 karakter) wajib diisi.';
  end if;
  insert into public.finance_help_requests (organization_id, created_by, subject, description)
  values (org_id, auth.uid(), trim(p_subject), trim(p_description))
  returning id into request_id;
  return request_id;
end;
$$;
revoke all on function public.create_finance_help_request(text,text) from public, anon;
grant execute on function public.create_finance_help_request(text,text) to authenticated;

create function public.set_finance_help_request_status(p_request_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  actor_role text;
begin
  select membership.role into actor_role
  from public.memberships membership
  where membership.organization_id = org_id and membership.user_id = auth.uid();
  if actor_role <> 'admin' then
    raise exception 'Hanya admin organisasi yang dapat memperbarui status permintaan bantuan.';
  end if;
  if p_status is null or p_status not in ('open','in_progress','resolved','closed') then
    raise exception 'Status permintaan bantuan tidak valid.';
  end if;
  update public.finance_help_requests set status = p_status, updated_at = now()
  where organization_id = org_id and id = p_request_id;
  if not found then raise exception 'Permintaan bantuan tidak ditemukan pada organisasi aktif.'; end if;
end;
$$;
revoke all on function public.set_finance_help_request_status(uuid,text) from public, anon;
grant execute on function public.set_finance_help_request_status(uuid,text) to authenticated;
