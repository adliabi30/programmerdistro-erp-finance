# Neraca — ERP Finance MVP

Starter MVP for Programmerdistro's ERP Finance engagement. This first slice covers authenticated workspaces, a starter chart of accounts, balanced general journals, immutable posted entries, recent journal activity, and basic finance controls.

## Stack

- Next.js 14 / React 18
- Supabase Auth and PostgreSQL with row-level security
- Deployable to Vercel; source can be pushed to GitHub

## Run locally

1. Install Node.js 20.6 or newer.
2. Run `npm install`.
3. Create a Supabase project and run the SQL files in `supabase/migrations/` in filename order in the Supabase SQL Editor.
4. Copy `.env.example` to `.env.local` and set the project URL and anon/publishable key. Find both in Supabase Dashboard → Project Settings → API (or API Keys). Never use a `service_role` or secret key in this browser app.
5. Run `npm run dev`, then open `http://localhost:3000`.

To check direct REST connectivity without printing credentials or returning organization data, run `npm run check:supabase`. The check uses the anon key and verifies that RLS hides organization rows from unauthenticated clients.

New sign-ups create an isolated organization with a starter chart of accounts. Disable email confirmation in Supabase Auth for local testing, or follow the confirmation link sent by Supabase.

## Deploy

Push this folder to a GitHub repository, import that repository in Vercel, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the Vercel project settings, then deploy. Apply all SQL migration files in filename order to the production Supabase project before enabling sign-ups.

## Current MVP boundary

Included: sign-up/sign-in, organization isolation, starter CoA, journal drafts with mandatory-dimension validation and maker-checker-approver review, recurring journal schedules, accrual drafts with scheduled auto-reversal, sequential yearly journal numbering, read-only posted journal records, recent activity export to CSV, a six-month revenue/expense report aggregated in Supabase, and audit events for module-table changes.

The standalone root `dashboard.html` is a static UI prototype. The authenticated Next.js `/dashboard` route has interactive Supabase workflows for mandatory dimensions, recurring journals, accruals/auto-reversal, and maker-checker-approver. The five operational workflows are grouped under the **OPERASIONAL** dropdown: AP vendor bills/payments, AR invoices/receipts, cash-bank accounts/transfers, inventory items/locations/receipts/issues, and fixed-asset acquisitions/depreciation. Operational writes go through organization-scoped database RPCs and create journal drafts for separate checker and approver review; balances/statuses update only after posting.

The “Simulasikan” actions validate inputs locally and do not write data; operational submissions require explicit confirmation before being saved to Supabase. Migration `202612050007_operational_workflows.sql` adds the transaction relationships, inventory valuation records, transfer records, approval synchronization, and RPCs for these workflows. Apply migrations `202612050004_finance_workflows.sql`, `202612050005_approval_master.sql`, `202612050006_super_admin_invites.sql`, and `202612050007_operational_workflows.sql` in filename order after their prerequisites. They are not applied automatically by the app.

The **PAJAK & GOVERNANCE** dropdown contains Tax Engine, Period Lock, Audit Log, Pengaturan, and Pusat Bantuan. The tax module maintains organization-specific tax codes and summarizes approved AP/AR tax amounts by month. Period management initializes fiscal months and enforces sequential open/review/soft-lock/hard-lock/closed transitions with reasons and history. Audit Log filters database audit events; Settings persist organization finance preferences; Help reads a Supabase article catalog, stores organization-scoped support requests, and lets organization admins update request status. Apply `202612050008_tax_governance.sql` after migrations `001`–`007` to enable these workflows.

Apply migrations in filename order before using the workflows. Migrations `202612050004_finance_workflows.sql` and `202612050005_approval_master.sql` add draft review and the approval-member master. Migration `202612050009_user_access_master.sql` adds the organization user-access master, platform Super Admin role, and status-aware authorization. If the live database reports that `organization_user_access.can_approve` is missing, apply `202612050010_repair_approval_access_column.sql` after `009` to add the column and restore saved approval assignments. Migration `202612050011_admin_access_context.sql` adds a narrowly scoped security-definer RPC used by the user-management API to check the signed-in user's active organization role without directly reading the memberships table. Migration `202612050012_invite_approval_permissions.sql` lets the user-invite flow store and apply Checker/Approver rights as part of adding an invited Finance member. Migration `202612050013_organization_master.sql` grants the server role the organization-table permissions required by Super Admin APIs and adds an organization master with create, rename, and archive/restore actions. Migration `202612050014_super_admin_service_role_privileges.sql` grants the server-only `service_role` the minimum table privileges required by Super Admin membership, invitation, approval-right, and audit APIs; these privileges are not granted to browser roles. Migration `202612050015_repair_finance_access_column.sql` removes an obsolete checker-sync trigger from older databases, repairs missing `organization_user_access.can_finance`, and restores its value from role and status. Migration `202612050016_admin_organization_members.sql` adds organization-scoped member listing and access updates so Super Admins can select the same organization for viewing, adding, and editing members. Archiving preserves financial data, removes the organization from new invitations, and blocks further writes until it is restored. In “Master Pengguna & Hak Akses”, Admins can choose Finance, Checker, and Approver when adding a user; existing members can have rights changed in the user list. A draft needs a maker plus two other distinct active users as checker and approver. New registrations default to Finance, while the Super Admin account is bootstrapped by the migration. Migration `202612050004_finance_workflows.sql` revokes direct browser execution of the legacy journal-posting RPC, so manual journals must go through draft review. Recurring schedules and accrual reversals run automatically only when the Supabase project has `pg_cron` available; otherwise configure an external trusted scheduler for the private finance job. These migrations are not automatically applied by this app.

The Super Admin user-management menu requires migrations `202612050006_super_admin_invites.sql` and `202612050009_user_access_master.sql`, plus the server-only `SUPABASE_SERVICE_ROLE_KEY`. Set the key only in the server environment and Vercel project settings; never prefix it with `NEXT_PUBLIC_` or expose it to browser code. Authorization is checked against the active `platform_user_roles` database record, not an email allowlist. Super Admins can invite a new Auth user or add an existing Auth user to an organization with the `admin` or `finance` role. New invitations are linked to the requested organization by a one-time pending-invite record consumed by the signup trigger instead of creating an unrelated starter organization. If sending an invitation fails with an empty Auth error, inspect Supabase Authentication logs and database logs for SMTP/email-provider, allowed redirect URL, or `bootstrap_new_user` trigger errors.

Governance MVP boundaries: tax summaries cover approved AP/AR transactions and are not tax filings; withholding reports, bank reconciliation, direct cash receipt/disbursement outside AP/AR, inventory transfers/adjustments/returns, foreign-currency accounting, and policy-specific depreciation conventions are not included. Period re-opening from closed is restricted to organization admins. The operational migration seeds one average-cost opening FIFO layer per existing item/location balance; validate those opening quantities and costs against a physical count and approved valuation before relying on FIFO issues. Test migrations and accounting treatment in a non-production Supabase project before using these workflows for live books. Full financial statements and production accounting certification remain outside this MVP.

## Important

This is an MVP foundation, not a production-certified accounting system. Review accounting policies, migration data, authorization, backups, and UAT cases with Rian's finance team before using it for live books.
