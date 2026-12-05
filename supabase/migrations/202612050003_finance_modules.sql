alter table public.accounts
  add column parent_account_id uuid,
  add column is_posting boolean not null default true,
  add constraint accounts_parent_account_fk
    foreign key (organization_id, parent_account_id)
    references public.accounts(organization_id, id)
    on delete restrict,
  add constraint accounts_cannot_parent_itself
    check (parent_account_id is null or parent_account_id <> id);
create index accounts_parent_idx on public.accounts(organization_id, parent_account_id);

alter table public.journal_lines
  add constraint journal_lines_organization_id_unique unique (organization_id, id);

create table public.dimensions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  dimension_type text not null check (dimension_type in ('cost_center','project','location','department','custom')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id)
);

create table public.dimension_values (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  dimension_id uuid not null,
  code text not null,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, dimension_id, code),
  unique (organization_id, id),
  unique (organization_id, dimension_id, id),
  foreign key (organization_id, dimension_id)
    references public.dimensions(organization_id, id) on delete cascade
);

create table public.account_dimension_rules (
  organization_id uuid not null,
  account_id uuid not null,
  dimension_id uuid not null,
  is_required boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id, account_id, dimension_id),
  foreign key (organization_id, account_id)
    references public.accounts(organization_id, id) on delete cascade,
  foreign key (organization_id, dimension_id)
    references public.dimensions(organization_id, id) on delete cascade
);

create table public.journal_line_dimensions (
  organization_id uuid not null,
  journal_line_id uuid not null,
  dimension_id uuid not null,
  dimension_value_id uuid not null,
  primary key (organization_id, journal_line_id, dimension_id),
  foreign key (organization_id, journal_line_id)
    references public.journal_lines(organization_id, id) on delete cascade,
  foreign key (organization_id, dimension_id, dimension_value_id)
    references public.dimension_values(organization_id, dimension_id, id)
);

create table public.recurring_journals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  memo text not null,
  frequency text not null check (frequency in ('daily','weekly','monthly','quarterly','yearly')),
  interval_count integer not null default 1 check (interval_count > 0),
  starts_on date not null,
  next_run_on date not null,
  ends_on date,
  status text not null default 'active' check (status in ('active','paused','ended')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  check (ends_on is null or ends_on >= starts_on)
);

create table public.recurring_journal_lines (
  organization_id uuid not null,
  recurring_journal_id uuid not null,
  line_no integer not null check (line_no > 0),
  account_id uuid not null,
  description text not null default '',
  debit numeric(20,2) not null default 0 check (debit >= 0),
  credit numeric(20,2) not null default 0 check (credit >= 0),
  primary key (organization_id, recurring_journal_id, line_no),
  foreign key (organization_id, recurring_journal_id)
    references public.recurring_journals(organization_id, id) on delete cascade,
  foreign key (organization_id, account_id)
    references public.accounts(organization_id, id),
  check ((debit = 0 and credit > 0) or (credit = 0 and debit > 0))
);

create table public.accruals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  reference_no text not null,
  description text not null,
  accrual_date date not null,
  reversal_date date not null,
  amount numeric(20,2) not null check (amount > 0),
  status text not null default 'draft' check (status in ('draft','pending_approval','scheduled','posted','reversed','cancelled')),
  source_journal_entry_id uuid,
  reversal_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, reference_no),
  unique (organization_id, id),
  foreign key (organization_id, source_journal_entry_id)
    references public.journal_entries(organization_id, id),
  foreign key (organization_id, reversal_journal_entry_id)
    references public.journal_entries(organization_id, id),
  check (reversal_date >= accrual_date)
);

create table public.tax_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  tax_type text not null check (tax_type in ('sales','purchase','withholding')),
  rate numeric(7,4) not null check (rate >= 0 and rate <= 100),
  tax_account_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  foreign key (organization_id, tax_account_id)
    references public.accounts(organization_id, id)
);

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  tax_number text,
  payment_terms_days integer not null default 0 check (payment_terms_days >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id)
);

