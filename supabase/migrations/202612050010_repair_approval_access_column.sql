alter table public.organization_user_access
  add column if not exists can_approve boolean not null default false;

update public.organization_user_access access
set can_approve = assignment.can_approve
from public.finance_approval_assignments assignment
where assignment.organization_id = access.organization_id
  and assignment.user_id = access.user_id
  and access.can_approve is distinct from assignment.can_approve;

notify pgrst, 'reload schema';
