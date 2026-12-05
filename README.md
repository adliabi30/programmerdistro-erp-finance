# Neraca — ERP Finance MVP

Starter MVP for Programmerdistro's ERP Finance engagement. This first slice covers authenticated workspaces, a starter chart of accounts, balanced general journals, immutable posted entries, recent journal activity, and basic finance controls.

## Stack

- Next.js 14 / React 18
- Supabase Auth and PostgreSQL with row-level security
- Deployable to Vercel; source can be pushed to GitHub

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Create a Supabase project and run `supabase/migrations/202612050001_init_finance.sql` in the Supabase SQL Editor.
4. Copy `.env.example` to `.env.local` and set the project URL and anon key.
5. Run `npm run dev`, then open `http://localhost:3000`.

New sign-ups create an isolated organization with a starter chart of accounts. Disable email confirmation in Supabase Auth for local testing, or follow the confirmation link sent by Supabase.

## Deploy

Push this folder to a GitHub repository, import that repository in Vercel, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the Vercel project settings, then deploy. Apply the SQL migration to the production Supabase project before enabling sign-ups.

## Current MVP boundary

Included: sign-up/sign-in, organization isolation, starter CoA, journal entry posting with balanced debit/credit validation, sequential yearly journal numbering, read-only posted journal records, recent activity export to CSV, and a visual six-month revenue/expense report with expense composition.

Not included yet: AP, AR, inventory valuation/GRNI, fixed assets, tax/Coretax, bank reconciliation, approval workflows, period closing, reversal workflow, multi-currency, full financial statements, audit event history, and role-management screens. These need separate milestones and domain review before being offered as production accounting controls.

## Important

This is an MVP foundation, not a production-certified accounting system. Review accounting policies, migration data, authorization, backups, and UAT cases with Rian's finance team before using it for live books.