create table public.ap_bills (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vendor_id uuid not null,
  bill_no text not null,
  bill_date date not null,
  due_date date not null,
  currency_code char(3) not null default 'IDR',
  subtotal numeric(20,2) not null check (subtotal >= 0),
  tax_total numeric(20,2) not null default 0 check (tax_total >= 0),
  total numeric(20,2) generated always as (subtotal + tax_total) stored,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','partially_paid','paid','void')),
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, vendor_id, bill_no),
  unique (organization_id, id),
  foreign key (organization_id, vendor_id) references public.vendors(organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id),
  check (due_date >= bill_date)
);

create table public.ap_bill_lines (
  organization_id uuid not null,
  bill_id uuid not null,
  line_no integer not null check (line_no > 0),
  description text not null,
  account_id uuid not null,
  tax_code_id uuid,
  quantity numeric(20,4) not null default 1 check (quantity > 0),
  unit_price numeric(20,2) not null check (unit_price >= 0),
  tax_amount numeric(20,2) not null default 0 check (tax_amount >= 0),
  primary key (organization_id, bill_id, line_no),
  foreign key (organization_id, bill_id) references public.ap_bills(organization_id, id) on delete cascade,
  foreign key (organization_id, account_id) references public.accounts(organization_id, id),
  foreign key (organization_id, tax_code_id) references public.tax_codes(organization_id, id)
);

create table public.ap_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vendor_id uuid not null,
  payment_no text not null,
  payment_date date not null,
  amount numeric(20,2) not null check (amount > 0),
  cash_bank_account_id uuid,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','paid','void')),
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, payment_no),
  unique (organization_id, id),
  foreign key (organization_id, vendor_id) references public.vendors(organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id)
);

create table public.ap_payment_allocations (
  organization_id uuid not null,
  payment_id uuid not null,
  bill_id uuid not null,
  amount numeric(20,2) not null check (amount > 0),
  primary key (organization_id, payment_id, bill_id),
  foreign key (organization_id, payment_id) references public.ap_payments(organization_id, id) on delete cascade,
  foreign key (organization_id, bill_id) references public.ap_bills(organization_id, id)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  tax_number text,
  payment_terms_days integer not null default 0 check (payment_terms_days >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id)
);

create table public.ar_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  invoice_no text not null,
  invoice_date date not null,
  due_date date not null,
  currency_code char(3) not null default 'IDR',
  subtotal numeric(20,2) not null check (subtotal >= 0),
  tax_total numeric(20,2) not null default 0 check (tax_total >= 0),
  total numeric(20,2) generated always as (subtotal + tax_total) stored,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','partially_paid','paid','void')),
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, customer_id, invoice_no),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id),
  check (due_date >= invoice_date)
);

create table public.ar_invoice_lines (
  organization_id uuid not null,
  invoice_id uuid not null,
  line_no integer not null check (line_no > 0),
  description text not null,
  account_id uuid not null,
  tax_code_id uuid,
  quantity numeric(20,4) not null default 1 check (quantity > 0),
  unit_price numeric(20,2) not null check (unit_price >= 0),
  tax_amount numeric(20,2) not null default 0 check (tax_amount >= 0),
  primary key (organization_id, invoice_id, line_no),
  foreign key (organization_id, invoice_id) references public.ar_invoices(organization_id, id) on delete cascade,
  foreign key (organization_id, account_id) references public.accounts(organization_id, id),
  foreign key (organization_id, tax_code_id) references public.tax_codes(organization_id, id)
);

create table public.ar_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  receipt_no text not null,
  receipt_date date not null,
  amount numeric(20,2) not null check (amount > 0),
  cash_bank_account_id uuid,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','received','void')),
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, receipt_no),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id)
);

create table public.ar_receipt_allocations (
  organization_id uuid not null,
  receipt_id uuid not null,
  invoice_id uuid not null,
  amount numeric(20,2) not null check (amount > 0),
  primary key (organization_id, receipt_id, invoice_id),
  foreign key (organization_id, receipt_id) references public.ar_receipts(organization_id, id) on delete cascade,
  foreign key (organization_id, invoice_id) references public.ar_invoices(organization_id, id)
);

