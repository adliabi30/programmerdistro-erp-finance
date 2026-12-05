alter table public.journal_drafts
  add column source_type text not null default 'manual'
    check (source_type in ('manual','recurring','accrual','accrual_reversal')),
  add column source_id uuid;

alter table public.journal_draft_lines
  add column dimensions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(dimensions) = 'array');

alter table public.recurring_journals
  add column checker_id uuid references auth.users(id),
  add column approver_id uuid references auth.users(id);

alter table public.recurring_journal_lines
  add column dimensions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(dimensions) = 'array');

create table public.recurring_journal_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  recurring_journal_id uuid not null,
  run_date date not null,
  draft_id uuid not null,
  created_at timestamptz not null default now(),
  unique (organization_id, recurring_journal_id, run_date),
  foreign key (organization_id, recurring_journal_id)
    references public.recurring_journals(organization_id, id),
  foreign key (organization_id, draft_id)
    references public.journal_drafts(organization_id, id)
);

create table public.accrual_lines (
  organization_id uuid not null,
  accrual_id uuid not null,
  line_no integer not null check (line_no > 0),
  account_id uuid not null,
  description text not null default '',
  debit numeric(20,2) not null default 0 check (debit >= 0),
  credit numeric(20,2) not null default 0 check (credit >= 0),
  dimensions jsonb not null default '[]'::jsonb check (jsonb_typeof(dimensions) = 'array'),
  primary key (organization_id, accrual_id, line_no),
  foreign key (organization_id, accrual_id)
    references public.accruals(organization_id, id) on delete cascade,
  foreign key (organization_id, account_id)
    references public.accounts(organization_id, id),
  check ((debit = 0 and credit > 0) or (credit = 0 and debit > 0))
);

alter table public.accruals
  add column source_journal_draft_id uuid,
  add constraint accruals_source_draft_fk
    foreign key (organization_id, source_journal_draft_id)
    references public.journal_drafts(organization_id, id);

revoke all on function public.create_journal(date, text, jsonb) from public, anon, authenticated;

alter table public.recurring_journal_runs enable row level security;
create policy members_can_read on public.recurring_journal_runs
  for select using (public.is_org_member(organization_id));
revoke all on public.recurring_journal_runs from public, anon, authenticated;
grant select on public.recurring_journal_runs to authenticated;

alter table public.accrual_lines enable row level security;
create policy members_can_read on public.accrual_lines
  for select using (public.is_org_member(organization_id));
revoke all on public.accrual_lines from public, anon, authenticated;
grant select on public.accrual_lines to authenticated;

