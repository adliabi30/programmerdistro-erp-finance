alter table public.journal_drafts
  drop constraint journal_drafts_source_type_check;
alter table public.journal_drafts
  add constraint journal_drafts_source_type_check
    check (source_type in (
      'manual','recurring','accrual','accrual_reversal',
      'ap_bill','ar_invoice','ap_payment','ar_receipt',
      'cash_transfer','inventory','asset_acquisition','depreciation'
    ));

create or replace function public._create_journal_draft(
  p_organization_id uuid,
  p_maker_id uuid,
  p_entry_date date,
  p_memo text,
  p_lines jsonb,
  p_checker_id uuid,
  p_approver_id uuid,
  p_source_type text default 'manual',
  p_source_id uuid default null
)
returns public.journal_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft_id uuid;
  item jsonb;
  line_number integer := 0;
  result public.journal_drafts;
begin
  if p_memo is null or length(trim(p_memo)) = 0 then
    raise exception 'Deskripsi jurnal wajib diisi.';
  end if;
  if p_source_type not in (
    'manual','recurring','accrual','accrual_reversal',
    'ap_bill','ar_invoice','ap_payment','ar_receipt',
    'cash_transfer','inventory','asset_acquisition','depreciation'
  ) then
    raise exception 'Sumber jurnal tidak valid.';
  end if;
  if p_maker_id = p_checker_id or p_maker_id = p_approver_id
     or p_checker_id = p_approver_id then
    raise exception 'Maker, checker, dan approver harus merupakan anggota yang berbeda.';
  end if;
  if not exists (
    select 1 from public.memberships membership
    where membership.organization_id = p_organization_id
      and membership.user_id = p_maker_id
      and membership.role in ('admin','finance')
  ) then raise exception 'Maker tidak memiliki akses ke organisasi ini.'; end if;
  if not exists (
    select 1 from public.memberships membership
    where membership.organization_id = p_organization_id
      and membership.user_id = p_checker_id
      and membership.role in ('admin','finance')
  ) then raise exception 'Checker harus merupakan anggota admin/finance.'; end if;
  if not exists (
    select 1 from public.memberships membership
    where membership.organization_id = p_organization_id
      and membership.user_id = p_approver_id
      and membership.role in ('admin','finance')
  ) then raise exception 'Approver harus merupakan anggota admin/finance.'; end if;

  perform public._validate_finance_lines(p_organization_id, p_entry_date, p_lines);

  insert into public.journal_drafts (
    organization_id, draft_no, entry_date, memo, status, created_by, source_type, source_id
  ) values (
    p_organization_id,
    format('DRAFT-%s-%s', extract(year from p_entry_date)::integer, substr(gen_random_uuid()::text, 1, 8)),
    p_entry_date, trim(p_memo), 'pending_checker', p_maker_id, p_source_type, p_source_id
  ) returning id into draft_id;

  for item in select * from jsonb_array_elements(p_lines) loop
    line_number := line_number + 1;
    insert into public.journal_draft_lines (
      organization_id, draft_id, line_no, account_id, description, debit, credit, dimensions
    ) values (
      p_organization_id, draft_id, line_number, (item ->> 'account_id')::uuid,
      coalesce(item ->> 'description', ''),
      coalesce((item ->> 'debit')::numeric, 0),
      coalesce((item ->> 'credit')::numeric, 0),
      coalesce(item -> 'dimensions', '[]'::jsonb)
    );
  end loop;

  insert into public.journal_approval_steps (
    organization_id, draft_id, step_no, role, assigned_to
  ) values
    (p_organization_id, draft_id, 1, 'checker', p_checker_id),
    (p_organization_id, draft_id, 2, 'approver', p_approver_id);

  select draft.* into result from public.journal_drafts draft
  where draft.organization_id = p_organization_id and draft.id = draft_id;
  return result;
end;
$$;
revoke all on function public._create_journal_draft(uuid,uuid,date,text,jsonb,uuid,uuid,text,uuid) from public, anon, authenticated;

alter table public.ap_bills
  add column control_account_id uuid,
  add constraint ap_bills_control_account_fk
    foreign key (organization_id, control_account_id)
    references public.accounts(organization_id, id);
alter table public.ar_invoices
  add column control_account_id uuid,
  add constraint ar_invoices_control_account_fk
    foreign key (organization_id, control_account_id)
    references public.accounts(organization_id, id);
alter table public.ap_bill_lines
  add column dimensions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(dimensions) = 'array');
alter table public.ar_invoice_lines
  add column dimensions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(dimensions) = 'array');
alter table public.fixed_assets
  drop constraint fixed_assets_status_check,
  add constraint fixed_assets_status_check
    check (status in ('pending_acquisition','active','disposed','fully_depreciated','cancelled')),
  add column accumulated_depreciation numeric(20,2) not null default 0
    check (accumulated_depreciation >= 0),
  add column acquisition_journal_entry_id uuid,
  add constraint fixed_assets_acquisition_journal_fk
    foreign key (organization_id, acquisition_journal_entry_id)
    references public.journal_entries(organization_id, id);
alter table public.inventory_movements
  add column status text not null default 'posted'
    check (status in ('pending_approval','posted','rejected')),
  add column journal_draft_id uuid,
  add constraint inventory_movements_draft_fk
    foreign key (organization_id, journal_draft_id)
    references public.journal_drafts(organization_id, id);

create table public.cash_bank_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  transfer_no text not null,
  transfer_date date not null,
  source_account_id uuid not null,
  destination_account_id uuid not null,
  amount numeric(20,2) not null check (amount > 0),
  memo text not null,
  status text not null default 'pending_approval'
    check (status in ('pending_approval','posted','rejected')),
  journal_draft_id uuid,
  posted_journal_entry_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, transfer_no),
  unique (organization_id, id),
  foreign key (organization_id, source_account_id)
    references public.cash_bank_accounts(organization_id, id),
  foreign key (organization_id, destination_account_id)
    references public.cash_bank_accounts(organization_id, id),
  foreign key (organization_id, journal_draft_id)
    references public.journal_drafts(organization_id, id),
  foreign key (organization_id, posted_journal_entry_id)
    references public.journal_entries(organization_id, id),
  check (source_account_id <> destination_account_id)
);

create table public.inventory_balances (
  organization_id uuid not null,
  item_id uuid not null,
  location_id uuid not null,
  quantity numeric(20,4) not null default 0 check (quantity >= 0),
  inventory_value numeric(20,2) not null default 0 check (inventory_value >= 0),
  updated_at timestamptz not null default now(),
  primary key (organization_id, item_id, location_id),
  foreign key (organization_id, item_id)
    references public.inventory_items(organization_id, id),
  foreign key (organization_id, location_id)
    references public.inventory_locations(organization_id, id)
);