create table public.cash_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  account_type text not null check (account_type in ('cash','bank')),
  currency_code char(3) not null default 'IDR',
  account_id uuid not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  foreign key (organization_id, account_id) references public.accounts(organization_id, id)
);

alter table public.ap_payments
  add constraint ap_payments_cash_bank_account_fk
  foreign key (organization_id, cash_bank_account_id)
  references public.cash_bank_accounts(organization_id, id);
alter table public.ar_receipts
  add constraint ar_receipts_cash_bank_account_fk
  foreign key (organization_id, cash_bank_account_id)
  references public.cash_bank_accounts(organization_id, id);

create table public.bank_statements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  cash_bank_account_id uuid not null,
  statement_start date not null,
  statement_end date not null,
  opening_balance numeric(20,2) not null,
  closing_balance numeric(20,2) not null,
  status text not null default 'open' check (status in ('open','reconciling','reconciled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, cash_bank_account_id) references public.cash_bank_accounts(organization_id, id),
  check (statement_end >= statement_start)
);

create table public.bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  statement_id uuid not null,
  transaction_date date not null,
  external_reference text,
  description text not null default '',
  amount numeric(20,2) not null check (amount <> 0),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, statement_id) references public.bank_statements(organization_id, id) on delete cascade
);

create table public.bank_reconciliation_matches (
  organization_id uuid not null,
  statement_line_id uuid not null,
  journal_line_id uuid not null,
  matched_amount numeric(20,2) not null check (matched_amount > 0),
  matched_by uuid not null references auth.users(id),
  matched_at timestamptz not null default now(),
  primary key (organization_id, statement_line_id, journal_line_id),
  foreign key (organization_id, statement_line_id) references public.bank_statement_lines(organization_id, id) on delete cascade,
  foreign key (organization_id, journal_line_id) references public.journal_lines(organization_id, id)
);

create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  sku text not null,
  name text not null,
  unit_of_measure text not null,
  costing_method text not null default 'weighted_average' check (costing_method in ('weighted_average','fifo')),
  inventory_account_id uuid not null,
  cogs_account_id uuid not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (organization_id, id),
  foreign key (organization_id, inventory_account_id) references public.accounts(organization_id, id),
  foreign key (organization_id, cogs_account_id) references public.accounts(organization_id, id)
);

create table public.inventory_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id)
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  item_id uuid not null,
  location_id uuid not null,
  movement_type text not null check (movement_type in ('receipt','issue','adjustment_in','adjustment_out','transfer_in','transfer_out')),
  quantity numeric(20,4) not null check (quantity > 0),
  unit_cost numeric(20,4) not null default 0 check (unit_cost >= 0),
  effective_date date not null,
  reference text,
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, item_id) references public.inventory_items(organization_id, id),
  foreign key (organization_id, location_id) references public.inventory_locations(organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id)
);

create table public.fixed_assets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  asset_code text not null,
  name text not null,
  acquired_on date not null,
  cost numeric(20,2) not null check (cost > 0),
  residual_value numeric(20,2) not null default 0 check (residual_value >= 0),
  useful_life_months integer not null check (useful_life_months > 0),
  depreciation_method text not null check (depreciation_method in ('straight_line','declining_balance')),
  asset_account_id uuid not null,
  accumulated_depreciation_account_id uuid not null,
  depreciation_expense_account_id uuid not null,
  status text not null default 'active' check (status in ('active','disposed','fully_depreciated')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, asset_code),
  unique (organization_id, id),
  foreign key (organization_id, asset_account_id) references public.accounts(organization_id, id),
  foreign key (organization_id, accumulated_depreciation_account_id) references public.accounts(organization_id, id),
  foreign key (organization_id, depreciation_expense_account_id) references public.accounts(organization_id, id),
  check (residual_value <= cost)
);