create or replace function public._validate_finance_lines(
  p_organization_id uuid,
  p_entry_date date,
  p_lines jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  supplied_dimension jsonb;
  total_debit numeric(20,2);
  total_credit numeric(20,2);
begin
  if p_entry_date is null or coalesce(jsonb_typeof(p_lines), '') <> 'array'
     or jsonb_array_length(p_lines) < 2 then
    raise exception 'Tanggal dan minimal dua baris jurnal wajib diisi.';
  end if;

  select coalesce(sum(coalesce((line ->> 'debit')::numeric, 0)), 0),
         coalesce(sum(coalesce((line ->> 'credit')::numeric, 0)), 0)
    into total_debit, total_credit
  from jsonb_array_elements(p_lines) line;
  if total_debit <= 0 or total_debit <> total_credit then
    raise exception 'Jurnal tidak seimbang. Total debit harus sama dengan kredit.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_lines) line
    where ((coalesce((line ->> 'debit')::numeric, 0) = 0)
       = (coalesce((line ->> 'credit')::numeric, 0) = 0))
       or coalesce((line ->> 'debit')::numeric, 0) < 0
       or coalesce((line ->> 'credit')::numeric, 0) < 0
  ) then
    raise exception 'Setiap baris harus berisi debit atau kredit positif, bukan keduanya.';
  end if;

  if exists (
    select 1
    from public.accounting_periods period
    where period.organization_id = p_organization_id
      and period.period_year = extract(year from p_entry_date)::integer
      and period.period_month = extract(month from p_entry_date)::integer
      and period.status <> 'open'
  ) then
    raise exception 'Periode pembukuan tidak terbuka untuk transaksi ini.';
  end if;

  for item in select * from jsonb_array_elements(p_lines) loop
    if not exists (
      select 1 from public.accounts account
      where account.organization_id = p_organization_id
        and account.id = (item ->> 'account_id')::uuid
        and account.is_active
        and account.is_posting
    ) then
      raise exception 'Akun tidak valid, nonaktif, atau bukan akun posting.';
    end if;

    if coalesce(jsonb_typeof(item -> 'dimensions'), 'array') <> 'array' then
      raise exception 'Dimensi per baris harus berupa daftar.';
    end if;

    if exists (
      select 1
      from public.account_dimension_rules rule
      where rule.organization_id = p_organization_id
        and rule.account_id = (item ->> 'account_id')::uuid
        and rule.is_required
        and not exists (
          select 1
          from jsonb_array_elements(coalesce(item -> 'dimensions', '[]'::jsonb)) dimension
          join public.dimension_values value
            on value.organization_id = p_organization_id
            and value.dimension_id = rule.dimension_id
            and value.id = (dimension ->> 'value_id')::uuid
            and value.is_active
          where (dimension ->> 'dimension_id')::uuid = rule.dimension_id
        )
    ) then
      raise exception 'Dimensi wajib belum dipilih pada salah satu baris jurnal.';
    end if;

    for supplied_dimension in
      select * from jsonb_array_elements(coalesce(item -> 'dimensions', '[]'::jsonb))
    loop
      if not exists (
        select 1
        from public.dimension_values value
        where value.organization_id = p_organization_id
          and value.dimension_id = (supplied_dimension ->> 'dimension_id')::uuid
          and value.id = (supplied_dimension ->> 'value_id')::uuid
          and value.is_active
      ) then
        raise exception 'Nilai dimensi tidak valid atau tidak aktif.';
      end if;
    end loop;
  end loop;
end;
$$;
revoke all on function public._validate_finance_lines(uuid,date,jsonb) from public, anon, authenticated;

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
  draft_number text;
  draft_year integer;
  draft_sequence integer;
  item jsonb;
  line_number integer := 0;
  result public.journal_drafts;
begin
  if p_memo is null or length(trim(p_memo)) = 0 then
    raise exception 'Deskripsi jurnal wajib diisi.';
  end if;
  if p_source_type not in ('manual','recurring','accrual','accrual_reversal') then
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

  draft_year := extract(year from p_entry_date)::integer;
  insert into public.journal_drafts (
    organization_id, draft_no, entry_date, memo, status, created_by, source_type, source_id
  )
  values (
    p_organization_id,
    format('DRAFT-%s-%s', draft_year, substr(gen_random_uuid()::text, 1, 8)),
    p_entry_date,
    trim(p_memo),
    'pending_checker',
    p_maker_id,
    p_source_type,
    p_source_id
  )
  returning id into draft_id;

  for item in select * from jsonb_array_elements(p_lines) loop
    line_number := line_number + 1;
    insert into public.journal_draft_lines (
      organization_id, draft_id, line_no, account_id, description, debit, credit, dimensions
    )
    values (
      p_organization_id,
      draft_id,
      line_number,
      (item ->> 'account_id')::uuid,
      coalesce(item ->> 'description', ''),
      coalesce((item ->> 'debit')::numeric, 0),
      coalesce((item ->> 'credit')::numeric, 0),
      coalesce(item -> 'dimensions', '[]'::jsonb)
    );
  end loop;

  insert into public.journal_approval_steps (
    organization_id, draft_id, step_no, role, assigned_to
  )
  values
    (p_organization_id, draft_id, 1, 'checker', p_checker_id),
    (p_organization_id, draft_id, 2, 'approver', p_approver_id);

  select draft.* into result
  from public.journal_drafts draft
  where draft.organization_id = p_organization_id and draft.id = draft_id;
  return result;
end;
$$;
revoke all on function public._create_journal_draft(uuid,uuid,date,text,jsonb,uuid,uuid,text,uuid) from public, anon, authenticated;