create table public.inventory_cost_layers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null,
  location_id uuid not null,
  source_movement_id uuid,
  initial_quantity numeric(20,4) not null check (initial_quantity > 0),
  remaining_quantity numeric(20,4) not null check (remaining_quantity >= 0),
  unit_cost numeric(20,4) not null check (unit_cost >= 0),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, item_id)
    references public.inventory_items(organization_id, id),
  foreign key (organization_id, location_id)
    references public.inventory_locations(organization_id, id),
  foreign key (organization_id, source_movement_id)
    references public.inventory_movements(organization_id, id),
  check (remaining_quantity <= initial_quantity)
);

create table public.inventory_movement_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  movement_id uuid not null,
  cost_layer_id uuid,
  quantity numeric(20,4) not null check (quantity > 0),
  unit_cost numeric(20,4) not null check (unit_cost >= 0),
  unique (organization_id, id),
  foreign key (organization_id, movement_id)
    references public.inventory_movements(organization_id, id) on delete cascade,
  foreign key (organization_id, cost_layer_id)
    references public.inventory_cost_layers(organization_id, id)
);

alter table public.asset_depreciation_runs
  drop constraint asset_depreciation_runs_organization_id_period_year_period_month_key;
create unique index asset_depreciation_runs_active_period_unique
  on public.asset_depreciation_runs (organization_id, period_year, period_month)
  where status <> 'cancelled';

alter table public.cash_bank_transfers enable row level security;
create policy members_can_read on public.cash_bank_transfers
  for select using (public.is_org_member(organization_id));
revoke all on public.cash_bank_transfers from public, anon, authenticated;
grant select on public.cash_bank_transfers to authenticated;

alter table public.inventory_balances enable row level security;
create policy members_can_read on public.inventory_balances
  for select using (public.is_org_member(organization_id));
revoke all on public.inventory_balances from public, anon, authenticated;
grant select on public.inventory_balances to authenticated;

alter table public.inventory_cost_layers enable row level security;
create policy members_can_read on public.inventory_cost_layers
  for select using (public.is_org_member(organization_id));
revoke all on public.inventory_cost_layers from public, anon, authenticated;
grant select on public.inventory_cost_layers to authenticated;

alter table public.inventory_movement_allocations enable row level security;
create policy members_can_read on public.inventory_movement_allocations
  for select using (public.is_org_member(organization_id));
revoke all on public.inventory_movement_allocations from public, anon, authenticated;
grant select on public.inventory_movement_allocations to authenticated;

create trigger audit_change
  after insert or update or delete on public.cash_bank_transfers
  for each row execute function public.write_audit_log();
create trigger audit_change
  after insert or update or delete on public.inventory_balances
  for each row execute function public.write_audit_log();
create trigger audit_change
  after insert or update or delete on public.inventory_cost_layers
  for each row execute function public.write_audit_log();
create trigger audit_change
  after insert or update or delete on public.inventory_movement_allocations
  for each row execute function public.write_audit_log();

insert into public.inventory_balances (
  organization_id, item_id, location_id, quantity, inventory_value
)
select movement.organization_id,
       movement.item_id,
       movement.location_id,
       sum(case when movement.movement_type in ('receipt','adjustment_in','transfer_in')
                then movement.quantity else -movement.quantity end),
       greatest(sum(case when movement.movement_type in ('receipt','adjustment_in','transfer_in')
                         then movement.quantity * movement.unit_cost
                         else -movement.quantity * movement.unit_cost end), 0)
from public.inventory_movements movement
where movement.status = 'posted'
group by movement.organization_id, movement.item_id, movement.location_id
having sum(case when movement.movement_type in ('receipt','adjustment_in','transfer_in')
                then movement.quantity else -movement.quantity end) > 0
on conflict (organization_id, item_id, location_id) do nothing;

insert into public.inventory_cost_layers (
  organization_id, item_id, location_id, initial_quantity,
  remaining_quantity, unit_cost
)
select balance.organization_id, balance.item_id, balance.location_id,
       balance.quantity, balance.quantity,
       case when balance.quantity = 0 then 0 else balance.inventory_value / balance.quantity end
from public.inventory_balances balance
where balance.quantity > 0
  and exists (
    select 1 from public.inventory_items item
    where item.organization_id = balance.organization_id
      and item.id = balance.item_id
      and item.costing_method = 'fifo'
  );

create or replace function public._operations_org_id()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare org_id uuid;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
    and membership.role in ('admin','finance')
  order by membership.created_at
  limit 1;
  if org_id is null then
    raise exception 'Hanya anggota admin/finance yang dapat menjalankan modul operasional.';
  end if;
  return org_id;
end;
$$;
revoke all on function public._operations_org_id() from public, anon, authenticated;