create table public.asset_depreciation_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  period_year integer not null check (period_year between 1900 and 9999),
  period_month integer not null check (period_month between 1 and 12),
  status text not null default 'draft' check (status in ('draft','pending_approval','posted','cancelled')),
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, period_year, period_month),
  unique (organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id)
);

create table public.asset_depreciation_lines (
  organization_id uuid not null,
  run_id uuid not null,
  asset_id uuid not null,
  depreciation_amount numeric(20,2) not null check (depreciation_amount > 0),
  primary key (organization_id, run_id, asset_id),
  foreign key (organization_id, run_id) references public.asset_depreciation_runs(organization_id, id) on delete cascade,
  foreign key (organization_id, asset_id) references public.fixed_assets(organization_id, id)
);

create table public.accounting_periods (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  period_year integer not null check (period_year between 1900 and 9999),
  period_month integer not null check (period_month between 1 and 12),
  status text not null default 'open' check (status in ('open','review','soft_locked','hard_locked','closed')),
  locked_by uuid references auth.users(id),
  locked_at timestamptz,
  lock_reason text,
  updated_at timestamptz not null default now(),
  primary key (organization_id, period_year, period_month),
  check ((status = 'open' and locked_at is null) or status <> 'open')
);

create table public.journal_drafts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  draft_no text not null,
  entry_date date not null,
  memo text not null,
  status text not null default 'draft' check (status in ('draft','pending_checker','pending_approver','approved','rejected','posted','cancelled')),
  created_by uuid not null references auth.users(id),
  posted_journal_entry_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, draft_no),
  unique (organization_id, id),
  foreign key (organization_id, posted_journal_entry_id) references public.journal_entries(organization_id, id)
);

create table public.journal_draft_lines (
  organization_id uuid not null,
  draft_id uuid not null,
  line_no integer not null check (line_no > 0),
  account_id uuid not null,
  description text not null default '',
  debit numeric(20,2) not null default 0 check (debit >= 0),
  credit numeric(20,2) not null default 0 check (credit >= 0),
  primary key (organization_id, draft_id, line_no),
  foreign key (organization_id, draft_id) references public.journal_drafts(organization_id, id) on delete cascade,
  foreign key (organization_id, account_id) references public.accounts(organization_id, id),
  check ((debit = 0 and credit > 0) or (credit = 0 and debit > 0))
);

