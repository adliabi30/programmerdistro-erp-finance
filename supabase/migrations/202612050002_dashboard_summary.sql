create or replace function public.get_dashboard_summary()
returns table (
  month_key text,
  total_debit numeric,
  total_credit numeric,
  revenue numeric,
  cogs numeric,
  operating_expense numeric,
  month_revenue numeric,
  month_expense numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with month_starts as (
    select generate_series(
      date_trunc('month', current_date) - interval '5 months',
      date_trunc('month', current_date),
      interval '1 month'
    )::date as month_start
  ),
  posted_lines as (
    select je.entry_date, jl.debit, jl.credit, a.category
    from public.journal_entries je
    join public.journal_lines jl
      on jl.organization_id = je.organization_id
      and jl.journal_entry_id = je.id
    join public.accounts a
      on a.organization_id = jl.organization_id
      and a.id = jl.account_id
    where je.status = 'posted'
  ),
  totals as (
    select
      coalesce(sum(debit), 0)::numeric as total_debit,
      coalesce(sum(credit), 0)::numeric as total_credit,
      coalesce(sum(case when category = 'revenue' then credit - debit else 0 end), 0)::numeric as revenue,
      coalesce(sum(case when category = 'cogs' then debit - credit else 0 end), 0)::numeric as cogs,
      coalesce(sum(case when category = 'expense' then debit - credit else 0 end), 0)::numeric as operating_expense
    from posted_lines
  ),
  monthly as (
    select
      date_trunc('month', entry_date)::date as month_start,
      coalesce(sum(case when category = 'revenue' then credit - debit else 0 end), 0)::numeric as month_revenue,
      coalesce(sum(case when category in ('cogs', 'expense') then debit - credit else 0 end), 0)::numeric as month_expense
    from posted_lines
    where entry_date >= (select min(month_start) from month_starts)
    group by date_trunc('month', entry_date)::date
  )
  select
    to_char(month_starts.month_start, 'YYYY-MM') as month_key,
    totals.total_debit,
    totals.total_credit,
    totals.revenue,
    totals.cogs,
    totals.operating_expense,
    coalesce(monthly.month_revenue, 0) as month_revenue,
    coalesce(monthly.month_expense, 0) as month_expense
  from month_starts
  cross join totals
  left join monthly on monthly.month_start = month_starts.month_start
  order by month_starts.month_start;
$$;

revoke all on function public.get_dashboard_summary() from public;
grant execute on function public.get_dashboard_summary() to authenticated;
