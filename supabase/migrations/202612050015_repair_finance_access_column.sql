do $$
declare
  legacy_trigger record;
begin
  for legacy_trigger in
    select trigger_row.tgname
    from pg_trigger trigger_row
    join pg_proc trigger_function on trigger_function.oid = trigger_row.tgfoid
    where trigger_row.tgrelid = 'public.organization_user_access'::regclass
      and not trigger_row.tgisinternal
      and trigger_function.proname = 'sync_org_user_access_checker'
  loop
    execute format(
      'drop trigger %I on public.organization_user_access',
      legacy_trigger.tgname
    );
  end loop;
end;
$$;

alter table public.organization_user_access
  add column if not exists can_finance boolean not null default false;

update public.organization_user_access access
set can_finance = (
  access.status = 'active'
  and access.access_role in ('admin', 'finance')
)
where access.can_finance is distinct from (
  access.status = 'active'
  and access.access_role in ('admin', 'finance')
);

notify pgrst, 'reload schema';