create function public.create_operations_master(p_kind text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  result jsonb;
  account_id uuid;
begin
  if coalesce(jsonb_typeof(p_data), '') <> 'object' then
    raise exception 'Data master harus berupa objek.';
  end if;
  if coalesce(length(trim(p_data ->> 'code')), 0) = 0
     or coalesce(length(trim(p_data ->> 'name')), 0) = 0 then
    raise exception 'Kode dan nama wajib diisi.';
  end if;

  case p_kind
    when 'vendor' then
      insert into public.vendors as created (organization_id, code, name, tax_number, payment_terms_days)
      values (org_id, upper(trim(p_data ->> 'code')), trim(p_data ->> 'name'),
        nullif(trim(p_data ->> 'tax_number'), ''),
        coalesce((p_data ->> 'payment_terms_days')::integer, 0))
      returning to_jsonb(created.*) into result;
    when 'customer' then
      insert into public.customers as created (organization_id, code, name, tax_number, payment_terms_days)
      values (org_id, upper(trim(p_data ->> 'code')), trim(p_data ->> 'name'),
        nullif(trim(p_data ->> 'tax_number'), ''),
        coalesce((p_data ->> 'payment_terms_days')::integer, 0))
      returning to_jsonb(created.*) into result;
    when 'cash_bank' then
      account_id := (p_data ->> 'account_id')::uuid;
      if not exists (
        select 1 from public.accounts account
        where account.organization_id = org_id and account.id = account_id
          and account.is_active and account.is_posting and account.category = 'asset'
      ) then raise exception 'Pilih akun buku besar aset yang aktif dan dapat diposting.'; end if;
      insert into public.cash_bank_accounts as created (
        organization_id, code, name, account_type, currency_code, account_id
      ) values (
        org_id, upper(trim(p_data ->> 'code')), trim(p_data ->> 'name'),
        p_data ->> 'account_type', upper(coalesce(nullif(trim(p_data ->> 'currency_code'), ''), 'IDR')),
        account_id
      ) returning to_jsonb(created.*) into result;
    when 'inventory_item' then
      account_id := (p_data ->> 'inventory_account_id')::uuid;
      if not exists (
        select 1 from public.accounts account
        where account.organization_id = org_id and account.id = account_id
          and account.is_active and account.is_posting and account.category = 'asset'
      ) then raise exception 'Akun persediaan harus akun aset aktif dan dapat diposting.'; end if;
      account_id := (p_data ->> 'cogs_account_id')::uuid;
      if not exists (
        select 1 from public.accounts account
        where account.organization_id = org_id and account.id = account_id
          and account.is_active and account.is_posting and account.category in ('expense','cogs')
      ) then raise exception 'Akun HPP harus akun beban/HPP aktif dan dapat diposting.'; end if;
      insert into public.inventory_items as created (
        organization_id, sku, name, unit_of_measure, costing_method,
        inventory_account_id, cogs_account_id
      ) values (
        org_id, upper(trim(p_data ->> 'code')), trim(p_data ->> 'name'),
        coalesce(nullif(trim(p_data ->> 'unit_of_measure'), ''), 'unit'),
        coalesce(nullif(p_data ->> 'costing_method', ''), 'weighted_average'),
        (p_data ->> 'inventory_account_id')::uuid, (p_data ->> 'cogs_account_id')::uuid
      ) returning to_jsonb(created.*) into result;
    when 'inventory_location' then
      insert into public.inventory_locations as created (organization_id, code, name)
      values (org_id, upper(trim(p_data ->> 'code')), trim(p_data ->> 'name'))
      returning to_jsonb(created.*) into result;
    else raise exception 'Jenis master operasional tidak dikenali.';
  end case;
  return result;
end;
$$;
revoke all on function public.create_operations_master(text,jsonb) from public, anon;
grant execute on function public.create_operations_master(text,jsonb) to authenticated;

create function public.submit_ap_bill(
  p_vendor_id uuid, p_bill_no text, p_bill_date date, p_due_date date,
  p_control_account_id uuid, p_lines jsonb, p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  bill_id uuid;
  draft public.journal_drafts;
  item jsonb;
  tax_code public.tax_codes;
  line_no integer := 0;
  line_net numeric(20,2);
  line_tax numeric(20,2);
  subtotal numeric(20,2) := 0;
  tax_total numeric(20,2) := 0;
  journal_lines jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.vendors where organization_id = org_id and id = p_vendor_id and is_active) then
    raise exception 'Pemasok tidak ditemukan atau nonaktif.';
  end if;
  if p_bill_no is null or length(trim(p_bill_no)) = 0 or p_bill_date is null
     or p_due_date is null or p_due_date < p_bill_date then
    raise exception 'Nomor tagihan dan tanggal jatuh tempo harus valid.';
  end if;
  if not exists (
    select 1 from public.accounts account
    where account.organization_id = org_id and account.id = p_control_account_id
      and account.is_active and account.is_posting and account.category = 'liability'
  ) then raise exception 'Akun kontrol hutang harus akun liabilitas aktif.'; end if;
  if coalesce(jsonb_typeof(p_lines), '') <> 'array' or jsonb_array_length(p_lines) < 1 then
    raise exception 'Tagihan harus memiliki minimal satu baris.';
  end if;

  insert into public.ap_bills (
    organization_id, vendor_id, bill_no, bill_date, due_date, subtotal, tax_total,
    status, created_by, control_account_id
  ) values (org_id, p_vendor_id, trim(p_bill_no), p_bill_date, p_due_date, 0, 0,
    'pending_approval', auth.uid(), p_control_account_id)
  returning id into bill_id;

  for item in select * from jsonb_array_elements(p_lines) loop
    line_no := line_no + 1;
    if nullif(item ->> 'quantity', '') is null or nullif(item ->> 'unit_price', '') is null then
      raise exception 'Kuantitas dan harga satuan baris tagihan wajib diisi.';
    end if;
    line_net := round((item ->> 'quantity')::numeric * (item ->> 'unit_price')::numeric, 2);
    if line_net is null or line_net <= 0 then raise exception 'Nilai bersih setiap baris tagihan harus lebih besar dari nol.'; end if;
    line_tax := 0;
    if nullif(item ->> 'tax_code_id', '') is not null then
      select * into tax_code from public.tax_codes
      where organization_id = org_id and id = (item ->> 'tax_code_id')::uuid
        and is_active and tax_type = 'purchase' and tax_account_id is not null;
      if not found then raise exception 'Kode pajak pembelian tidak valid atau belum dipetakan ke akun.'; end if;
      line_tax := round(line_net * tax_code.rate / 100, 2);
      if line_tax > 0 then
        journal_lines := journal_lines || jsonb_build_array(jsonb_build_object(
          'account_id', tax_code.tax_account_id, 'description', 'Pajak pembelian ' || tax_code.code,
          'debit', line_tax, 'credit', 0, 'dimensions', '[]'::jsonb
        ));
      end if;
    end if;
    insert into public.ap_bill_lines (
      organization_id, bill_id, line_no, description, account_id, tax_code_id,
      quantity, unit_price, tax_amount, dimensions
    ) values (
      org_id, bill_id, line_no, coalesce(item ->> 'description', ''),
      (item ->> 'account_id')::uuid, nullif(item ->> 'tax_code_id', '')::uuid,
      (item ->> 'quantity')::numeric, (item ->> 'unit_price')::numeric,
      line_tax, coalesce(item -> 'dimensions', '[]'::jsonb)
    );
    subtotal := subtotal + line_net;
    tax_total := tax_total + line_tax;
    journal_lines := jsonb_build_array(jsonb_build_object(
      'account_id', item ->> 'account_id', 'description', coalesce(item ->> 'description', ''),
      'debit', line_net, 'credit', 0, 'dimensions', coalesce(item -> 'dimensions', '[]'::jsonb)
    )) || journal_lines;
  end loop;

  journal_lines := journal_lines || jsonb_build_array(jsonb_build_object(
    'account_id', p_control_account_id, 'description', 'Hutang usaha ' || trim(p_bill_no),
    'debit', 0, 'credit', subtotal + tax_total, 'dimensions', '[]'::jsonb
  ));
  update public.ap_bills set subtotal = submit_ap_bill.subtotal, tax_total = submit_ap_bill.tax_total
  where organization_id = org_id and id = bill_id;
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_bill_date, 'Tagihan vendor ' || trim(p_bill_no),
    journal_lines, p_checker_id, p_approver_id, 'ap_bill', bill_id
  );
  return bill_id;