create or replace function public.get_finance_approval_members()
returns table (user_id uuid, email text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select membership.user_id, auth_user.email::text, membership.role
  from public.memberships membership
  join auth.users auth_user on auth_user.id = membership.user_id
  where membership.organization_id = (
    select own_membership.organization_id
    from public.memberships own_membership
    where own_membership.user_id = auth.uid()
    order by own_membership.created_at
    limit 1
  )
  and membership.role in ('admin','finance')
  and exists (
    select 1 from public.memberships own_membership
    where own_membership.organization_id = membership.organization_id
      and own_membership.user_id = auth.uid()
      and own_membership.role in ('admin','finance')
  )
  order by auth_user.email;
$$;
revoke all on function public.get_finance_approval_members() from public, anon;
grant execute on function public.get_finance_approval_members() to authenticated;

create or replace function public.create_finance_dimension(
  p_code text, p_name text, p_type text
)
returns public.dimensions
language plpgsql
security definer
set search_path = ''
as $$
declare org_id uuid; result public.dimensions;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat mengelola dimensi.'; end if;
  if p_code is null or length(trim(p_code)) = 0 or p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Kode dan nama dimensi wajib diisi.';
  end if;
  insert into public.dimensions (organization_id, code, name, dimension_type)
  values (org_id, upper(trim(p_code)), trim(p_name), p_type)
  returning * into result;
  return result;
end;
$$;
revoke all on function public.create_finance_dimension(text,text,text) from public, anon;
grant execute on function public.create_finance_dimension(text,text,text) to authenticated;

create or replace function public.create_finance_dimension_value(
  p_dimension_id uuid, p_code text, p_name text
)
returns public.dimension_values
language plpgsql
security definer
set search_path = ''
as $$
declare org_id uuid; result public.dimension_values;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat mengelola nilai dimensi.'; end if;
  if not exists (
    select 1 from public.dimensions dimension
    where dimension.organization_id = org_id and dimension.id = p_dimension_id and dimension.is_active
  ) then raise exception 'Dimensi tidak ditemukan atau tidak aktif.'; end if;
  if p_code is null or length(trim(p_code)) = 0 or p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Kode dan nama nilai dimensi wajib diisi.';
  end if;
  insert into public.dimension_values (organization_id, dimension_id, code, name)
  values (org_id, p_dimension_id, upper(trim(p_code)), trim(p_name))
  returning * into result;
  return result;
end;
$$;
revoke all on function public.create_finance_dimension_value(uuid,text,text) from public, anon;
grant execute on function public.create_finance_dimension_value(uuid,text,text) to authenticated;

create or replace function public.set_account_dimension_required(
  p_account_id uuid, p_dimension_id uuid, p_required boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare org_id uuid;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat mengubah aturan dimensi.'; end if;
  if not exists (select 1 from public.accounts where organization_id = org_id and id = p_account_id and is_active and is_posting)
     or not exists (select 1 from public.dimensions where organization_id = org_id and id = p_dimension_id and is_active) then
    raise exception 'Akun atau dimensi tidak valid.';
  end if;
  if p_required then
    insert into public.account_dimension_rules (organization_id, account_id, dimension_id, is_required)
    values (org_id, p_account_id, p_dimension_id, true)
    on conflict (organization_id, account_id, dimension_id) do update set is_required = true;
  else
    delete from public.account_dimension_rules
    where organization_id = org_id and account_id = p_account_id and dimension_id = p_dimension_id;
  end if;
end;
$$;
revoke all on function public.set_account_dimension_required(uuid,uuid,boolean) from public, anon;
grant execute on function public.set_account_dimension_required(uuid,uuid,boolean) to authenticated;

create or replace function public.create_journal_draft(
  p_entry_date date,
  p_memo text,
  p_lines jsonb,
  p_checker_id uuid,
  p_approver_id uuid
)
returns public.journal_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare org_id uuid;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat membuat draft jurnal.'; end if;
  return public._create_journal_draft(
    org_id, auth.uid(), p_entry_date, p_memo, p_lines, p_checker_id, p_approver_id
  );
end;
$$;
revoke all on function public.create_journal_draft(date,text,jsonb,uuid,uuid) from public, anon;
grant execute on function public.create_journal_draft(date,text,jsonb,uuid,uuid) to authenticated;

create or replace function public.review_journal_draft(
  p_draft_id uuid, p_decision text, p_comment text default ''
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
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat meninjau draft.'; end if;
  if p_decision not in ('approve','reject') then raise exception 'Keputusan tidak valid.'; end if;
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
  if (active_step.role = 'checker' and draft.status <> 'pending_checker')
     or (active_step.role = 'approver' and draft.status <> 'pending_approver') then
    raise exception 'Tahap persetujuan draft tidak sesuai.';
  end if;

  update public.journal_approval_steps
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      action_by = auth.uid(),
      action_at = now(),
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
    'account_id', line.account_id,
    'description', line.description,
    'debit', line.debit,
    'credit', line.credit,
    'dimensions', line.dimensions
  ) order by line.line_no)
  into lines_json
  from public.journal_draft_lines line
  where line.organization_id = org_id and line.draft_id = p_draft_id;

  posted_entry := public.create_journal(draft.entry_date, draft.memo, lines_json);
  update public.journal_drafts
  set status = 'posted', posted_journal_entry_id = posted_entry.id, updated_at = now()
  where organization_id = org_id and id = p_draft_id returning * into draft;

  if draft.source_type = 'accrual' then
    update public.accruals
    set status = 'posted', source_journal_entry_id = posted_entry.id
    where organization_id = org_id and id = draft.source_id;
  end if;
  return draft;
end;
$$;
revoke all on function public.review_journal_draft(uuid,text,text) from public, anon;
grant execute on function public.review_journal_draft(uuid,text,text) to authenticated;

create or replace function public.create_recurring_journal(
  p_code text, p_name text, p_memo text, p_frequency text, p_interval_count integer,
  p_starts_on date, p_ends_on date, p_checker_id uuid, p_approver_id uuid, p_lines jsonb
)
returns public.recurring_journals
language plpgsql
security definer
set search_path = ''
as $$
declare org_id uuid; schedule public.recurring_journals; item jsonb; line_no integer := 0;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat mengelola jadwal jurnal.'; end if;
  if p_frequency not in ('daily','weekly','monthly','quarterly','yearly')
     or p_interval_count is null or p_interval_count < 1 then
    raise exception 'Frekuensi atau interval jadwal tidak valid.';
  end if;
  if p_starts_on is null or (p_ends_on is not null and p_ends_on < p_starts_on) then
    raise exception 'Tanggal mulai atau akhir jadwal tidak valid.';
  end if;
  if p_code is null or length(trim(p_code)) = 0 or p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Kode dan nama jadwal wajib diisi.';
  end if;
  if p_memo is null or length(trim(p_memo)) = 0 then
    raise exception 'Deskripsi jurnal wajib diisi.';
  end if;
  if p_checker_id is null or p_approver_id is null
     or p_checker_id = auth.uid() or p_approver_id = auth.uid()
     or p_checker_id = p_approver_id then
    raise exception 'Maker, checker, dan approver harus merupakan anggota yang berbeda.';
  end if;
  if not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = p_checker_id
      and membership.role in ('admin','finance')
  ) or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = p_approver_id
      and membership.role in ('admin','finance')
  ) then raise exception 'Checker dan approver harus anggota admin/finance organisasi.'; end if;
  perform public._validate_finance_lines(org_id, p_starts_on, p_lines);

  insert into public.recurring_journals (
    organization_id, code, name, memo, frequency, interval_count,
    starts_on, next_run_on, ends_on, created_by, checker_id, approver_id
  ) values (
    org_id, upper(trim(p_code)), trim(p_name), trim(p_memo), p_frequency,
    p_interval_count, p_starts_on, p_starts_on, p_ends_on, auth.uid(), p_checker_id, p_approver_id
  ) returning * into schedule;

  for item in select * from jsonb_array_elements(p_lines) loop
    line_no := line_no + 1;
    insert into public.recurring_journal_lines (
      organization_id, recurring_journal_id, line_no, account_id, description, debit, credit, dimensions
    ) values (
      org_id, schedule.id, line_no, (item ->> 'account_id')::uuid,
      coalesce(item ->> 'description', ''), coalesce((item ->> 'debit')::numeric, 0),
      coalesce((item ->> 'credit')::numeric, 0), coalesce(item -> 'dimensions', '[]'::jsonb)
    );
  end loop;
  return schedule;