create table public.journal_approval_steps (
  organization_id uuid not null,
  draft_id uuid not null,
  step_no integer not null check (step_no > 0),
  role text not null check (role in ('checker','approver')),
  assigned_to uuid references auth.users(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','skipped')),
  action_by uuid references auth.users(id),
  action_at timestamptz,
  comment text,
  primary key (organization_id, draft_id, step_no),
  foreign key (organization_id, draft_id) references public.journal_drafts(organization_id, id) on delete cascade,
  check ((status = 'pending' and action_at is null) or status <> 'pending')
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id),
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  table_name text not null,
  record_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_org_created_idx on public.audit_logs(organization_id, created_at desc);
create index ap_bills_org_due_idx on public.ap_bills(organization_id, due_date, status);
create index ar_invoices_org_due_idx on public.ar_invoices(organization_id, due_date, status);
create index inventory_movements_org_date_idx on public.inventory_movements(organization_id, effective_date desc);

create or replace function public.write_audit_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_data jsonb;
  old_data jsonb;
  new_data jsonb;
  org_id uuid;
  entity_id uuid;
begin
  if tg_op = 'DELETE' then
    row_data := to_jsonb(old);
    old_data := row_data;
  else
    row_data := to_jsonb(new);
    new_data := row_data;
    if tg_op = 'UPDATE' then old_data := to_jsonb(old); end if;
  end if;

  org_id := (row_data ->> 'organization_id')::uuid;
  entity_id := (row_data ->> 'id')::uuid;

  insert into public.audit_logs (organization_id, actor_id, action, table_name, record_id, before_data, after_data)
  values (org_id, auth.uid(), tg_op, tg_table_name, entity_id, old_data, new_data);

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.write_audit_log() from public, anon, authenticated;

create or replace function public.create_journal(p_entry_date date,p_memo text,p_lines jsonb)
returns public.journal_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  org_id uuid;
  entry_id uuid;
  line_id uuid;
  seq integer;
  journal_year integer;
  journal_month integer;
  journal_number text;
  total_debit numeric(20,2);
  total_credit numeric(20,2);
  line jsonb;
  dimension jsonb;
  account_id uuid;
begin
  select organization_id into org_id
  from public.memberships
  where user_id = auth.uid()
  order by created_at
  limit 1;

  if org_id is null then raise exception 'Akun belum terhubung ke organisasi.'; end if;
  if not exists (
    select 1 from public.memberships
    where organization_id = org_id and user_id = auth.uid() and role in ('admin','finance')
  ) then raise exception 'Anda tidak memiliki izin membuat jurnal.'; end if;
  if p_entry_date is null or p_memo is null or length(trim(p_memo)) = 0 then
    raise exception 'Tanggal dan deskripsi wajib diisi.';
  end if;
  if coalesce(jsonb_typeof(p_lines), '') <> 'array' then
    raise exception 'Rincian jurnal harus berupa daftar baris.';
  end if;
  if jsonb_array_length(p_lines) < 2 then
    raise exception 'Jurnal minimal terdiri dari dua baris.';
  end if;

  journal_year := extract(year from p_entry_date)::integer;
  journal_month := extract(month from p_entry_date)::integer;
  if exists (
    select 1 from public.accounting_periods
    where organization_id = org_id
      and period_year = journal_year
      and period_month = journal_month
      and status <> 'open'
  ) then raise exception 'Periode pembukuan tidak terbuka untuk posting.'; end if;

  select
    coalesce(sum((item ->> 'debit')::numeric), 0),
    coalesce(sum((item ->> 'credit')::numeric), 0)
  into total_debit, total_credit
  from jsonb_array_elements(p_lines) item;
  if total_debit <= 0 or total_debit <> total_credit then
    raise exception 'Jurnal tidak seimbang. Total debit harus sama dengan kredit.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) item
    where ((coalesce((item ->> 'debit')::numeric, 0) = 0) = (coalesce((item ->> 'credit')::numeric, 0) = 0))
      or coalesce((item ->> 'debit')::numeric, 0) < 0
      or coalesce((item ->> 'credit')::numeric, 0) < 0
  ) then raise exception 'Setiap baris harus berisi debit atau kredit positif.'; end if;

  for line in select * from jsonb_array_elements(p_lines) loop
    account_id := (line ->> 'account_id')::uuid;
    if not exists (
      select 1 from public.accounts
      where organization_id = org_id and id = account_id and is_active and is_posting
    ) then raise exception 'Akun tidak valid, nonaktif, atau bukan akun posting.'; end if;
    if coalesce(jsonb_typeof(line -> 'dimensions'), 'array') <> 'array' then
      raise exception 'Dimensi jurnal harus berupa daftar nilai dimensi.';
    end if;
    if exists (
      select 1
      from public.account_dimension_rules rule
      where rule.organization_id = org_id and rule.account_id = account_id and rule.is_required
        and not exists (
          select 1
          from jsonb_array_elements(coalesce(line -> 'dimensions', '[]'::jsonb)) supplied
          join public.dimension_values value
            on value.organization_id = org_id
            and value.dimension_id = rule.dimension_id
            and value.id = (supplied ->> 'value_id')::uuid
            and value.is_active
          where (supplied ->> 'dimension_id')::uuid = rule.dimension_id
        )
    ) then raise exception 'Dimensi wajib belum dilengkapi pada salah satu baris jurnal.'; end if;
    for dimension in select * from jsonb_array_elements(coalesce(line -> 'dimensions', '[]'::jsonb)) loop
      if not exists (
        select 1
        from public.dimension_values value
        where value.organization_id = org_id
          and value.dimension_id = (dimension ->> 'dimension_id')::uuid
          and value.id = (dimension ->> 'value_id')::uuid
          and value.is_active
      ) then raise exception 'Nilai dimensi tidak valid atau tidak aktif.'; end if;
    end loop;
  end loop;

  insert into public.journal_sequences(organization_id, year, last_value)
  values (org_id, journal_year, 1)
  on conflict (organization_id, year)
  do update set last_value = public.journal_sequences.last_value + 1
  returning last_value into seq;

  journal_number := format('JE-%s-%s', journal_year, lpad(seq::text, 5, '0'));
  insert into public.journal_entries(organization_id, journal_no, entry_date, memo, created_by)
  values (org_id, journal_number, p_entry_date, trim(p_memo), auth.uid())
  returning id into entry_id;

  for line in select * from jsonb_array_elements(p_lines) loop
    insert into public.journal_lines(organization_id, journal_entry_id, account_id, description, debit, credit)
    values (
      org_id,
      entry_id,
      (line ->> 'account_id')::uuid,
      coalesce(line ->> 'description', ''),
      coalesce((line ->> 'debit')::numeric, 0),
      coalesce((line ->> 'credit')::numeric, 0)
    )
    returning id into line_id;

    for dimension in select * from jsonb_array_elements(coalesce(line -> 'dimensions', '[]'::jsonb)) loop
      insert into public.journal_line_dimensions(organization_id, journal_line_id, dimension_id, dimension_value_id)
      values (org_id, line_id, (dimension ->> 'dimension_id')::uuid, (dimension ->> 'value_id')::uuid);
    end loop;
  end loop;

  return (select entry from public.journal_entries entry where entry.id = entry_id);