end;
$$;
revoke all on function public.submit_ap_bill(uuid,text,date,date,uuid,jsonb,uuid,uuid) from public, anon;
grant execute on function public.submit_ap_bill(uuid,text,date,date,uuid,jsonb,uuid,uuid) to authenticated;

create function public.submit_ar_invoice(
  p_customer_id uuid, p_invoice_no text, p_invoice_date date, p_due_date date,
  p_control_account_id uuid, p_lines jsonb, p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  invoice_id uuid;
  draft public.journal_drafts;
  item jsonb;
  tax_code public.tax_codes;
  line_no integer := 0;
  line_net numeric(20,2);
  line_tax numeric(20,2);
  subtotal numeric(20,2) := 0;
  tax_total numeric(20,2) := 0;
  journal_lines jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.customers where organization_id = org_id and id = p_customer_id and is_active) then
    raise exception 'Pelanggan tidak ditemukan atau nonaktif.';
  end if;
  if p_invoice_no is null or length(trim(p_invoice_no)) = 0 or p_invoice_date is null
     or p_due_date is null or p_due_date < p_invoice_date then
    raise exception 'Nomor invoice dan tanggal jatuh tempo harus valid.';
  end if;
  if not exists (
    select 1 from public.accounts account
    where account.organization_id = org_id and account.id = p_control_account_id
      and account.is_active and account.is_posting and account.category = 'asset'
  ) then raise exception 'Akun kontrol piutang harus akun aset aktif.'; end if;
  if coalesce(jsonb_typeof(p_lines), '') <> 'array' or jsonb_array_length(p_lines) < 1 then
    raise exception 'Invoice harus memiliki minimal satu baris.';
  end if;

  insert into public.ar_invoices (
    organization_id, customer_id, invoice_no, invoice_date, due_date, subtotal, tax_total,
    status, created_by, control_account_id
  ) values (org_id, p_customer_id, trim(p_invoice_no), p_invoice_date, p_due_date, 0, 0,
    'pending_approval', auth.uid(), p_control_account_id)
  returning id into invoice_id;

  for item in select * from jsonb_array_elements(p_lines) loop
    line_no := line_no + 1;
    if nullif(item ->> 'quantity', '') is null or nullif(item ->> 'unit_price', '') is null then
      raise exception 'Kuantitas dan harga satuan baris invoice wajib diisi.';
    end if;
    line_net := round((item ->> 'quantity')::numeric * (item ->> 'unit_price')::numeric, 2);
    if line_net is null or line_net <= 0 then raise exception 'Nilai bersih setiap baris invoice harus lebih besar dari nol.'; end if;
    line_tax := 0;
    if nullif(item ->> 'tax_code_id', '') is not null then
      select * into tax_code from public.tax_codes
      where organization_id = org_id and id = (item ->> 'tax_code_id')::uuid
        and is_active and tax_type = 'sales' and tax_account_id is not null;
      if not found then raise exception 'Kode pajak penjualan tidak valid atau belum dipetakan ke akun.'; end if;
      line_tax := round(line_net * tax_code.rate / 100, 2);
      if line_tax > 0 then
        journal_lines := journal_lines || jsonb_build_array(jsonb_build_object(
          'account_id', tax_code.tax_account_id, 'description', 'Pajak penjualan ' || tax_code.code,
          'debit', 0, 'credit', line_tax, 'dimensions', '[]'::jsonb
        ));
      end if;
    end if;
    insert into public.ar_invoice_lines (
      organization_id, invoice_id, line_no, description, account_id, tax_code_id,
      quantity, unit_price, tax_amount, dimensions
    ) values (
      org_id, invoice_id, line_no, coalesce(item ->> 'description', ''),
      (item ->> 'account_id')::uuid, nullif(item ->> 'tax_code_id', '')::uuid,
      (item ->> 'quantity')::numeric, (item ->> 'unit_price')::numeric,
      line_tax, coalesce(item -> 'dimensions', '[]'::jsonb)
    );
    subtotal := subtotal + line_net;
    tax_total := tax_total + line_tax;
    journal_lines := jsonb_build_array(jsonb_build_object(
      'account_id', item ->> 'account_id', 'description', coalesce(item ->> 'description', ''),
      'debit', 0, 'credit', line_net, 'dimensions', coalesce(item -> 'dimensions', '[]'::jsonb)
    )) || journal_lines;
  end loop;

  journal_lines := jsonb_build_array(jsonb_build_object(
    'account_id', p_control_account_id, 'description', 'Piutang usaha ' || trim(p_invoice_no),
    'debit', subtotal + tax_total, 'credit', 0, 'dimensions', '[]'::jsonb
  )) || journal_lines;
  update public.ar_invoices set subtotal = submit_ar_invoice.subtotal, tax_total = submit_ar_invoice.tax_total
  where organization_id = org_id and id = invoice_id;
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_invoice_date, 'Invoice pelanggan ' || trim(p_invoice_no),
    journal_lines, p_checker_id, p_approver_id, 'ar_invoice', invoice_id
  );
  return invoice_id;
end;
$$;
revoke all on function public.submit_ar_invoice(uuid,text,date,date,uuid,jsonb,uuid,uuid) from public, anon;
grant execute on function public.submit_ar_invoice(uuid,text,date,date,uuid,jsonb,uuid,uuid) to authenticated;