end;
$$;
revoke all on function public.create_recurring_journal(text,text,text,text,integer,date,date,uuid,uuid,jsonb) from public, anon;
grant execute on function public.create_recurring_journal(text,text,text,text,integer,date,date,uuid,uuid,jsonb) to authenticated;

create or replace function public.process_due_recurring_journals()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid;
  schedule public.recurring_journals;
  item_lines jsonb;
  draft public.journal_drafts;
  next_date date;
  run_count integer := 0;
  as_of date := (timezone('Asia/Jakarta', now()))::date;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat menjalankan jadwal.'; end if;

  for schedule in
    select recurring.*
    from public.recurring_journals recurring
    where recurring.organization_id = org_id
      and recurring.status = 'active'
      and recurring.next_run_on <= as_of
      and (recurring.ends_on is null or recurring.next_run_on <= recurring.ends_on)
    order by recurring.next_run_on
    for update skip locked
  loop
    if schedule.checker_id is null or schedule.approver_id is null then
      raise exception 'Jadwal % belum memiliki checker dan approver.', schedule.code;
    end if;
    select jsonb_agg(jsonb_build_object(
      'account_id', line.account_id,
      'description', line.description,
      'debit', line.debit,
      'credit', line.credit,
      'dimensions', line.dimensions
    ) order by line.line_no)
    into item_lines
    from public.recurring_journal_lines line
    where line.organization_id = org_id and line.recurring_journal_id = schedule.id;

    draft := public._create_journal_draft(
      org_id, auth.uid(), schedule.next_run_on, schedule.memo, item_lines,
      schedule.checker_id, schedule.approver_id, 'recurring', schedule.id
    );
    insert into public.recurring_journal_runs (
      organization_id, recurring_journal_id, run_date, draft_id
    ) values (org_id, schedule.id, schedule.next_run_on, draft.id);

    next_date := case schedule.frequency
      when 'daily' then schedule.next_run_on + make_interval(days => schedule.interval_count)
      when 'weekly' then schedule.next_run_on + make_interval(days => schedule.interval_count * 7)
      when 'monthly' then schedule.next_run_on + make_interval(months => schedule.interval_count)
      when 'quarterly' then schedule.next_run_on + make_interval(months => schedule.interval_count * 3)
      when 'yearly' then schedule.next_run_on + make_interval(months => schedule.interval_count * 12)
    end;
    update public.recurring_journals
    set next_run_on = next_date,
        status = case when ends_on is not null and next_date > ends_on then 'ended' else status end,
        updated_at = now()
    where organization_id = org_id and id = schedule.id;
    run_count := run_count + 1;
  end loop;
  return run_count;