end;
$$;
revoke all on function public.create_journal(date,text,jsonb) from public;
grant execute on function public.create_journal(date,text,jsonb) to authenticated;

do $$
declare
  table_name text;
  module_tables text[] := array[
    'dimensions','dimension_values','account_dimension_rules','journal_line_dimensions',
    'recurring_journals','recurring_journal_lines','accruals','tax_codes',
    'vendors','ap_bills','ap_bill_lines','ap_payments','ap_payment_allocations',
    'customers','ar_invoices','ar_invoice_lines','ar_receipts','ar_receipt_allocations',
    'cash_bank_accounts','bank_statements','bank_statement_lines','bank_reconciliation_matches',
    'inventory_items','inventory_locations','inventory_movements','fixed_assets',
    'asset_depreciation_runs','asset_depreciation_lines','accounting_periods',
    'journal_drafts','journal_draft_lines','journal_approval_steps'
  ];
  audited_tables text[] := array[
    'accounts','journal_entries','journal_lines',
    'dimensions','dimension_values','account_dimension_rules','journal_line_dimensions',
    'recurring_journals','recurring_journal_lines','accruals','tax_codes',
    'vendors','ap_bills','ap_bill_lines','ap_payments','ap_payment_allocations',
    'customers','ar_invoices','ar_invoice_lines','ar_receipts','ar_receipt_allocations',
    'cash_bank_accounts','bank_statements','bank_statement_lines','bank_reconciliation_matches',
    'inventory_items','inventory_locations','inventory_movements','fixed_assets',
    'asset_depreciation_runs','asset_depreciation_lines','accounting_periods',
    'journal_drafts','journal_draft_lines','journal_approval_steps'
  ];
begin
  foreach table_name in array module_tables loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('create policy members_can_read on public.%I for select using (public.is_org_member(organization_id))', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated', table_name);
    execute format('grant select on table public.%I to authenticated', table_name);
  end loop;

  alter table public.audit_logs enable row level security;
  create policy "members can read audit logs" on public.audit_logs for select using (public.is_org_member(organization_id));
  revoke all on table public.audit_logs from public, anon, authenticated;
  grant select on table public.audit_logs to authenticated;

  foreach table_name in array audited_tables loop
    execute format('create trigger audit_change after insert or update or delete on public.%I for each row execute function public.write_audit_log()', table_name);
  end loop;
end;
$$;