create function public.submit_ap_payment(
  p_bill_id uuid, p_cash_bank_account_id uuid, p_payment_no text,
  p_payment_date date, p_amount numeric, p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  bill public.ap_bills;
  cash_account public.cash_bank_accounts;
  allocated numeric(20,2);
  payment_id uuid;
  draft public.journal_drafts;
  journal_lines jsonb;
begin
  select * into bill from public.ap_bills
  where organization_id = org_id and id = p_bill_id and status in ('approved','partially_paid')
  for update;
  if not found then raise exception 'Tagihan belum disetujui atau tidak ditemukan.'; end if;
  select * into cash_account from public.cash_bank_accounts
  where organization_id = org_id and id = p_cash_bank_account_id and is_active;
  if not found then raise exception 'Rekening kas/bank tidak valid atau nonaktif.'; end if;
  select coalesce(sum(allocation.amount),0) into allocated
  from public.ap_payment_allocations allocation
  join public.ap_payments payment
    on payment.organization_id = allocation.organization_id and payment.id = allocation.payment_id
  where allocation.organization_id = org_id and allocation.bill_id = p_bill_id
    and payment.status in ('pending_approval','approved','paid');
  if p_amount is null or p_amount <= 0 or allocated + p_amount > bill.total then
    raise exception 'Nilai pembayaran harus positif dan tidak boleh melebihi sisa tagihan.';
  end if;
  if p_payment_no is null or length(trim(p_payment_no)) = 0 or p_payment_date is null then
    raise exception 'Nomor dan tanggal pembayaran wajib diisi.';
  end if;
  insert into public.ap_payments (
    organization_id, vendor_id, payment_no, payment_date, amount,
    cash_bank_account_id, status, created_by
  ) values (
    org_id, bill.vendor_id, trim(p_payment_no), p_payment_date, p_amount,
    p_cash_bank_account_id, 'pending_approval', auth.uid()
  ) returning id into payment_id;
  insert into public.ap_payment_allocations (organization_id, payment_id, bill_id, amount)
  values (org_id, payment_id, p_bill_id, p_amount);
  journal_lines := jsonb_build_array(
    jsonb_build_object('account_id', bill.control_account_id, 'description', 'Pelunasan hutang ' || bill.bill_no,
      'debit', p_amount, 'credit', 0, 'dimensions', '[]'::jsonb),
    jsonb_build_object('account_id', cash_account.account_id, 'description', 'Pembayaran ' || trim(p_payment_no),
      'debit', 0, 'credit', p_amount, 'dimensions', '[]'::jsonb)
  );
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_payment_date, 'Pembayaran vendor ' || trim(p_payment_no),
    journal_lines, p_checker_id, p_approver_id, 'ap_payment', payment_id
  );
  return payment_id;
end;
$$;
revoke all on function public.submit_ap_payment(uuid,uuid,text,date,numeric,uuid,uuid) from public, anon;
grant execute on function public.submit_ap_payment(uuid,uuid,text,date,numeric,uuid,uuid) to authenticated;

create function public.submit_ar_receipt(
  p_invoice_id uuid, p_cash_bank_account_id uuid, p_receipt_no text,
  p_receipt_date date, p_amount numeric, p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  invoice public.ar_invoices;
  cash_account public.cash_bank_accounts;
  allocated numeric(20,2);
  receipt_id uuid;
  draft public.journal_drafts;
  journal_lines jsonb;
begin
  select * into invoice from public.ar_invoices
  where organization_id = org_id and id = p_invoice_id and status in ('approved','partially_paid')
  for update;
  if not found then raise exception 'Invoice belum disetujui atau tidak ditemukan.'; end if;
  select * into cash_account from public.cash_bank_accounts
  where organization_id = org_id and id = p_cash_bank_account_id and is_active;
  if not found then raise exception 'Rekening kas/bank tidak valid atau nonaktif.'; end if;
  select coalesce(sum(allocation.amount),0) into allocated
  from public.ar_receipt_allocations allocation
  join public.ar_receipts receipt
    on receipt.organization_id = allocation.organization_id and receipt.id = allocation.receipt_id
  where allocation.organization_id = org_id and allocation.invoice_id = p_invoice_id
    and receipt.status in ('pending_approval','approved','received');
  if p_amount is null or p_amount <= 0 or allocated + p_amount > invoice.total then
    raise exception 'Nilai penerimaan harus positif dan tidak boleh melebihi sisa piutang.';
  end if;
  if p_receipt_no is null or length(trim(p_receipt_no)) = 0 or p_receipt_date is null then
    raise exception 'Nomor dan tanggal penerimaan wajib diisi.';
  end if;
  insert into public.ar_receipts (
    organization_id, customer_id, receipt_no, receipt_date, amount,
    cash_bank_account_id, status, created_by
  ) values (
    org_id, invoice.customer_id, trim(p_receipt_no), p_receipt_date, p_amount,
    p_cash_bank_account_id, 'pending_approval', auth.uid()
  ) returning id into receipt_id;
  insert into public.ar_receipt_allocations (organization_id, receipt_id, invoice_id, amount)
  values (org_id, receipt_id, p_invoice_id, p_amount);
  journal_lines := jsonb_build_array(
    jsonb_build_object('account_id', cash_account.account_id, 'description', 'Penerimaan ' || trim(p_receipt_no),
      'debit', p_amount, 'credit', 0, 'dimensions', '[]'::jsonb),
    jsonb_build_object('account_id', invoice.control_account_id, 'description', 'Pelunasan piutang ' || invoice.invoice_no,
      'debit', 0, 'credit', p_amount, 'dimensions', '[]'::jsonb)
  );
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_receipt_date, 'Penerimaan pelanggan ' || trim(p_receipt_no),
    journal_lines, p_checker_id, p_approver_id, 'ar_receipt', receipt_id
  );
  return receipt_id;
end;
$$;
revoke all on function public.submit_ar_receipt(uuid,uuid,text,date,numeric,uuid,uuid) from public, anon;
grant execute on function public.submit_ar_receipt(uuid,uuid,text,date,numeric,uuid,uuid) to authenticated;

create function public.submit_cash_bank_transfer(
  p_transfer_no text, p_transfer_date date, p_source_account_id uuid,
  p_destination_account_id uuid, p_amount numeric, p_memo text,
  p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  source_account public.cash_bank_accounts;
  destination_account public.cash_bank_accounts;
  transfer_id uuid;
  draft public.journal_drafts;
  journal_lines jsonb;
begin
  select * into source_account from public.cash_bank_accounts
  where organization_id = org_id and id = p_source_account_id and is_active;
  if not found then raise exception 'Rekening sumber tidak valid atau nonaktif.'; end if;
  select * into destination_account from public.cash_bank_accounts
  where organization_id = org_id and id = p_destination_account_id and is_active;
  if not found or p_source_account_id = p_destination_account_id then
    raise exception 'Rekening tujuan tidak valid atau harus berbeda dari rekening sumber.';
  end if;
  if source_account.currency_code <> destination_account.currency_code then
    raise exception 'Transfer lintas mata uang belum didukung.';
  end if;
  if coalesce(length(trim(p_transfer_no)),0) = 0 or p_transfer_date is null
     or p_amount is null or p_amount <= 0 or coalesce(length(trim(p_memo)),0) = 0 then
    raise exception 'Nomor, tanggal, nilai positif, dan keterangan transfer wajib diisi.';
  end if;
  insert into public.cash_bank_transfers (
    organization_id, transfer_no, transfer_date, source_account_id,
    destination_account_id, amount, memo, created_by
  ) values (
    org_id, trim(p_transfer_no), p_transfer_date, p_source_account_id,
    p_destination_account_id, p_amount, trim(p_memo), auth.uid()
  ) returning id into transfer_id;
  journal_lines := jsonb_build_array(
    jsonb_build_object('account_id', destination_account.account_id, 'description', trim(p_memo),
      'debit', p_amount, 'credit', 0, 'dimensions', '[]'::jsonb),
    jsonb_build_object('account_id', source_account.account_id, 'description', trim(p_memo),
      'debit', 0, 'credit', p_amount, 'dimensions', '[]'::jsonb)
  );
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_transfer_date, 'Transfer kas/bank ' || trim(p_transfer_no),
    journal_lines, p_checker_id, p_approver_id, 'cash_transfer', transfer_id
  );
  update public.cash_bank_transfers set journal_draft_id = draft.id
  where organization_id = org_id and id = transfer_id;
  return transfer_id;