end;
$$;
revoke all on function public.process_due_recurring_journals() from public, anon;
grant execute on function public.process_due_recurring_journals() to authenticated;

create or replace function public.create_accrual(
  p_reference_no text, p_description text, p_accrual_date date, p_reversal_date date,
  p_checker_id uuid, p_approver_id uuid, p_lines jsonb
)
returns public.accruals
language plpgsql
security definer
set search_path = ''
as $$
declare org_id uuid; accrual public.accruals; item jsonb; line_no integer := 0; accrual_amount numeric(20,2); draft public.journal_drafts;
begin
  select membership.organization_id into org_id
  from public.memberships membership
  where membership.user_id = auth.uid()
  order by membership.created_at limit 1;
  if org_id is null or not exists (
    select 1 from public.memberships membership
    where membership.organization_id = org_id and membership.user_id = auth.uid()
      and membership.role in ('admin','finance')
  ) then raise exception 'Hanya anggota admin/finance yang dapat membuat akrual.'; end if;
  if p_reference_no is null or length(trim(p_reference_no)) = 0
     or p_description is null or length(trim(p_description)) = 0 then
    raise exception 'Referensi dan deskripsi akrual wajib diisi.';
  end if;
  if p_reversal_date < p_accrual_date then raise exception 'Tanggal pembalik harus sama atau sesudah tanggal akrual.'; end if;
  perform public._validate_finance_lines(org_id, p_accrual_date, p_lines);
  select coalesce(sum((item ->> 'debit')::numeric), 0) into accrual_amount
  from jsonb_array_elements(p_lines) item;

  insert into public.accruals (
    organization_id, reference_no, description, accrual_date, reversal_date, amount, status, created_by
  ) values (
    org_id, upper(trim(p_reference_no)), trim(p_description), p_accrual_date,
    p_reversal_date, accrual_amount, 'pending_approval', auth.uid()
  ) returning * into accrual;

  for item in select * from jsonb_array_elements(p_lines) loop
    line_no := line_no + 1;
    insert into public.accrual_lines (
      organization_id, accrual_id, line_no, account_id, description, debit, credit, dimensions
    ) values (
      org_id, accrual.id, line_no, (item ->> 'account_id')::uuid,
      coalesce(item ->> 'description', ''), coalesce((item ->> 'debit')::numeric, 0),
      coalesce((item ->> 'credit')::numeric, 0), coalesce(item -> 'dimensions', '[]'::jsonb)
    );
  end loop;

  draft := public._create_journal_draft(
    org_id, auth.uid(), p_accrual_date, p_description, p_lines,
    p_checker_id, p_approver_id, 'accrual', accrual.id
  );
  update public.accruals
  set source_journal_draft_id = draft.id
  where organization_id = org_id and id = accrual.id
  returning * into accrual;
  return accrual;
