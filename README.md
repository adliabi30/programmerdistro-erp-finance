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

The standalone root `dashboard.html` is a static UI prototype. The authenticated Next.js `/dashboard` route has interactive Supabase workflows for mandatory dimensions, recurring journals, accruals/auto-reversal, and maker-checker-approver. Other module records (CoA, AP, AR, cash/bank, inventory, fixed assets, tax codes, period locks, and audit logs) remain read-only. The “Simulasikan” actions validate inputs locally and do not write data; “Simpan” and approval actions write to Supabase after an explicit confirmation.

Apply migrations in filename order before using the workflows. Migration `202612050004_finance_workflows.sql` revokes direct browser execution of the legacy journal-posting RPC, so manual journals must go through draft review. Recurring schedules and accrual reversals run automatically only when the Supabase project has `pg_cron` available; otherwise configure an external trusted scheduler for the private finance job. The workflow migration is not automatically applied by this app.

Not implemented operationally yet: AP/AR posting and settlement flows, inventory valuation/GRNI, fixed-asset depreciation posting, tax calculation/reporting, bank reconciliation workflow, period close/reopen UI, multi-currency, full financial statements, and role-management screens. These need further procedures, UI, and domain review before being offered as production accounting controls.

## Important

This is an MVP foundation, not a production-certified accounting system. Review accounting policies, migration data, authorization, backups, and UAT cases with Rian's finance team before using it for live books.