end;
$$;
revoke all on function public.submit_cash_bank_transfer(text,date,uuid,uuid,numeric,text,uuid,uuid) from public, anon;
grant execute on function public.submit_cash_bank_transfer(text,date,uuid,uuid,numeric,text,uuid,uuid) to authenticated;

create function public.submit_inventory_movement(
  p_item_id uuid, p_location_id uuid, p_movement_type text,
  p_quantity numeric, p_unit_cost numeric, p_effective_date date,
  p_reference text, p_offset_account_id uuid,
  p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  item public.inventory_items;
  movement_id uuid;
  movement public.inventory_movements;
  balance public.inventory_balances;
  layer record;
  remaining numeric(20,4);
  take_quantity numeric(20,4);
  issue_cost numeric(20,2);
  draft public.journal_drafts;
  journal_lines jsonb;
begin
  if p_movement_type is null or p_movement_type not in ('receipt','issue') then
    raise exception 'Jenis pergerakan yang tersedia: receipt atau issue.';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_effective_date is null then
    raise exception 'Kuantitas dan tanggal pergerakan wajib valid.';
  end if;
  select * into item from public.inventory_items
  where organization_id = org_id and id = p_item_id and is_active;
  if not found then raise exception 'Barang tidak ditemukan atau nonaktif.'; end if;
  if not exists (
    select 1 from public.inventory_locations
    where organization_id = org_id and id = p_location_id and is_active
  ) then raise exception 'Lokasi tidak ditemukan atau nonaktif.'; end if;

  insert into public.inventory_movements (
    organization_id, item_id, location_id, movement_type, quantity,
    unit_cost, effective_date, reference, status, created_by
  ) values (
    org_id, p_item_id, p_location_id, p_movement_type, p_quantity,
    case when p_movement_type = 'receipt' then coalesce(p_unit_cost,0) else 0 end,
    p_effective_date, nullif(trim(p_reference),''), 'pending_approval', auth.uid()
  ) returning * into movement;
  movement_id := movement.id;

  if p_movement_type = 'receipt' then
    if p_unit_cost is null or p_unit_cost <= 0 then raise exception 'Biaya per unit penerimaan harus lebih besar dari nol.'; end if;
    if not exists (
      select 1 from public.accounts account
      where account.organization_id = org_id and account.id = p_offset_account_id
        and account.is_active and account.is_posting and account.category in ('liability','equity')
    ) then raise exception 'Pilih akun offset penerimaan yang aktif (GRNI/hutang atau modal).'; end if;
    issue_cost := round(p_quantity * p_unit_cost, 2);
    journal_lines := jsonb_build_array(
      jsonb_build_object('account_id', item.inventory_account_id, 'description', 'Penerimaan ' || item.sku,
        'debit', issue_cost, 'credit', 0, 'dimensions', '[]'::jsonb),
      jsonb_build_object('account_id', p_offset_account_id, 'description', 'GRNI ' || item.sku,
        'debit', 0, 'credit', issue_cost, 'dimensions', '[]'::jsonb)
    );
  else
    select * into balance from public.inventory_balances
    where organization_id = org_id and item_id = p_item_id and location_id = p_location_id
    for update;
    if not found or balance.quantity <= 0 then raise exception 'Tidak ada stok tersedia di lokasi ini.'; end if;
    if item.costing_method = 'fifo' then
      remaining := p_quantity;
      issue_cost := 0;
      for layer in
        select cost_layer.*
        from public.inventory_cost_layers cost_layer
        where cost_layer.organization_id = org_id
          and cost_layer.item_id = p_item_id
          and cost_layer.location_id = p_location_id
          and cost_layer.remaining_quantity > 0
        order by cost_layer.created_at, cost_layer.id
        for update
      loop
        exit when remaining <= 0;
        take_quantity := least(remaining, layer.remaining_quantity);
        update public.inventory_cost_layers
        set remaining_quantity = remaining_quantity - take_quantity
        where id = layer.id;
        insert into public.inventory_movement_allocations (
          organization_id, movement_id, cost_layer_id, quantity, unit_cost
        ) values (org_id, movement_id, layer.id, take_quantity, layer.unit_cost);
        issue_cost := issue_cost + round(take_quantity * layer.unit_cost, 2);
        remaining := remaining - take_quantity;
      end loop;
      if remaining > 0 then raise exception 'Stok layer FIFO yang tersedia tidak cukup.'; end if;
    else
      if balance.quantity - coalesce((
        select sum(pending.quantity) from public.inventory_movements pending
        where pending.organization_id = org_id and pending.item_id = p_item_id
          and pending.location_id = p_location_id and pending.movement_type = 'issue'
          and pending.status = 'pending_approval'
      ),0) < p_quantity then raise exception 'Stok tersedia tidak cukup setelah reservasi draft lain.'; end if;
      issue_cost := round(p_quantity * balance.inventory_value / balance.quantity, 2);
      insert into public.inventory_movement_allocations (
        organization_id, movement_id, cost_layer_id, quantity, unit_cost
      ) values (org_id, movement_id, null, p_quantity, issue_cost / p_quantity);
    end if;
    update public.inventory_movements set unit_cost = issue_cost / p_quantity
    where organization_id = org_id and id = movement_id;
    journal_lines := jsonb_build_array(
      jsonb_build_object('account_id', item.cogs_account_id, 'description', 'Pemakaian persediaan ' || item.sku,
        'debit', issue_cost, 'credit', 0, 'dimensions', '[]'::jsonb),
      jsonb_build_object('account_id', item.inventory_account_id, 'description', 'Pengeluaran persediaan ' || item.sku,
        'debit', 0, 'credit', issue_cost, 'dimensions', '[]'::jsonb)
    );
  end if;
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_effective_date, coalesce(nullif(trim(p_reference),''), 'Pergerakan ' || item.sku),
    journal_lines, p_checker_id, p_approver_id, 'inventory', movement_id
  );
  update public.inventory_movements set journal_draft_id = draft.id
  where organization_id = org_id and id = movement_id;
  return movement_id;