end;
$$;
revoke all on function public.create_accrual(text,text,date,date,uuid,uuid,jsonb) from public, anon;
grant execute on function public.create_accrual(text,text,date,date,uuid,uuid,jsonb) to authenticated;

create or replace function public.process_due_accrual_reversals()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  accrual public.accruals;
  source_entry public.journal_entries;
  new_entry_id uuid;
  entry_year integer;
  sequence_number integer;
  journal_number text;
  entry_date date := (timezone('Asia/Jakarta', now()))::date;
  journal_line record;
  line_id uuid;
  processed integer := 0;
begin
  for accrual in
    select item.*
    from public.accruals item
    where item.status = 'posted'
      and item.reversal_date <= entry_date
      and item.reversal_journal_entry_id is null
    order by item.reversal_date
    for update skip locked
  loop
    if exists (
      select 1 from public.accounting_periods period
      where period.organization_id = accrual.organization_id
        and period.period_year = extract(year from entry_date)::integer
        and period.period_month = extract(month from entry_date)::integer
        and period.status <> 'open'
    ) then
      continue;
    end if;

    select entry.* into source_entry
    from public.journal_entries entry
    where entry.organization_id = accrual.organization_id
      and entry.id = accrual.source_journal_entry_id;
    if not found then continue; end if;

    entry_year := extract(year from entry_date)::integer;
    insert into public.journal_sequences (organization_id, year, last_value)
    values (accrual.organization_id, entry_year, 1)
    on conflict (organization_id, year)
    do update set last_value = public.journal_sequences.last_value + 1
    returning last_value into sequence_number;
    journal_number := format('JE-%s-%s', entry_year, lpad(sequence_number::text, 5, '0'));

    insert into public.journal_entries (
      organization_id, journal_no, entry_date, memo, status, created_by
    ) values (
      accrual.organization_id, journal_number, entry_date,
      'Auto-reversal: ' || accrual.reference_no || ' — ' || accrual.description,
      'posted', accrual.created_by
    ) returning id into new_entry_id;

    for journal_line in
      select line.*, account.is_active, account.is_posting
      from public.journal_lines line
      join public.accounts account
        on account.organization_id = line.organization_id and account.id = line.account_id
      where line.organization_id = accrual.organization_id
        and line.journal_entry_id = source_entry.id
      order by line.created_at, line.id
    loop
      if not journal_line.is_active or not journal_line.is_posting then
        raise exception 'Akun pada akrual % tidak lagi aktif untuk pembalik.', accrual.reference_no;
      end if;
      insert into public.journal_lines (
        organization_id, journal_entry_id, account_id, description, debit, credit
      ) values (
        accrual.organization_id, new_entry_id, journal_line.account_id,
        'Pembalik: ' || journal_line.description, journal_line.credit, journal_line.debit
      ) returning id into line_id;

      insert into public.journal_line_dimensions (
        organization_id, journal_line_id, dimension_id, dimension_value_id
      )
      select source_dimension.organization_id, line_id,
             source_dimension.dimension_id, source_dimension.dimension_value_id
      from public.journal_line_dimensions source_dimension
      where source_dimension.organization_id = accrual.organization_id
        and source_dimension.journal_line_id = journal_line.id;
    end loop;

    update public.accruals
    set status = 'reversed', reversal_journal_entry_id = new_entry_id
    where organization_id = accrual.organization_id and id = accrual.id;
    processed := processed + 1;
  end loop;
  return processed;
