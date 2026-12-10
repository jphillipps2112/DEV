# Job Shop ERP — Project Guide

A cloud ERP for small and mid-size manufacturing job shops (make-to-order, high-mix/low-volume),
sold as a monthly subscription. Target: 1,000+ customer companies. Competitors: JobBOSS, ProShop, Fulcrum.

The product owner is not a software developer. Claude writes the code; the owner makes product
and business decisions.

## Standing rules (follow these every session)

1. **Plain English.** Explain what you did and why without jargon. When a technical term is
   unavoidable, define it in one line.
2. **Ask before big decisions.** Anything that is hard to undo or costs money (new paid service,
   database structure change on live data, deleting data, pricing) needs the owner's OK first.
   Small technical choices: pick the conventional option and say what you picked.
3. **Small steps.** Work in small, testable pieces. Each piece ends with working code, tests
   passing, and a short summary for the owner.
4. **Always save to GitHub.** The cloud session is temporary. Commit and push every finished
   piece. Work happens on a feature branch; merging into `main` needs the owner's OK.
5. **Customer data isolation is non-negotiable.** Every table that holds customer data has a
   company (tenant) id, and every query is limited to the signed-in user's company. Tests must
   prove one company can never see another's data.
6. **Money and quantities are exact.** Use decimal types, never floating point, for prices,
   costs, hours and quantities. Pricing math always has tests.
7. **No secrets in the repo.** API keys and passwords go in environment settings, never in code.
8. **Original product only.** Do not copy competitors' names, screens, text, or documentation.
   Learn from how job shops work, not from cloning another product.
9. **Keep this file current.** When a decision is made or a phase finishes, update the plan and
   the decision log below in the same commit.
10. **Report honestly.** If something failed, was skipped, or is untested, say so.

## Tech stack (boring, popular, well-documented — easy to hire for later)

- **Language:** TypeScript everywhere.
- **App:** Next.js (web app + server in one project).
- **Database:** PostgreSQL, accessed through Prisma (schema + migrations).
- **Multi-tenancy:** one shared database, `companyId` on every tenant table, enforced in a
  single data-access layer (plus Postgres row-level security before launch).
- **Auth:** a standard open-source auth library with email/password; roles per company.
- **Styling:** Tailwind CSS. Must work on a shop-floor tablet.
- **Tests:** Vitest (logic) and Playwright (clicking through the app).
- **Hosting:** decided in Phase 0 with the owner (managed hosting with low monthly cost).
- **Later:** Stripe for subscriptions; QuickBooks Online API for accounting sync.

## Plan

### Version 1 — "Quote → Job → Ship" (the core loop)

Goal: a shop can quote a part, win the order, run it through the shop, and ship it — in one system.

In scope:
- **Companies & users:** sign up a company, invite users, roles: Admin, Office, Shop Floor.
- **Customers:** name, contacts, billing/shipping addresses, payment terms.
- **Work centers:** machines/departments with an hourly rate (e.g., "Haas VF-2, $95/hr").
- **Parts:** part number, revision, description, customer.
- **Quotes:** line items with quantity breaks; cost built from material, operations
  (setup hours + run time per piece × work center rate), and outside services (plating, heat
  treat); markup; printable PDF quote; status Draft/Sent/Won/Lost.
- **Jobs:** convert a won quote into a job; routing = ordered list of operations; due date.
- **Shop floor:** tablet-friendly list of operations; mark started/complete; quantity done.
- **Shipping:** packing slip PDF; mark job shipped (full or partial).
- **Dashboard:** open quotes, jobs in progress, late jobs.

Out of scope for v1 (planned later): scheduling/capacity, inventory, purchasing, invoicing,
QuickBooks sync, time & attendance, quality/inspection, subscription billing.

Data model note: keep customers, invoices-to-be and items shaped so they can map to QuickBooks
Online customers, invoices and items later.

### Phases

- **Phase 0 — Foundation:** project setup, database, login, companies/users/roles, tenant
  isolation tests, hosting chosen with owner, automatic tests on every push.
- **Phase 1 — Version 1:** build the core loop above, one module at a time:
  customers & work centers → parts → quotes → jobs → shop floor → shipping → dashboard.
- **Phase 2 — Find a pilot shop:** owner recruits 1–3 friendly shops; demo data; fix what
  they hit. (No pilot is lined up yet — this is a priority for the owner during Phase 1.)
- **Phase 3 — Sell it:** Stripe subscriptions, self-serve signup, onboarding, backups,
  security review, terms of service/privacy policy.
- **Phase 4+ — Modules by customer demand:** invoicing + QuickBooks Online sync, scheduling,
  inventory & purchasing, time tracking, quality.

## Current status

- Phase 0 not started. Repository contains only this file.
- Housekeeping: a test branch `claude-push-test` exists and is currently GitHub's default branch.
  Owner to switch the default to `main` (Settings → General → Default branch), then delete
  `claude-push-test`.

## Decision log

| Date | Decision |
|------|----------|
| 2026-12-10 | First version = Quote → Job → Ship core loop. |
| 2026-12-10 | Owner has industry experience, no pilot shop yet; recruiting one is a Phase 2 goal. |
| 2026-12-10 | Team = owner + Claude; choose mainstream tools so developers can be hired later. |
| 2026-12-10 | Accounting integration target = QuickBooks Online (not in v1). |
| 2026-12-10 | Stack: TypeScript, Next.js, PostgreSQL + Prisma, Tailwind, Vitest/Playwright. |