end;
$$;
revoke all on function public.submit_inventory_movement(uuid,uuid,text,numeric,numeric,date,text,uuid,uuid,uuid) from public, anon;
grant execute on function public.submit_inventory_movement(uuid,uuid,text,numeric,numeric,date,text,uuid,uuid,uuid) to authenticated;

create function public.submit_fixed_asset_acquisition(
  p_asset_code text, p_name text, p_acquired_on date, p_cost numeric,
  p_residual_value numeric, p_useful_life_months integer, p_depreciation_method text,
  p_asset_account_id uuid, p_accumulated_account_id uuid,
  p_expense_account_id uuid, p_cash_bank_account_id uuid,
  p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  cash_account public.cash_bank_accounts;
  asset_id uuid;
  draft public.journal_drafts;
  journal_lines jsonb;
begin
  if p_cost is null or p_cost <= 0 or p_residual_value is null or p_residual_value < 0 or p_residual_value > p_cost
     or p_useful_life_months is null or p_useful_life_months < 1
     or p_depreciation_method is null or p_depreciation_method not in ('straight_line','declining_balance')
     or p_acquired_on is null or coalesce(length(trim(p_asset_code)),0) = 0
     or coalesce(length(trim(p_name)),0) = 0 then
    raise exception 'Data aset, biaya, nilai residu, umur manfaat, dan metode penyusutan tidak valid.';
  end if;
  if not exists (select 1 from public.accounts where organization_id = org_id and id = p_asset_account_id and is_active and is_posting and category = 'asset')
     or not exists (select 1 from public.accounts where organization_id = org_id and id = p_accumulated_account_id and is_active and is_posting and category = 'asset')
     or not exists (select 1 from public.accounts where organization_id = org_id and id = p_expense_account_id and is_active and is_posting and category in ('expense','cogs')) then
    raise exception 'Pemetaan akun aset, akumulasi, atau beban penyusutan tidak valid.';
  end if;
  select * into cash_account from public.cash_bank_accounts
  where organization_id = org_id and id = p_cash_bank_account_id and is_active;
  if not found then raise exception 'Rekening kas/bank pembelian tidak valid.'; end if;
  insert into public.fixed_assets (
    organization_id, asset_code, name, acquired_on, cost, residual_value,
    useful_life_months, depreciation_method, asset_account_id,
    accumulated_depreciation_account_id, depreciation_expense_account_id,
    status, created_by
  ) values (
    org_id, upper(trim(p_asset_code)), trim(p_name), p_acquired_on, p_cost,
    p_residual_value, p_useful_life_months, p_depreciation_method,
    p_asset_account_id, p_accumulated_account_id, p_expense_account_id,
    'pending_acquisition', auth.uid()
  ) returning id into asset_id;
  journal_lines := jsonb_build_array(
    jsonb_build_object('account_id', p_asset_account_id, 'description', 'Perolehan aset ' || trim(p_asset_code),
      'debit', p_cost, 'credit', 0, 'dimensions', '[]'::jsonb),
    jsonb_build_object('account_id', cash_account.account_id, 'description', 'Pembayaran aset ' || trim(p_asset_code),
      'debit', 0, 'credit', p_cost, 'dimensions', '[]'::jsonb)
  );
  draft := public._create_journal_draft(
    org_id, auth.uid(), p_acquired_on, 'Perolehan aset ' || trim(p_asset_code),
    journal_lines, p_checker_id, p_approver_id, 'asset_acquisition', asset_id
  );
  return asset_id;
end;
$$;
revoke all on function public.submit_fixed_asset_acquisition(text,text,date,numeric,numeric,integer,text,uuid,uuid,uuid,uuid,uuid,uuid) from public, anon;
grant execute on function public.submit_fixed_asset_acquisition(text,text,date,numeric,numeric,integer,text,uuid,uuid,uuid,uuid,uuid,uuid) to authenticated;

create function public.submit_asset_depreciation(
  p_period_year integer, p_period_month integer,
  p_checker_id uuid, p_approver_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := public._operations_org_id();
  run_id uuid;
  asset public.fixed_assets;
  depreciation numeric(20,2);
  line_total numeric(20,2) := 0;
  draft public.journal_drafts;
  journal_lines jsonb := '[]'::jsonb;
  lines_json jsonb := '[]'::jsonb;
begin
  if p_period_year is null or p_period_year not between 1900 and 9999
     or p_period_month is null or p_period_month not between 1 and 12 then
    raise exception 'Periode penyusutan tidak valid.';
  end if;
  insert into public.asset_depreciation_runs (
    organization_id, period_year, period_month, status, created_by
  ) values (org_id, p_period_year, p_period_month, 'pending_approval', auth.uid())
  returning id into run_id;

  for asset in
    select fixed_asset.* from public.fixed_assets fixed_asset
    where fixed_asset.organization_id = org_id and fixed_asset.status = 'active'
      and fixed_asset.acquired_on < (make_date(p_period_year, p_period_month, 1) + interval '1 month')::date
      and fixed_asset.accumulated_depreciation < fixed_asset.cost - fixed_asset.residual_value
    order by fixed_asset.asset_code
    for update
  loop
    if asset.depreciation_method = 'straight_line' then
      depreciation := round((asset.cost - asset.residual_value) / asset.useful_life_months, 2);
    else
      depreciation := round((asset.cost - asset.accumulated_depreciation) * 2 / asset.useful_life_months, 2);
    end if;
    depreciation := least(depreciation, asset.cost - asset.residual_value - asset.accumulated_depreciation);
    if depreciation <= 0 then continue; end if;
    insert into public.asset_depreciation_lines (
      organization_id, run_id, asset_id, depreciation_amount
    ) values (org_id, run_id, asset.id, depreciation);
    line_total := line_total + depreciation;
    lines_json := lines_json || jsonb_build_array(jsonb_build_object(
      'account_id', asset.depreciation_expense_account_id, 'description', 'Penyusutan ' || asset.asset_code,
      'debit', depreciation, 'credit', 0, 'dimensions', '[]'::jsonb
    ));
    lines_json := lines_json || jsonb_build_array(jsonb_build_object(
      'account_id', asset.accumulated_depreciation_account_id, 'description', 'Akumulasi penyusutan ' || asset.asset_code,
      'debit', 0, 'credit', depreciation, 'dimensions', '[]'::jsonb
    ));
  end loop;
  if line_total <= 0 then raise exception 'Tidak ada aset aktif yang perlu disusutkan untuk periode ini.'; end if;
  draft := public._create_journal_draft(
    org_id, auth.uid(), make_date(p_period_year, p_period_month, 1) + interval '1 month' - interval '1 day',
    'Penyusutan aset ' || p_period_year || '-' || lpad(p_period_month::text,2,'0'),
    lines_json, p_checker_id, p_approver_id, 'depreciation', run_id
  );
  return run_id;
end;
$$;
revoke all on function public.submit_asset_depreciation(integer,integer,uuid,uuid) from public, anon;
grant execute on function public.submit_asset_depreciation(integer,integer,uuid,uuid) to authenticated;

create function public.sync_operational_approval_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := new.organization_id;
  posted_id uuid := new.posted_journal_entry_id;
  movement public.inventory_movements;
  amount numeric(20,2);
begin
  if old.status = new.status then return new; end if;

  if new.status = 'posted' then
    case new.source_type
      when 'ap_bill' then
        update public.ap_bills set status = 'approved', posted_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
      when 'ar_invoice' then
        update public.ar_invoices set status = 'approved', posted_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
      when 'ap_payment' then
        update public.ap_payments set status = 'paid', posted_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
        update public.ap_bills bill set status = case
          when paid.amount >= bill.total then 'paid' else 'partially_paid' end
        from (
          select allocation.bill_id, sum(allocation.amount) amount
          from public.ap_payment_allocations allocation
          join public.ap_payments payment on payment.organization_id = allocation.organization_id and payment.id = allocation.payment_id
          where allocation.organization_id = org_id and payment.status = 'paid'
          group by allocation.bill_id
        ) paid
        where bill.organization_id = org_id and bill.id = paid.bill_id;
      when 'ar_receipt' then
        update public.ar_receipts set status = 'received', posted_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
        update public.ar_invoices invoice set status = case
          when received.amount >= invoice.total then 'paid' else 'partially_paid' end
        from (
          select allocation.invoice_id, sum(allocation.amount) amount
          from public.ar_receipt_allocations allocation
          join public.ar_receipts receipt on receipt.organization_id = allocation.organization_id and receipt.id = allocation.receipt_id
          where allocation.organization_id = org_id and receipt.status = 'received'
          group by allocation.invoice_id
        ) received
        where invoice.organization_id = org_id and invoice.id = received.invoice_id;
      when 'cash_transfer' then
        update public.cash_bank_transfers set status = 'posted', posted_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
      when 'asset_acquisition' then
        update public.fixed_assets set status = 'active', acquisition_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
      when 'inventory' then
        select * into movement from public.inventory_movements
        where organization_id = org_id and id = new.source_id for update;
        if found and movement.status = 'pending_approval' then
          if movement.movement_type = 'receipt' then
            insert into public.inventory_cost_layers (
              organization_id, item_id, location_id, source_movement_id,
              initial_quantity, remaining_quantity, unit_cost
            ) values (
              org_id, movement.item_id, movement.location_id, movement.id,
              movement.quantity, movement.quantity, movement.unit_cost
            );
            insert into public.inventory_balances (
              organization_id, item_id, location_id, quantity, inventory_value
            ) values (
              org_id, movement.item_id, movement.location_id,
              movement.quantity, round(movement.quantity * movement.unit_cost, 2)
            )
            on conflict (organization_id, item_id, location_id) do update
            set quantity = public.inventory_balances.quantity + excluded.quantity,
                inventory_value = public.inventory_balances.inventory_value + excluded.inventory_value,
                updated_at = now();
          else
            select coalesce(sum(allocation.quantity * allocation.unit_cost),0)
              into amount from public.inventory_movement_allocations allocation
            where allocation.organization_id = org_id and allocation.movement_id = movement.id;
            update public.inventory_balances
            set quantity = quantity - movement.quantity,
                inventory_value = greatest(inventory_value - amount,0),
                updated_at = now()
            where organization_id = org_id and item_id = movement.item_id
              and location_id = movement.location_id;
          end if;
          update public.inventory_movements
          set status = 'posted', posted_journal_entry_id = posted_id
          where organization_id = org_id and id = movement.id;
        end if;
      when 'depreciation' then
        update public.asset_depreciation_runs
        set status = 'posted', posted_journal_entry_id = posted_id
        where organization_id = org_id and id = new.source_id;
        update public.fixed_assets asset
        set accumulated_depreciation = least(
              asset.cost - asset.residual_value,
              asset.accumulated_depreciation + line.depreciation_amount
            ),
            status = case
              when asset.accumulated_depreciation + line.depreciation_amount >= asset.cost - asset.residual_value
                then 'fully_depreciated' else asset.status end
        from public.asset_depreciation_lines line
        where line.organization_id = org_id and line.run_id = new.source_id
          and asset.organization_id = line.organization_id and asset.id = line.asset_id;
      else null;
    end case;
  elsif new.status = 'rejected' then
    if new.source_type = 'ap_bill' then
      update public.ap_bills set status = 'void' where organization_id = org_id and id = new.source_id;
    elsif new.source_type = 'ar_invoice' then
      update public.ar_invoices set status = 'void' where organization_id = org_id and id = new.source_id;
    elsif new.source_type = 'ap_payment' then
      update public.ap_payments set status = 'void' where organization_id = org_id and id = new.source_id;
    elsif new.source_type = 'ar_receipt' then
      update public.ar_receipts set status = 'void' where organization_id = org_id and id = new.source_id;
    elsif new.source_type = 'cash_transfer' then
      update public.cash_bank_transfers set status = 'rejected' where organization_id = org_id and id = new.source_id;
    elsif new.source_type = 'asset_acquisition' then
      update public.fixed_assets set status = 'cancelled' where organization_id = org_id and id = new.source_id and status = 'pending_acquisition';
    elsif new.source_type = 'depreciation' then
      update public.asset_depreciation_runs set status = 'cancelled' where organization_id = org_id and id = new.source_id;
    elsif new.source_type = 'inventory' then
      select * into movement from public.inventory_movements
      where organization_id = org_id and id = new.source_id for update;
      if found and movement.movement_type = 'issue' then
        update public.inventory_cost_layers layer
        set remaining_quantity = layer.remaining_quantity + allocation.quantity
        from public.inventory_movement_allocations allocation
        where allocation.organization_id = org_id
          and allocation.movement_id = movement.id
          and allocation.cost_layer_id = layer.id;
      end if;
      update public.inventory_movements set status = 'rejected'
      where organization_id = org_id and id = new.source_id;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sync_operational_approval_status() from public, anon, authenticated;
create trigger sync_operational_approval_status
  after update of status on public.journal_drafts
  for each row execute function public.sync_operational_approval_status();