end;
$$;
revoke all on function public.process_due_accrual_reversals() from public, anon, authenticated;

create or replace function public._run_scheduled_finance_jobs()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  schedule public.recurring_journals;
  item_lines jsonb;
  draft public.journal_drafts;
  next_date date;
  as_of date := (timezone('Asia/Jakarta', now()))::date;
begin
  for schedule in
    select recurring.*
    from public.recurring_journals recurring
    where recurring.status = 'active'
      and recurring.next_run_on <= as_of
      and (recurring.ends_on is null or recurring.next_run_on <= recurring.ends_on)
    order by recurring.organization_id, recurring.next_run_on
    for update skip locked
  loop
    if schedule.checker_id is null or schedule.approver_id is null then continue; end if;
    if exists (
      select 1 from public.recurring_journal_runs run
      where run.organization_id = schedule.organization_id
        and run.recurring_journal_id = schedule.id
        and run.run_date = schedule.next_run_on
    ) then continue; end if;
    select jsonb_agg(jsonb_build_object(
      'account_id', line.account_id, 'description', line.description,
      'debit', line.debit, 'credit', line.credit, 'dimensions', line.dimensions
    ) order by line.line_no)
    into item_lines
    from public.recurring_journal_lines line
    where line.organization_id = schedule.organization_id
      and line.recurring_journal_id = schedule.id;
    draft := public._create_journal_draft(
      schedule.organization_id, schedule.created_by, schedule.next_run_on,
      schedule.memo, item_lines, schedule.checker_id, schedule.approver_id,
      'recurring', schedule.id
    );
    insert into public.recurring_journal_runs (
      organization_id, recurring_journal_id, run_date, draft_id
    ) values (schedule.organization_id, schedule.id, schedule.next_run_on, draft.id);
    next_date := case schedule.frequency
      when 'daily' then schedule.next_run_on + make_interval(days => schedule.interval_count)
      when 'weekly' then schedule.next_run_on + make_interval(days => schedule.interval_count * 7)
      when 'monthly' then schedule.next_run_on + make_interval(months => schedule.interval_count)
      when 'quarterly' then schedule.next_run_on + make_interval(months => schedule.interval_count * 3)
      when 'yearly' then schedule.next_run_on + make_interval(months => schedule.interval_count * 12)
    end;
    update public.recurring_journals
    set next_run_on = next_date,
        status = case when ends_on is not null and next_date > ends_on then 'ended' else status end,
        updated_at = now()
    where organization_id = schedule.organization_id and id = schedule.id;
  end loop;

  perform public.process_due_accrual_reversals();
end;
$$;
revoke all on function public._run_scheduled_finance_jobs() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron with schema pg_catalog';
    if not exists (select 1 from cron.job where jobname = 'neraca-finance-workflows') then
      execute $job$
        select cron.schedule(
          'neraca-finance-workflows',
          '10 17 * * *',
          'select public._run_scheduled_finance_jobs()'
        )
      $job$;
    end if;
  else
    raise warning 'pg_cron is unavailable; recurring journals and auto-reversals will not run automatically until a scheduler is configured.';
  end if;
end;
$$;
