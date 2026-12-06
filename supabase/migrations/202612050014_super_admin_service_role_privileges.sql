grant select, insert, update on public.memberships to service_role;
grant select, update on public.organization_user_access to service_role;
grant select, insert, update on public.finance_approval_assignments to service_role;
grant select, insert, delete on public.super_admin_pending_invites to service_role;
grant insert on public.audit_logs to service_role;

notify pgrst, 'reload schema';
