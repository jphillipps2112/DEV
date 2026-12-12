# WorkingMan ERP — Project Guide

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
   piece. Work happens on a feature branch. When a piece is finished and its tests pass,
   Claude puts it on the test site (merges into `staging`) without asking, so the owner can
   test and refine it there. Merging into `main` (the live site) needs the owner's OK.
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
- **Multi-tenancy — owner decision 2026-12-11: every customer company gets its own database.**
  Target at launch: one database per customer (several customer databases can share one Postgres server
  to keep hosting costs down), plus a central **control database** for logins, sessions, which companies a
  user belongs to, which database each company lives in, and billing. **Today** the app still runs on one
  shared database with `companyId` on every tenant table, enforced in `tenantDb`; moving to one database per
  customer is a dedicated "platform" piece before Phase 3 (see the plan). See "Building for one database per
  customer" below.
- **Auth:** email/password, following the Next.js authentication guide: Argon2id password
  hashes, database sessions (cookie holds a random token; DB stores only its SHA-256 hash).
  Roles per company: Admin, Office, Shop Floor.
- **Styling:** Tailwind CSS. Must work on a shop-floor tablet.
- **Tests:** Vitest (logic) and Playwright (clicking through the app).
- **Hosting:** Render, defined in `render.yaml` (web service "starter" + Postgres 16
  "basic-256mb", Ohio region). Every push to `main` deploys the live site; database migrations
  run automatically before each new version goes live (`preDeployCommand`).
- **Test site (staging):** a second web service + database in `render.yaml`
  (`job-shop-erp-staging`, ~$13/month), deployed from the `staging` branch, with a yellow
  "TEST SITE" banner (`APP_ENV=staging`) and hidden from search engines. Separate data.
  Note: GitHub's deployment records for the test site show ref `main` and an old commit even
  when it deployed `staging` correctly (owner confirmed 2026-12-10), so don't rely on them for
  the test site; ask the owner to look at the site instead.
- **Later:** Stripe for subscriptions; QuickBooks Online API for accounting sync.

## How the code is organized

- `prisma/schema.prisma` — database tables. `prisma/migrations/` — every change to them.
- `src/server/db/tenant.ts` — **`tenantDb(companyId)`**: the only way business code reads or
  writes company data. It adds `companyId` to every query, refuses queries naming another
  company, and refuses non-tenant tables. New tenant tables go in `TENANT_MODELS`
  (a test fails if you forget). Tenant writes use plain id fields (`customerId`), not nested
  relation objects.
- **Child tables link to parents with a composite key** `(companyId, parentId)` →
  `(companyId, id)` (parents declare `@@unique([companyId, id])`). The database then refuses
  any row that points at another company's record. See `Contact` → `Customer`.
- Money: exact decimal strings at the edges (`src/lib/money.ts`), `Prisma.Decimal` in maths,
  `Decimal(10,2)` columns. Services return money as strings like `"95.50"`.
- Records with history (customers, work centers, parts) are archived/deactivated, not deleted.
- `tests/unit/schema-structure.test.ts` checks the schema's own rules (company on every table and link, an index on every
  link, no loose ids). A new table or column that breaks them fails the tests.
- **Database rules** (CHECK rules named `<Table>_<column>_rule`, partial unique indexes such as `Part_one_active_revision`) live
  in the `db_rules` migration, not in `schema.prisma`. A new number column that can't be negative gets its rule in its own
  migration the same way; `tests/unit/database-rules.test.ts` shows how to test one.
- `src/server/db/client.ts` — the unrestricted platform client. Only for account-level code
  (`services/accounts.ts`, sessions, creating users in `services/members.ts`).
- `src/server/services/` — business logic, plain functions taking an auth context. Tested
  directly; no Next.js imports.
- `src/server/auth/` — passwords, sessions, roles. `current.ts` is the Next.js cookie glue.
- `src/app/` — screens. `(auth)` = sign-up/log-in; `(app)` = signed-in pages. Every page and
  server action calls `requireAuth()` itself and passes the context to a service.
- Next.js here is v16 with Cache Components: pages that read the session must sit inside
  `<Suspense>` (the `(app)` layout already wraps them). See `AGENTS.md` and the docs bundled
  in `node_modules/next/dist/docs/` before using Next.js APIs.

## Building for one database per customer (keep in mind on every change)

The owner decided every customer gets its own database. Until the platform piece is built, follow these so
the move stays a small, safe change:

1. **All company data goes through `tenantDb(companyId)`.** That one function is where "connect to this
   customer's database" will go. No business code may open its own database connection or use the
   unrestricted client (`db/client.ts`) for company data. Today the unrestricted client is used only for
   logins, sessions and memberships (`auth/sessions.ts`, `services/accounts.ts`, `services/members.ts`: these
   move to the control database) and for reading the company's own settings row (`company.ts`,
   `employees.ts`, `inventory.ts`, `time-tracking.ts`: the settings row moves into the customer's database).
   Keep that list short and update it here when it changes.
2. **Keep `companyId` on every table and keep the isolation tests.** It costs little, catches mistakes, and
   lets a customer's data be moved, merged or checked later.
3. **No business feature may read across companies.** Anything that needs all customers (usage for billing,
   support tools, platform statistics) is platform code, built for the control database, and must work by
   visiting each customer's database in turn.
4. **Database changes must be safe to roll out slowly.** With hundreds of databases, some will have a change
   before others. Make changes in two steps: add first (new column or table, code that works with and without
   it), remove the old one in a later release. Data conversions must be safe to run twice. Test them on a
   scratch database, as now.
5. **No links between companies' data**, and no shared lookup tables holding customer data. Shared reference
   lists (units, time zones) live in code, not in a table.
6. **Large files** (pictures, logos, later attachments) are in the database for now; before launch, decide
   whether they move to file storage, since every customer database carries its own.
7. **Background and scheduled work** (reminders, nightly jobs) must loop over customers, one database at a time.
8. **Every customer must be able to get all their data out** (export) and have it deleted; plan features so
   that stays one database to hand over or drop.

## Commands

- `npm run dev` — run locally at http://localhost:3000 (needs Postgres and `.env`, see `.env.example`).
- `npm test` — logic and isolation tests (uses the separate `erp_test` database).
- `npm run test:e2e` — browser tests against a production build (run `npm run build` first;
  uses `erp_e2e_test`).
- `npm run lint`, `npm run typecheck`, `npm run db:migrate`.
- GitHub Actions (`.github/workflows/ci.yml`) runs all of the above on every push.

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
- **Phase 3 — Sell it:** **platform piece first: one database per customer** (control database for
  logins/companies/billing; a new database created automatically at sign-up; a tool that applies each
  database change to every customer database, records which are done and retries failures; per-customer
  backup, restore, export and deletion; the existing shared test-site data moved into per-customer
  databases; costs checked with the owner before choosing hosting). Then Stripe subscriptions, self-serve
  signup, onboarding, security review, terms of service/privacy policy.
- **Phase 4+ — Modules by customer demand:** invoicing + QuickBooks Online sync, scheduling,
  inventory & purchasing, time tracking, quality.

## Current status

- **Phase 0 complete:**
  sign-up creates a company + Admin; log in/out; Admins add users with a starting password,
  change roles, remove users; tenant isolation layer with tests. 18 logic tests + 3 browser
  tests pass.
- **Phase 1 step 1 (customers & work centers)** merged to `main` and deployed.
- **Phase 1 step 2 (parts)** merged to `main` and deployed.
- **Phase 1 step 3 (quotes)** merged to `main`: numbered quotes (Q-1001…) per company;
  lines = customer's parts; routing steps on work centers (rate copied at the time); material
  per piece; outside services (per piece + lot charge); markup; quantity breaks with optional
  price override; cost/margin breakdown; Draft → Sent → Won/Lost (only drafts editable);
  printable customer copy via the browser's "Save as PDF" (prices only, no costs). Pricing
  formula lives in `src/server/services/quote-pricing.ts` with hand-checked tests.
- **Phase 1 step 4 (jobs)** merged to `main`: numbered jobs (J-1001…) per company; "Create
  jobs" on a won quote (one job per part; price from the matching quantity break, or worked
  out fresh); jobs without a quote for repeat orders; routing copied from the quote and
  editable; jobs list with Active/Late/status filters and search; Late badge; cancel/reopen;
  printable traveler (no prices). Shop Floor users see jobs without prices.
- **Phase 1 step 5 (shop floor tracking)** merged to `main`: tablet "Shop floor" screen with a
  queue per station (work centers + outside services); Start / Save count / Complete / Undo;
  job status follows its steps (Open → In progress → Complete); steps record start/finish
  times and who finished them; same controls on the job page.
- **Phase 1 step 6 (shipping)** merged to `main`: numbered shipments (S-1001…) = packing
  slips; several of one customer's jobs per shipment, partial quantities; ship-to copied from
  the customer; "Final" closes a job short; jobs become Shipped automatically; Void reverses;
  printable packing slip without prices. Admin + Office ship; Shop Floor views and prints.
- **Phase 1 step 7 (dashboard)** merged to `main`. **Version 1 (Quote → Job → Ship) is complete
  and live** (2026-12-10). Dashboard tiles: late jobs, due in the next 7 days, jobs in progress,
  steps ready (everyone); ready to ship, open order value, shipped this month, open quotes
  (Admin + Office). Shop Floor sees no money or quotes. 91 logic + 21 browser tests.
- **Test site** added to `render.yaml` with a `staging` branch (2026-12-10), for the owner's
  ERP testers. Next suggested work: company settings page (address/logo on quotes and packing
  slips, time zone, default markup); then pre-launch items (password reset + email
  invitations, login rate limiting, Postgres row-level security, security review).
- **Branding + Company settings** (branch `company-settings-branding`, on the test site,
  awaiting owner's OK for the live site): product renamed **WorkingMan ERP** with tagline;
  brand colors (Charcoal menu bar with Safety Yellow stripe, yellow main buttons, Off White
  background, Steel Gray secondary text; defined once in `src/app/globals.css`); wordmark in
  `src/components/brand.tsx`. Admin-only **Company settings** page: name, address, phone,
  email, website, logo (PNG/JPEG/WebP up to 512 KB, stored in the database, served only to
  the company's own users at `/api/company-logo`), time zone (decides "today" for late jobs,
  the dashboard and default ship dates), default markup for new quote lines, and the
  **WorkingMan Shop footer** check box (on by default). Quotes and packing slips print the
  letterhead; quotes, travelers and packing slips print the footer when it's on. Test site
  banner is now orange so it doesn't clash with the brand yellow. 99 logic + 24 browser tests.
- Notes: Render service names and the `.onrender.com` addresses still say "job-shop-erp"
  (renaming them would create new services); a custom domain (e.g. app.workingmanerp.com)
  can point at the live site later. The footer prints once at the end of each form, not on
  every page of a multi-page form.
- **Parts & assemblies plan (owner request, 2026-12-10)**, built in this order, each piece to
  the test site when done: (1) part types Purchased/Manufactured + units (buy unit, stock unit,
  conversion) + min order qty, standard make (lot) qty, reorder point; customer optional;
  (2) BOM + routing on manufactured parts, multi-level, loop-proof; (3) quick freeform quote
  lines, with steps/materials added on the job if won; (4) assembly jobs: one job for
  everything, or a parent job plus sub-jobs (J-1001, J-1001-01, J-1001-02); materials list on
  jobs; (5) then inventory + purchasing.
- **Parts piece 1 — part types and units** (branch `parts-types-units`, on the test site):
  parts are Manufactured or Purchased; customer is optional (manufactured "shop parts" with no
  customer can go on any customer's quotes and jobs; purchased parts never go on quotes/jobs);
  stock unit, buy unit + conversion ("in per bar"), minimum order qty and cost per buy unit
  (purchased), standard make qty (manufactured), reorder point; parts list shows type and unit
  and filters by type; New job picks Customer then Part. Unit list in `src/lib/units.ts`.
  Shop parts' part number + revision are kept unique by the app (the database's unique rule
  doesn't cover a blank customer). 108 logic + 25 browser tests.
- **Parts piece 2 — routing and bill of materials** (branch `parts-bom-routing`, on the test
  site): manufactured parts have a standard **routing** (in-house steps with setup hours and run
  minutes per piece, or outside services with usual cost per piece + lot charge; reorder with
  arrows) and a **bill of materials** (components = purchased or manufactured parts, quantity
  per in the component's stock unit, optional note). Multi-level: manufactured components have
  their own BOM. The part page shows "All levels" with quantities multiplied down the levels
  and the purchased material cost per piece (cost per buy unit ÷ stock units per buy unit ×
  quantity), and "Used in". Loops (a part inside itself, at any depth) are refused, also when
  two people try at the same moment. A new revision copies routing and BOM. A part with
  routing/BOM can't be switched to Purchased. Tables `PartOperation`, `BomLine`; logic in
  `services/bom.ts`, maths in `services/bom-math.ts` (hand-checked tests). Routing and BOM are
  not yet copied into quotes or jobs; that comes with pieces 3 and 4. 123 logic + 26 browser
  tests.
- **Parts piece 3 — quick lines, new parts from quotes/jobs** (branch `quotes-freeform-parts`,
  on the test site). Quotes and jobs can be for a part record *or* a freeform item (customer part
  number optional + description; `partId` null, `freeformNumber`/`freeformDescription`).
  Screens show both through `itemOf()` (`src/lib/items.ts`). On a quote, "Add to this quote" offers:
  **Existing part** (copies its routing at today's rates, outside services at their usual cost,
  and material cost per piece from the BOM, all levels; can be turned off), **Quick line**
  (price typed with the quantity), or **New part** (goes to the new-part form, then an "Add to
  Q-…" button on the part page). New job offers the same three; a job for a part copies the
  part's routing as its steps; "Start a job for this part" comes back pre-filled. Freeform
  lines/jobs can be edited and **saved as a part** (customer's or shop part): their steps become
  the part's routing and the line/job then points at the new part. Outside services on quotes now
  share step numbering with in-house steps so jobs keep the typed order (existing ones were set
  to come after, as before). 133 logic + 29 browser tests.
- **Parts piece 4 — assembly jobs, job materials, planned cost** (branch `assembly-jobs`, on the
  test site). When a job is for an **assembly** (a part with manufactured components), New job and
  "Create jobs" on a won quote ask: **One job for everything** (every component's steps first,
  marked "for PART-C ×2 per piece", run time and outside cost per piece multiplied by how many go
  into one assembly; every bought-in material at every level) or **Main job + sub-jobs** (main job
  J-1001 keeps the assembly's own steps and lists its direct components, "Made on J-1001-01";
  each manufactured component at any level gets a sub-job J-1001-01, J-1001-02… with its own
  routing, materials, and quantity = per-assembly × order, rounded up; sub-jobs have no price).
  Sub-jobs show on the jobs list and shop floor, drop off "Active" once complete, are never
  shipped (the main job ships), are cancelled/reopened with their main job (finished ones stay
  finished). **Job materials**: a list on every job (a part, with its unit and current cost
  filled in, or typed in), per piece and total needed; Admin/Office add/remove; printed on the
  traveler with an "Issued" column. **Planned cost** box on the job (Admin/Office): labor (setup +
  run × qty at the rate copied when the step was added), outside (per piece × qty + lot charge),
  bought-in material; per piece; warns when a rate or cost is missing; main jobs show the total
  with sub-jobs. Saving a quick job as a part also turns its part materials into the BOM. Maths in
  `services/job-cost.ts`, plan in `services/job-plan.ts` (hand-checked tests in
  `tests/unit/assembly.test.ts`). 147 logic + 30 browser tests.
- **Start at tables or at transactions** (branch `customers-quick-add`, on the test site): New
  quote and New job have a "New customer" link; the full customer form saves the customer and
  returns to the quote/job with it chosen. Customer pages have New quote and New job buttons.
  (Parts already worked both ways from piece 3.) 147 logic + 31 browser tests.
- **Piece 5b — material steps and issue method** (branch `inventory-bom-steps`, on the test site):
  every part has "Taking it out of stock for jobs": issue by hand (default) or backflush. BOM lines
  can name the parent's routing step that uses them ("First step" when not set); removing a step
  moves its materials to the first step; new revisions keep the links. Jobs copy the link onto the
  matching job step (quoted steps have no source, so those materials use the first step) and copy
  the part's issue method; materials added on a job can choose a step and override the method.
  Saving a quick job as a part carries step links into the BOM. Job page and traveler show
  "Step 20 · backflush". Nothing is taken out of stock yet (5c/5e). 153 logic + 32 browser tests.
- **Piece 5c — stock and valuation** (branch `inventory-stock`, on the test site). Company setting
  "Inventory valuation" (Admin, Company settings): Average (default), FIFO or Standard; fixed once
  any stock has moved. Stock is kept as **lots** (one per receipt: lot/heat number, cert note,
  location, date, price paid per stock unit) plus a **stock move** ledger that is never edited
  (Received / Issued / Returned / Adjusted, quantity ±, value, standard-cost variance, who).
  `Part.onHand` and `Part.averageCost` are kept in step inside the same transaction, which locks
  the part row so simultaneous changes can't clash. Taking stock out always uses the chosen lot
  or the oldest lots first (traceability for every method); the cost booked is the average, the
  lot's own price (FIFO) or the standard. Not enough stock is refused. Part page "Stock" section:
  on hand, value, cost per unit, lots, **Receive stock** by hand (in buy units or stock units;
  for opening balances and material without a PO), **Adjust** (remove from a lot or oldest first,
  or add found stock at the current cost; a reason is required), standard cost (Standard only;
  changing it with stock on hand records the revaluation), history. **Inventory** page (menu, all
  roles; Shop Floor sees quantities only): parts with stock or a reorder point, "Reorder" flag,
  total value. Maths in `services/inventory-math.ts`, logic in `services/inventory.ts`.
  165 logic + 33 browser tests.
- **Piece 5d — suppliers and purchase orders** (branch `purchasing`, on the test site).
  **Suppliers** (menu; Admin + Office): name, contact, phone, email, website, address, payment
  terms, notes; archived not deleted; supplier page lists its POs and has "New purchase order";
  New PO has a "New supplier" round trip. **Purchase orders** PO-1001… per company: Draft (lines
  editable) → Mark as ordered (can go back to draft until something arrives) → Partly received →
  Received; Close short or Cancel. Lines are a part (unit = its buy unit, price defaults to its
  cost, received into stock) or anything typed in (tooling, services; not stocked); a line can be
  for a job. **Receiving** per line: quantity (defaults to what's left), price if the invoice
  differs, lot/heat number and cert note; part lines become a stock lot at the price paid ÷ stock
  units per buy unit, and the part's cost becomes the latest price paid; over-receiving allowed.
  Printable PO for the supplier (letterhead, asks for certs and lot/heat numbers). Tables
  `Supplier`, `PurchaseOrder`, `PurchaseOrderLine`, `PoReceipt`; logic in
  `services/purchasing.ts`. Outside-service steps still name their vendor as text (not linked to
  suppliers yet). 170 logic + 34 browser tests.
- **Piece 5e — issuing material to jobs** (branch `inventory-issue`, on the test site). Each
  stocked job material has an **Issue / Return** box on the job page (everyone, including Shop
  Floor): quantity (suggests what's still needed), lot (oldest first by default); returns go back
  into the lots they came from, newest first, at the cost they were issued at. **Backflush**:
  completing a step takes its backflushed materials (quantity per × good pieces; materials with
  no step go with the first step); undoing the step puts them back. Backflush takes what's on
  hand and never blocks the shop floor; the "Issued" column shows any shortfall. Typed-in
  materials aren't stocked. **PO lines bought for a job** are issued to that job as they're
  received, at the price paid. Every stock move records its job and material line. A material
  with issues can't be removed (return it first). The planned-cost box shows **Material used so
  far** (stock issued + typed-in PO lines received for the job). Logic in
  `services/job-stock.ts`. 176 logic + 35 browser tests.
- **Labor plan (owner OK 2026-12-11)**, each to the test site when done: (1) employees, pay classes,
  burden, qualifications, work center groups and machine rates; (2) time tracking on job steps at the
  shop tablet (badge + PIN, qualification check with manager override) and actual labor + machine
  cost on jobs; (3) capacity (hours per day per work center) and a load view; (4) scheduling board
  (drag and drop to a machine or its alternate; automatic suggestions later).
- **Labor step 1 — employees** (branch `employees`, on the test site). **Employees** page (menu;
  Admin + Office view, Admin changes): badge number (unique), name, base pay rate (Admins only see
  it), optional link to one login, optional 4–8 digit **PIN** for the shop tablet (Argon2id hash;
  blank keeps it; can be removed), and the **work centers they may run**. Deactivated, not deleted.
  Removing a user keeps their employee record (the login link is cleared). **Pay classes & burden**
  page (Admin): classes are multipliers on the base rate, starting as Regular ×1, Overtime ×1.5,
  Double time ×2 (renamed, changed, added, switched off; at least one stays); labor burden % on the
  company. **Work centers** gain a **machine and overhead rate** (without operator wages, for actual
  cost; the all-in rate stays for quotes) and an **alternates group** (e.g. "3-axis mills"); groups
  are added, renamed and deleted on the Work centers page. Tables `Employee`, `EmployeeWorkCenter`,
  `RateClass`, `WorkCenterGroup`; logic in `services/employees.ts` (includes `identifyEmployee`,
  `isQualified`, `alternatesFor` for step 2 and the scheduler). Nothing uses time or pay yet.
  185 logic + 37 browser tests.
- **Sales orders** (branch `sales-orders`, on the test site; owner asked for them before time tracking).
  **Sales order** SO-1001… per company (menu "Sales orders"; Admin + Office): customer, customer PO,
  entered date (+ who), need-by date (customer's request), promise date (our commitment), ship-to and
  payment terms copied from the customer (editable), notes; lines = part or quick item, quantity, unit
  price, own need-by/promise dates (blank = the order's). Lines are **released to jobs** ("Make job":
  quantity defaults to what's not yet released, due date to the promise date, assembly choice), one or
  more jobs per line; jobs keep their own quantity/price/due date. Progress per line: Not released /
  Partly released / Released / Shipped (from shipments); order status Open / In work / Shipped /
  Cancelled; Late = a line past its promise date and not shipped. A **won quote** now has "Create
  sales order" (customer PO, need-by, per line quantity + promise date, "Make the jobs now" ticked by
  default) instead of "Create jobs"; lines keep the quote line, so their jobs get the quoted steps.
  **New job** still works as a shortcut and writes a one-line sales order behind the job. Customer page:
  New sales order; new customer round trip `?then=so`. Job page shows the order box (SO, line,
  customer PO, entered, need by, promised). The customer PO belongs to the order: changing it on the
  order or on a job changes the order and all its jobs. Orders are cancelled only with no live jobs.
  Printable **order acknowledgment**. **Migration** gives every existing main job a sales order: one
  per customer + PO (jobs without a PO get one each), a line per job at its quantity, price and due
  date (tested on a scratch database). Tables `SalesOrder`, `SalesOrderLine`, `Job.salesOrderLineId`;
  logic in `services/sales-orders.ts` (+ `sales-order-core.ts`). Shipping still ships jobs (shipping by
  order line is the next step). 194 logic + 38 browser tests.
- **Move a step to an alternate** (branch `move-to-alternate`, on the test site; owner's example: a
  turning step moves Lathe 1 → Lathe 2, both in group "Turning", but never to Vertical Mill). Job page
  step rows (Admin + Office, steps not done) have "Move to…" listing only the other active machines in
  the step's group; the server refuses anything else ("Vertical Mill is not an alternate for Lathe 1…"),
  machines with no group, inactive machines and finished steps. The step's planned rate becomes the new
  machine's rate. `moveJobOperation` in `services/jobs.ts`. 197 logic + 39 browser tests.
- **Job requirements and split PO lines** (branch `job-requirements`, on the test site; piece 1 of the owner's
  receiving/issuing request). A PO line can be **split between jobs and stock**: "How much is for the job" when
  adding a line (blank = all), "Buy some of this line for a job" on any open line, "Take off" before it arrives;
  the line shows "For J-1001: 60 in" and "For stock: 40 in" (also on the printed PO). **Receiving** fills the
  jobs' portions first, oldest first, straight from the new lot onto the job (work in progress, with the lot/heat
  number and bin); the rest goes into stock; average cost only blends in what stayed in stock. Receiving now
  asks for a **bin / location**. **Job requirements** (Purchasing → "Job requirements to buy"): material a job
  needs that must be bought; created on the job page with "Buy for this job" (blank = what's still needed);
  the list shows needed / on order / to buy / in stock; tick several and "Put on purchase order" (new PO or
  one of the supplier's drafts): one line per part, rounded up to whole buy units and the minimum order, the
  extra for stock; typed-in materials get their own line. Draft PO lines can now be edited (quantity, price),
  never below what's for jobs. The job page shows "To buy" / "On order (PO-…)" per material. Removing a
  material withdraws its open requirements. Tables `PoLineAllocation` (replaces `PurchaseOrderLine.jobId`;
  the migration converts existing lines, tested on a scratch database) and `JobRequirement`; logic in
  `services/requirements.ts` and `services/purchasing.ts`. 203 logic + 40 browser tests.
- **Pull material and pull ticket** (branch `job-pull`, on the test site; piece 2 of the same request). Job page
  "Check stock & pull material" (Admin + Office) opens a screen listing every bought-in material: needed, issued,
  coming (requested or on a PO), still needed, in stock. Per line: **Take from stock** (default when there is
  stock; shows the lots and bins it will take, oldest first), **Buy it** (default for typed-in material or none in
  stock; becomes a job requirement in Purchasing) or **Leave for now** (default for backflushed material); the
  quantity can be changed. Stock that runs short when taking becomes a requirement ("Short in stock when
  pulled"). **Pull ticket** (job page, everyone incl. Shop Floor; printable, no prices): per material, the lots
  issued to the job with lot/heat number, bin, cert note and quantity, a "Pulled ✓" column, and what is still
  requested / on order (PO numbers) / not covered. "Still needed" counts issued stock, typed-in material
  received, open requests not yet received and PO portions for the job, so nothing is counted twice ("Buy for
  this job" uses the same sum). Stock receipts now say "Bin / location". Logic in `services/job-pull.ts`.
  208 logic + 41 browser tests.
- **Menu in quote-to-cash order and spreadsheet-style tables** (branch `ui-nav-tables`, on the test site; owner
  request). Top menu: Dashboard · **Sales** (Customers, Quotes, Sales orders) · **Engineering** (Parts, Work
  centers) · **Purchasing** (Job requirements, Purchase orders, Suppliers) · **Production** (Jobs, Shop floor) ·
  Inventory · Shipping · **Setup** (Employees, Pay classes, Users, Company); groups open a short list with a
  one-line hint each; the group you're in is yellow; Shop Floor sees Dashboard, Production, Inventory, Shipping.
  (Invoicing will slot in after Shipping.) Page width is now 7xl. **List tables** (customers, quotes, sales
  orders, parts, work centers, job requirements, purchase orders, suppliers, jobs, inventory, shipments,
  employees, users) use `src/components/data-table.tsx`: charcoal header with a Safety Yellow underline; click a
  title to sort; each column's ▾ menu sorts, searches, ticks values to show, and "Group by this column"
  (nested, collapsible groups with row counts and subtotals); totals row for money/quantity columns; settings
  remembered per table in the browser; "Reset table". Totals are exact (`src/lib/decimal-string.ts`, no floating
  point). The tables still show what the page loaded (status tabs and search boxes still narrow that first).
  Tables inside detail pages that hold forms (job steps/materials, quote lines, PO lines, shipment lines, pull
  screen) keep their own layout. Browser tests open menus with `goMenu(page, group, item)`. 211 logic + 42
  browser tests.
- **Pictures on records** (branch `record-images`, on the test site; owner request). Customers and suppliers (logos),
  parts, employees and work centers can have a picture: **Add / Change / Remove picture** on their page (Admin + Office
  for customers, suppliers and parts; Admin for employees and work centers). Shown small on the record's page, as a
  tiny picture in the list tables, next to the title on the job page and on shop floor cards (the part's picture);
  **click to enlarge** to a comfortable size (up to 1600 px, fits the screen), click again or press Esc to shrink.
  PNG, JPEG or WebP up to 10 MB; the server checks it really is a picture, turns it upright, and stores a small
  copy (240 px) and a viewing copy (1600 px) as WebP in the database (table `RecordImage`), served only to the
  company's own signed-in users at `/api/images/<kind>/<id>`. A new part revision starts with the old revision's
  picture. Logic in `services/images.ts` (resizing uses the `sharp` library, which Next.js already relies on);
  component `src/components/record-picture.tsx`. Browser tests now reopen a top menu if a click lands while the
  page is still loading. 216 logic + 43 browser tests. Known: in about one full browser run in seven during
  development the company-settings test failed once locally; it passed when rerun (CI retries once).
- **Labor step 2 — time on the shop floor + job cost summary** (branch `shop-floor-labor`, on the test site; built
  overnight 2026-12-11 so the owner's end-to-end test could report time). **Shop floor** cards for in-house steps:
  **Clock on** with badge number + PIN, choosing **Setup** or **Production**; the running entry shows "Pat · Setup ·
  since 8:05 AM"; **Stop** asks for the PIN, good pieces, scrap pieces + reason (setup piece, machining error, material
  defect, other + note), "Setup 100% complete" (setup entries), "This step is finished", and on the first step "Yes,
  more than the job quantity". **Finish step** when nobody is clocked on. Owner's rules 1–5 are enforced in the
  server: production waits for setup on steps with planned setup; scrap needs a reason; the first step may go over only
  when confirmed, later steps can't report more than the step before passed on; steps can finish short and the job
  shows a red **Short X pcs** flag (job page and shop floor); only Admin and Office **Undo** a finished step or
  **Correct / Delete** a time entry (times, kind, pieces, pay class). People must be on the machine's list; Admin/Office
  can tick "Allow anyway". Several people can be on one step; one person can't clock on twice to the same step.
  Stopping copies the rates: labor = hours × pay × pay class (Regular unless corrected) × (1 + burden), machine =
  hours × machine rate; missing rates are flagged. Outside steps keep Start / Save count / Complete. The **job page** no
  longer has Start/Count/Complete: it shows progress (good, scrap, setup ✓), a **Time on this job** table (cost per
  entry for Admins only), "Labor and machine so far" in the cost box, and a **Job cost summary** link: a printable
  page (Admin + Office) with revenue, estimate → actual, estimated and actual profit and margin, cost rows (in-house,
  outside, material, sub-jobs) with over/under, and per-step planned vs actual hours. Estimate = planned hours × the
  all-in rate copied onto the step; outside actual = planned (vendor bills aren't linked to jobs yet); revenue = price ×
  shipped (order quantity until something ships). Times show in the company's time zone. Admin/Office can still
  finish an in-house step with no time entries (shops not timing every step). Table `TimeEntry`; `JobOperation` gains
  `setupDone`, `scrapQuantity`. Logic in `services/time-tracking.ts`, `services/job-cost-report.ts`, maths in
  `services/job-cost.ts`. **Full-cycle story test** (`tests/e2e/full-cycle.spec.ts`, owner's overnight request): for
  three made-up shops, 10 work centers, 5 customers, 5 suppliers, 10 employees → bar-stock part with routing + BOM →
  quote → won → sales order + job → job requirement → PO → received to the job → shop floor setup/production with
  over-run, scrap and short → office corrects times → ship → job cost summary, checked to the cent against costs worked
  out independently in the test. Screenshots and numbers go to `test-reports/full-cycle/<run>/` (not committed).
  230 logic + 46 browser tests.
- **Part revisions** (branch `part-revisions`, on the test site). Each revision is **Draft → Active → Inactive**, one
  Active revision per part number (same customer or shop part; number compared ignoring upper/lower case). A new part
  number starts Active; a new revision (or another revision typed on the new-part form) starts as a **Draft** with a
  copy of the details, routing, BOM and picture and a **"What changed"** note. **Make active** (Admin + Office) turns
  the old active revision Inactive, records who and when, and lists what to look at: old-revision stock on hand,
  assemblies using it, open quote lines, open sales order lines and open jobs on it (warnings, never a block). Old
  revisions can be made active again. **Inactive revisions are read-only** (details, routing, BOM, picture; stock can
  still move). **Only the active revision** can go on new quote lines, sales order lines, jobs (New job), BOM
  components, job materials and PO lines: pickers list only active revisions and the server refuses others with e.g.
  "BRK-100 Rev C is a draft; make it active first. Use Rev B." Existing quotes, orders and jobs keep their revision and
  show "Rev B is now the active revision"; releasing an existing order line to a job keeps its revision. An assembly
  whose BOM uses an inactive or draft component shows a warning with a one-click **Switch to Rev B** (not automatic;
  loop and duplicate checks). A revision's part number or customer can't be changed while it has other revisions. The
  part page has a **Revisions** table (status, created, made active, what changed); the parts list shows the status.
  "Make active" is locked per part number in the database (advisory lock) so two clicks at once can't leave two
  active. **Migration**: per part number the newest revision became Active and the rest Inactive (tested on a scratch
  database, safe to run twice). Rules in `services/revision-rules.ts`, logic in `services/parts.ts` and
  `services/bom.ts`. 243 logic + 47 browser tests.
- **Alternates per machine** (branch `wc-alternates`, on the test site; replaces work center groups). Each work
  center's page (Admin) has a tick-list **"Alternates: machines that can take this one's work"**, one direction only
  (ticking Lathe 2 on Lathe 1 lets Lathe 1's work move to Lathe 2, not back), and **"Moving work to alternates"**: By
  hand (default) or Automatically (stored now; used when the scheduling board is built). The work centers list shows
  both. "Move to…" on a job step offers only the active machines listed for that step's machine; the server refuses
  others ("Vertical Mill is not an alternate for Lathe 2."). Inactive machines can't be newly added as alternates and
  aren't offered as moves. Groups are gone from every screen. Table `WorkCenterAlternate`, `WorkCenter.reassignMode`;
  logic in `services/work-centers.ts` (`alternatesFor`). **Migration**: machines that shared a group became alternates
  for each other in both directions (the same moves as before; tested on a scratch database, safe to run twice). The
  old `WorkCenterGroup` table and `WorkCenter.groupId` column are no longer used and are left in the database for now
  (rolling-out rule: add first, remove in a later release). 243 logic + 47 browser tests.
- **Availability calendar** (branch `wc-calendar`, on the test site). **Shop calendar** (Setup menu; Admin changes,
  Office views): hours available per weekday (starts Mon–Fri 8, Sat–Sun 0; up to 24, e.g. 16 for two shifts), the
  weekly total, and **holidays and special days** (one date or a range of up to 62 days, hours (0 = closed), note;
  re-entering a date changes it; Remove). Each **work center's page** has "Hours available": it uses the shop's week
  until given **its own week** ("Give this machine its own week"; "Use the shop calendar's week instead" goes back) and
  **its own dates** (maintenance, an extra Saturday). Which hours win, most specific first: the machine's date → a shop
  holiday/special day → the machine's own week → the shop week. Both pages show the **next 14 days** with the hours
  and where they come from. Each work center is **Finite** (default; only its calendar hours) or **Infinite** (no limit,
  e.g. a bench or department), shown in the work centers list; the scheduler will use it. Tables `ShopCalendar`,
  `ShopDay`, `WorkCenterWeek`, `WorkCenterDay`, `WorkCenter.scheduling`; maths in `services/calendar-math.ts`
  (hand-checked), logic in `services/calendar.ts` (`availability` is what the scheduler will call). No data conversion
  needed. Known: the full-cycle browser test now logs one "client.query() while already executing" deprecation warning
  from inside the database library (not an error; all tests pass); look into it before the pg 9 upgrade.
  249 logic + 48 browser tests.
- **Billing rates** (branch `wc-billing-rates`, on the test site). **Billing rates** page (Setup menu; Admin changes,
  Office views): rate names for the company, starting with **Standard** (renamable, always kept); add more (e.g. Rush,
  Best customer), rename, stop using (no longer offered on quotes; quotes that have one keep it). Each **work center**
  has a price per rate: the Standard price is its existing hourly rate ("Standard rate ($/h)"), the others are optional
  boxes under "Other billing rates"; blank = charges the Standard price. The page shows a grid of every work center's
  price per rate. **Quotes** pick a billing rate ("Billing rate for this quote", default Standard) and each line can pick
  its own ("Same as the quote" by default). Picking a rate **re-prices the line's in-house steps** at today's work center
  prices (hours unchanged); new steps and parts added later use the line's rate; the work center list when adding a step
  shows each one's price at that rate. Sent/won quotes are locked as before; jobs copy the step rates from the quote.
  Steps added to a job directly, and steps moved to an alternate, still use the Standard price. Tables `BillingRate`,
  `WorkCenterRate`, `Quote.billingRateId`, `QuoteLine.billingRateId`; logic in `services/billing-rates.ts` and
  `services/quotes.ts`. No data conversion (Standard is set up the first time it's needed). Also: **"Add a step"** on part
  routings and jobs now goes back to "In-house work center" after each step is added (it used to stay on "Outside
  service"). 256 logic + 49 browser tests. Later in the same piece (owner request): **"Price on every work center"** when
  adding a rate, and **"Set every work center to $…"** on each existing rate (replaces their prices for it; not for
  Standard, which is each machine's own hourly rate); single machines are then changed on their own pages.
- **Miscellaneous charges** (branch `misc-charges`, on the test site). **Setup → Miscellaneous charges** (Admin changes,
  Office views): charges such as One-time tooling or Handling fee, each with a usual amount; renamed, changed, stopped.
  **Quote lines** and **sales order lines** take any number of charges: picked from the list (usual amount filled in,
  can be changed) or typed in. A charge is a **flat amount per line**, whatever the quantity; it is not part of the piece
  price. Name and amount are copied onto the line, so changing the list never alters a quote or order. Draft quotes only;
  order lines while the order isn't cancelled. Printed as rows under the part on the **quote** ("one-time charge") and the
  **order acknowledgment**, only when a line has charges. A won quote's charges are copied onto the sales order. Order
  totals include charges. **Jobs**: an order line's charges count once, on the line's first job that isn't cancelled
  (never sub-jobs): shown on the job page's money box and added to revenue on the job cost summary; never on the
  traveler. The dashboard's open order value still counts pieces only. Tables `MiscCharge`, `QuoteLineCharge`,
  `SalesOrderLineCharge`; logic in `services/misc-charges.ts`; component `src/components/line-charges.tsx`.
  261 logic + 50 browser tests.
- **Build to order + stock on one job** (branch `build-to-stock`, on the test site). A job now has **for the order** and
  **for stock** quantities; it makes both ("Make 15 · 10 for the order · 5 for stock"). **New job**: "Who it's for": a
  customer order (with an optional **Extra for stock** and a **Suggest** button) or **Stock only** (no customer, no price).
  **Releasing a sales order line** pre-fills "Extra for stock" from the part's standard make (lot) quantity and reorder point,
  with the reason shown; the order line lists "(+5 for stock)". The job page's details box can change the stock quantity
  until the job is complete (not on sub-jobs or jobs with sub-jobs). **Finishing the last step** fills the order first;
  every other good piece (including any over-run, even on jobs with no stock quantity) goes **into stock** as a lot
  numbered with the job (J-1001), at the job's actual cost per good piece (labor + machine + material + outside, sub-jobs
  included; Standard-cost companies book the standard with the variance). Stock moves show "Made on a job". **Undoing**
  the last step takes it back out, unless that stock has already been used ("adjust the stock first"). Shipping, the
  dashboard and job value use the order quantity; stock-only jobs never appear in shipping and show "For stock". The job
  cost summary credits the stock ("Put into stock (N pcs)") so the order's profit isn't charged with it. Part records only;
  on assemblies the stock quantity is on the main job. Tables: `Job.stockQuantity`, `Job.customerId` now optional, stock
  move kind `PRODUCED` with `StockMove.producedJobId` (no data conversion). Logic in `services/job-finish.ts`.
  268 logic + 51 browser tests.
- **Record screens: header + line grid — first screen, purchase orders** (branch `record-grid-layout`, on the test site;
  owner request). A record's page now has a **header card** on top (number, status, buttons, then the record's own
  fields in a grid: supplier, ordered, due date, total, notes) and below it a **grid of line items** typed straight
  into: change a cell and press Enter or Tab (or click away) to save it, Esc puts the old value back; each row shows
  "Saving…", "Saved." or the error. The **last row adds a line** (Enter or "Add line"; it clears for the next one).
  Extra things about a line (receipts, receiving, buying for a job) open under the row ("Details" / "Receive";
  open by default while receiving). Header fields save the same way (no Save button). Purchase order lines can now
  also change their own due date and, for typed-in lines, the description. Shared pieces in
  `src/components/line-grid.tsx` (`AutoSaveForm`, `HeaderField`, `LineGrid`, `EditableRow`, `CellInput`,
  `CellSelect`, `CellTextArea`, `AddRow`, `AddInput`, `AddSelect`), to be used for the other record pages next:
  sales orders, quotes, jobs, parts (routing + BOM), shipments. 268 logic + 51 browser tests.
  **Sales orders** (branch `record-grid-sales-orders`, owner liked the PO screen: "continue with other screens"): header
  card with customer, customer PO, entered, total, need-by, promise date, payment terms, quote, ship-to and notes, all
  saving as you leave them; grid lines with quantity, unit price, own need-by and promise dates ("Order's: 3/10/2099"
  when blank), total (with charges), progress and jobs; "Jobs & charges" under a line holds line notes, charges and
  "Make a job"; the last row adds a part or quick item. Editable boxes now have a faint outline; prices show two
  decimals (`priceText` in `src/lib/money.ts`). 269 logic + 51 browser tests.
  **Quotes** (branch `record-grid-quotes`): header card with customer, billing rate (changing it re-prices at once), valid
  until, customer and internal notes; the lines grid has billing rate, material $/pc and markup % per line typed in
  place, with a steps count and a price per quantity; under each line (open on drafts, "Steps & pricing") its own grids:
  **routing** (description, setup hours and run minutes now **edited in place**; add-step row), **outside services**
  (all four fields edited in place; add row), **quantities & pricing** (price override typed in the row; add row) and
  charges. The last row adds a part (copy routing ticked by default), a quick line, or links to "New part". Browser-test
  helpers for quotes in `tests/e2e/helpers.ts` (`addPartToQuote`, `addQuoteStep`, …). Number boxes keep their width. 270 logic + 51 browser tests.
  **Jobs** (branch `record-grid-jobs`): header card with the job number, status, part, buttons, then who it's for, quantity
  (order + stock), material, price, the sales order box, and due date, customer PO, extra for stock and traveler notes
  saving as you leave them. **Routing grid**: steps not yet done are edited in place (description, setup hours, run
  minutes; outside steps: vendor, service, cost per piece, lot charge; costs shown to Admin + Office only); progress,
  Undo, Move to… and Remove stay on the row; the last row adds an in-house step or outside service (back to in-house
  after each). **Materials grid**: quantity per piece and unit cost edited in place (`updateJobMaterial`, already built);
  issue/return and "Buy for this job" stay on the row; the last row adds a part or something typed in. New service
  `updateJobOperation` (only the fields sent; only fields of the step's kind; done steps refused). Browser tests find grid
  add rows with `formWith` like forms (`data-add-row`). 271 logic + 51 browser tests.
  **Parts** (branch `record-grid-parts`): the part's details (the same form as New part, still with "Save changes"),
  draft/inactive banners and "Make active" sit in the header card; then the **routing grid** (description, setup hours,
  run minutes, and for outside steps vendor, cost per piece and lot charge, edited in place; ↑/↓ and Remove on the row;
  add-step row shared with jobs, `src/components/step-add-cells.tsx`) and the **bill of materials grid** (quantity per,
  used-at step and note edited in place; add-component row). Then all levels, used in, revisions and stock. Inactive
  revisions show the grids read-only. New service `updatePartOperation` in `services/bom.ts`. 272 logic + 51 browser tests.
  **Shipments** (branch `record-grid-shipments`): header card (customer, shipped date and who, ship-to) where Admin + Office
  fill in **carrier, tracking number and packing-slip notes after shipping** (saved as they leave each box; not on void
  shipments); lines in the same grid style, read-only: quantities are fixed once shipped (void and ship again to change
  them), so there is no add row. New service `updateShipmentDetails`. **The record screen redesign is finished** (POs,
  sales orders, quotes, jobs, parts, shipments). Known: one browser run had a single misc-charges test failure that passed
  on four reruns (not related to the change). 273 logic + 51 browser tests.
- **Quote plan (owner request 2026-12-11, before outside-service POs)**: the part master stays the source of defaults;
  on a quote everything copied from it (routing, outside services, materials) is editable per line, priced with the
  worksheet. In this order: (1) **quote screen cleanup** (done, below); (2) **customer locations**: customers get several
  locations (ship-to addresses); each contact belongs to a location; a quote picks a contact, which fills in its
  location's address on the quote (editable there, printed); existing customers get one location from their shipping
  address (billing if none) with their contacts on it; (3) **quote materials list** per line, copied from the part's bill
  of materials at **all levels** (quantities multiplied through sub-assemblies) and editable; material cost per piece =
  its sum; a won quote's job takes its **materials from the quote** (as it already takes the steps; sub-jobs of
  assemblies keep using the part master); (4) the **pricing worksheet**. Then outside-service POs.
- **Quote screen cleanup** (branch `quote-screen-cleanup`): each quote line has a "Line 1" tag, a shaded row and a heavy
  border below it, and its details sit indented with a yellow edge. **Routing, Outside services, Quantities & pricing and
  Charges are collapsible sections**: a bar with the title and a summary ("2 steps", "10 @ $58.56 · 100 @ $34.09",
  "2 · $290.00"); click the bar to open or close; "Open all sections" / "Close all sections" above the lines.
  **Charges** (quotes and sales orders) are now a grid like the other sections: description and amount typed in place,
  last row adds one from the list or typed in. Shared pieces `GridSection`, `SectionsProvider`, `SectionsToggle` in
  `line-grid.tsx`. Browser-test helper `goMenu` now retries the click itself (fixes the occasional company-settings and
  misc-charges failures: the menu closed between finding the item and clicking it). 273 logic + 51 browser tests.
  **Section order (owner)**: under each quote line, top down: **Quantities & pricing**, **Routing** (in-house steps and
  outside services together in step order, like the part master; the add row picks "In-house work center" or "Outside
  service"), **Miscellaneous charges**. Part master order: header, **revisions**, routing, bill of materials, all levels,
  used in, stock.
- **Customer locations + quote contact and address** (branch `quote-screen-cleanup`, piece 2 of the quote plan). Customers
  have **Locations** (ship-to addresses: name, address, one **Default**) in a grid on the customer page: typed in place,
  last row adds one, "Make default", Remove (not the default, not while contacts work there). A new customer's shipping
  address (billing if none) becomes its first location "Main"; editing a customer no longer shows a shipping address (the
  locations replace it; the old shipping columns are kept, unused after creation). Each **contact has a Location** (new
  contacts start at the default). New sales orders and shipments ship to the **default location** (fallback: the old
  shipping, then billing address). **Quotes**: header **Contact** picker (a new quote starts with the primary contact, or
  the only one) and an **address** filled from the contact's location (the default location if they have none), editable
  on the quote only; printed as the "Prepared for" block with "Attn:". A won quote's sales order ships to the quote's
  address. Deleting a contact keeps their name on quotes. Table `CustomerLocation`, `Contact.locationId`, `Quote.contactId`,
  `contactName`, `address*`; **migration** gives every customer a default "Main" location (shipping, else billing address)
  and puts its contacts there (tested on a scratch database, safe to run twice). Logic in `services/customer-locations.ts`.
  279 logic + 52 browser tests.
- **Quote materials** (branch `quote-materials`, piece 3a of the quote plan; owner's report: ABC-123 Rev A's cold rolled bar
  didn't show on the quote). Each quote line has a **Materials** section (between Routing and Miscellaneous charges): adding
  a part copies its **bought-in material at every level** of its bill of materials (quantities multiplied through
  sub-assemblies; "Goes into PART-B" for deeper levels), with unit and current cost; quantity per piece and unit cost are
  typed in place; rows without a cost say "No cost yet" (they count as $0); the last row adds a purchased part or something
  typed in; **"Copy again from the part master"** replaces the list. When the list has rows, the line's **Material $/pc is
  its total** ("from materials", no longer typed); with no rows it is typed as before. Editing never changes the part.
  **Jobs from a won quote take the quote's materials** (one job: every row as quoted; main job + sub-jobs: the main job gets
  the quote's top-level rows and its "Made on J-…-01" components, sub-jobs keep the part master). Quick lines can have
  materials too, and their jobs get them. Older quote lines (before this release) have `materialsListed` = false: their
  typed material cost stays and their jobs still take the part's BOM, until a material is added or copied. Table
  `QuoteMaterial`, `QuoteLine.materialsListed` (no data conversion). Logic in `services/quote-materials.ts`;
  `quotedMaterials` in `services/jobs.ts`. 285 logic + 53 browser tests. **Fix after the owner's test** (ABC-123 Rev A still
  brought no material): the bar stock was a part left on the default type, Manufactured, and only Purchased parts were
  listed. Now every part at the bottom of the bill of materials is listed (purchased parts, and made parts with no BOM of
  their own, costed at their average cost when they have one; sub-assemblies are opened up). The add-material picker
  offers any part. The part page warns when a "Manufactured" part with no routing or BOM is used in other parts ("change
  the part type to Purchased"). 286 logic tests. Product class, "differs from part master" and "Update part master from
  this quote" came later (below); **the quote plan is finished**.
- **Record screens made consistent** (branch `record-screens-consistency`, owner request: "contacts … same header
  formatting … consistency throughout all record screens"). Every record screen now has the same **header card** (shared
  `RecordHeaderCard` in `src/components/record-card.tsx`: name, picture, buttons, then the record's fields) and the same
  section headings (`RecordSection`) with grids below: **customers** (header card with the customer's details; Locations
  grid; **Contacts grid**: name, title, email, phone and location typed in place, "Make primary", Delete, last row adds a
  contact, the first contact becomes the primary one), **suppliers** (header card; purchase orders as a grid), **work
  centers** and **employees** (header card around their details; work centers keep their Hours available section). Titles
  no longer say "Edit …". New service `setPrimaryContact`. 286 logic + 53 browser tests.
- **Quote sections start closed; price next to quantity** (branch `quote-sections-closed`, owner request). Opening a quote
  shows every line's sections closed ("Open all sections" opens them); a draft line with no quantities yet opens its
  Quantities & pricing so the price can be typed. In Quantities & pricing the **"Your price ($)"** column now sits right
  after Qty (it was near the end), and the add row asks for the quantity and then the unit price ("type the price" on
  quick lines, "blank = worked out" on part lines). `SectionsProvider` takes `defaultOpen`. Browser-test helper
  `openAllSections`. 286 logic + 53 browser tests.
- **Pricing worksheet + standard labor cost** (branch `quote-sections-closed`, piece 4 of the quote plan; owner: "a small button
  with a calculator icon … click save and then the quote line item is updated"). Each quote line's **Pricing** column has a
  calculator button (shows the line's method) that opens the **pricing worksheet** over the quote: **Pricing method** per line,
  **Billing rate** (in-house work at the work center's billing rate plus an in-house markup %; labor, burden and machine shown
  as cost only, so the in-house row shows its real profit) or **Cost + markup** (labor, burden, machine and overhead each with
  their own markup); material and outside services (subcontract) always cost plus markup. Each row: cost, **markup %**, **margin %**
  (type either; a margin is turned into the markup that gives it), price, profit $. Tabs per quantity break plus **"Try a
  quantity"** for a what-if not on the quote; totals: cost, suggested price each, total, profit, margin. Changes are worked out
  live on the server and nothing is saved until **"Save to the quote line"** (Cancel throws them away); quantities with a typed
  price keep it unless "Replace the typed prices" is ticked. Sent/won quotes open the worksheet read-only. **Work centers** have a
  **Standard labor cost ($/h)** (operator cost before burden; shown in the list). Quote steps copy the labor cost and machine rate
  when added, and the line copies the company's labor burden %, so later changes don't move a quote; **"Update cost rates from
  the work centers"** on the worksheet re-copies them. A step whose work center has no labor cost counts its billing rate as labor
  (flagged on the worksheet). **Company settings → Quote pricing defaults**: method and a markup % per row for new lines (replaces
  "Default markup"). The line grid's Markup % box is gone. Existing lines and companies got their single markup on every row
  (prices unchanged). Columns `QuoteLine.pricingMethod`, `burdenPercent`, `markupInHouse/Labor/Burden/Machine/Material/Outside`,
  `QuoteOperation.laborCostRate/machineCostRate`, `WorkCenter.laborCostRate`, `Company.defaultPricingMethod` +
  `defaultMarkup*`; `QuoteLine.markupPercent` and `Company.defaultMarkupPercent` are no longer used (drop in a later release).
  Maths in `services/quote-pricing.ts` (`worksheet`, hand-checked tests), logic in `services/quotes.ts`, screen
  `quotes/[id]/pricing-worksheet.tsx`. 298 logic + 54 browser tests.
- **Setup screens + supplier contacts** (branch `record-screens-setup`, on the test site, owner request: "continue to clean up and standardize our
  record screens with the header and subheader formatting … company setup and workcenters … multiple contacts on suppliers").
  **Work center page**: header card (name, picture, Deactivate/Reactivate, then its fields in a grid: name, description,
  Standard rate, machine and overhead rate, standard labor cost, scheduling, moving to alternates; Save changes stays on the
  page), then **Billing rates** (a grid: each rate's price typed in place, blank = Standard), **Alternates** (a grid: Remove on
  each row, last row adds a machine) and **Hours available**. Adding a work center (list page) still asks for everything at
  once. **Company settings**: header card with the logo and the company's details (the letterhead, "Save changes"), then
  sections **Shop preferences** (time zone, WorkingMan footer), **Quote pricing defaults** and **Inventory valuation**, each saved
  on its own. Billing rates, Shop calendar, Users and Pay classes pages use the same section headings. `RecordSection` takes
  `card` (a white box for sections holding a form) and `hint`. **Supplier contacts**: suppliers have any number of contacts
  (name, title, email, phone) in a grid like customer contacts: typed in place, "Make primary", Delete (the next one becomes
  primary), last row adds one; the first contact is primary. New supplier still asks for a "Contact", which becomes the first
  contact; the supplier header no longer has one. The suppliers list shows the primary contact; printed POs say "Attn:" the
  primary contact. Table `SupplierContact`; `Supplier.contactName` is no longer used (drop in a later release). **Migration**:
  each supplier's old contact became its primary contact with the supplier's phone and email (tested on a scratch database,
  safe to run twice). New services `setWorkCenterRate`, `addWorkCenterAlternate`, `removeWorkCenterAlternate`,
  `updateCompanyDetails`, `updateShopPreferences`, `updatePricingDefaults`, supplier contact functions in
  `services/suppliers.ts`. 305 logic + 55 browser tests.
- **Quote add buttons + part search** (branch `quote-part-search`, owner request: "a button for QUICK QUOTE … and another
  button for PART SEARCH … more robust than the simple dropdown"). Under a draft quote's lines (the add row with its drop-down
  is gone): **QUICK QUOTE** opens a small form: customer part number (optional), what is being made, quantity and your price
  each, added in one step (a price needs a quantity; nothing is saved if anything is wrong; the box closes once the line is on
  the quote, owner's fix).
  **PART SEARCH** opens a search window over the quote: type any words of the part number, description, customer or product
  class, in any order (searches as you type); filters "whose parts" (the customer's and shop parts / only the customer's /
  only shop parts) and product class; results show picture, part and revision, description, customer, class, routing steps,
  components and stock on hand; part numbers starting with what was typed come first; **click a column title to sort**
  (again to reverse, a third time back to best match; sorting never loses the "Added ✓" marks); at most 50 shown ("type more to narrow
  it down"); ↑ ↓ and Enter add the highlighted part, or click Add; "Copy each part's routing and materials" (ticked); the window
  stays open to add several ("Added ✓"). Only parts that can be quoted are listed (manufactured, active revision, not archived,
  the customer's or shop parts). **New part** link next to them (set the part up first, as before). Services `searchParts`
  (`services/parts.ts`, reusable for orders and jobs) and `addQuickQuoteLine` (`services/quotes.ts`); screen
  `quotes/[id]/quote-add-buttons.tsx`. Browser-test helpers `addPartToQuote` / `addQuickQuoteLine` use the new buttons.
  313 logic + 57 browser tests.
- **"Start from either end" plan (owner 2026-12-11, "go with your recommendations in that order")**, each to the test
  site when done: (1) **sales order from a quote, starting in Sales orders**: New sales order searches Sent and Won quotes not
  yet on an order; picking one fills the order (a Sent quote becomes Won); "Create sales order" on a won quote stays;
  (2) **jobs from sales orders both ways**: "Create jobs" on the order (every line not yet released) and New job "From a sales
  order" (search open order lines); (3) **part screen buttons**: Create quote, Create sales order, Create stock job, Create
  purchase order (shop parts ask for the customer; the PO asks for the supplier); (4) **part type = how we usually get it**:
  manufactured parts can be bought on POs (received to stock or a job at the price paid); purchased parts can be made (a
  routing and optional BOM; a job needs at least one step; finished pieces go into stock at the job's actual cost);
  (5) **supplier screen buttons**: Create PO, Receive material (the supplier's open PO lines on one screen, first part of
  the Receiving screen), Create RFQ (after RFQs are built).
- **Sales order from a quote, starting in Sales orders** (branch `so-from-quote`, piece 1 of "start from either end").
  **New sales order** has two sections: **From a quote** (sent and won quotes not on a live sales order, newest first; search
  by quote number, customer, part number or description, every word must match; the customer page's "New sales order" shows
  that customer's quotes; "Use this quote" opens the same form as "Create sales order" on the quote) and **Start a blank
  order** (as before). A **sent** quote can now become a sales order (from either place) and is marked **won** once the
  order (and its jobs, if ticked) is made; if anything fails it stays sent. A quote whose order was cancelled is offered
  again. Service `quotesToOrder` in `services/sales-orders.ts`. 316 logic + 58 browser tests.
- **Jobs from sales orders, both ways** (branch `so-from-quote`, piece 2 of "start from either end"). A sales order's header
  has **Create jobs** (open orders with a line still to release): one job per line for everything not yet released, due on
  the line's promise date (or the order's; a line with neither is refused with "Give line N (or the order) a promise date
  first"), assemblies as one job; all made together or none. **New job** has a **From a sales order** section listing open
  order lines that still need a job (search by order number, customer, customer PO, part number or description; an order
  that matches shows all its lines, otherwise only matching lines); "Make job" opens the same release form as on the order
  and goes straight to the new job. "Quick job for a repeat order" (the old New job form) stays below. Services
  `releaseAllLines` and `linesToRelease` in `services/sales-orders.ts`. 320 logic + 59 browser tests.
- **Part screen buttons** (branch `so-from-quote`, piece 3 of "start from either end"). An active part (active revision,
  not archived) has **Create quote**, **Create sales order** and **Create stock job** (manufactured parts) and **Create purchase
  order** (any part; purchase order lines already took made parts). Each opens the usual new form with the part named at the
  top: a customer's part offers only that customer; a shop part asks for one. Create quote puts the part on as the first line
  (routing and materials copied; checked before the quote is made, `assertQuotablePart`). Create sales order and Create
  purchase order (choose the supplier) open the new record with the part already picked in its add-line row, ready for
  quantity and price. Create stock job opens "New stock job" with Stock only and the part chosen. 321 logic + 60 browser tests.
- **Part type = how we usually get it** (branch `so-from-quote`, piece 4 of "start from either end"). The part form says
  "Manufactured (usually made in your shop; can also be bought)" / "Purchased (usually bought in …; can also be made)".
  **Made parts can be bought**: purchase order lines take any part (they already did) and receiving puts them into stock at
  the price paid; the part stays Manufactured. **Bought parts can be made**: a purchased part's page offers "Make it in house
  too: add a routing" (`?make=1`), then shows its routing and bill of materials like a made part (always shown once it has
  any); with at least one routing step it gets **Create stock job**, and New job lists it under Stock only ("usually bought").
  A stock job for a purchased part with no routing is refused ("give it a routing first"); finished pieces go into stock at
  the job's actual cost, as for made parts. Purchased parts still never go on quotes, sales orders or customer jobs, and in
  another part's BOM they still count as bought material (their own BOM isn't opened up). A part with a routing or BOM can
  now be switched to Purchased (it keeps them). Not yet: "Buy for this job" on a made component of a job (those are made on
  sub-jobs). 324 logic + 61 browser tests.
- **Supplier screen buttons** (branch `so-from-quote`, piece 5 of "start from either end"). The supplier header has **Create
  PO** (was "New purchase order") and **Receive material**: a screen (`/suppliers/<id>/receive`) listing every open line on
  the supplier's ordered and partly received POs (drafts aren't offered), earliest due first (then PO number), with what was
  ordered, received and is still to come, and who it is for (jobs or stock); each line has the same receive form as on the PO.
  This is the first part of the shop-wide Receiving screen. **Create RFQ** came with RFQs (piece E). 324 logic + 62 browser tests.
- **Part search everywhere** (branch `part-search-everywhere`, owner request). The quote's PART SEARCH window is now one shared
  component (`src/components/part-search.tsx`, `PartSearchButton`; search action `parts/search-actions.ts`; service
  `searchParts` with a purpose: **SELL** = a customer's quote, order or job: their made parts and shop parts; **MAKE** = a stock
  job: made parts and bought parts with a routing; **ANY** = materials, BOM components, POs: every part, filter by type). Every
  part drop-down is gone: **sales orders** (Part search with quantity and unit price; the last row is a typed quick item),
  **job materials** (Part search with qty per piece; last row = typed material), **purchase orders** (Part search with quantity
  and price, blank = the part's cost; last row = **one-off item** with an **"Add to part master"** tick: unticked = a one-time buy
  that isn't stocked and adds nothing to the part master; ticked = asks for a part number and a unit from the list and makes a
  purchased part (cost = the price) with a stocked line; nothing is made if anything is missing), **quote materials** (Part
  search; last row = typed), **BOM components** ("Add component" search; step and note set in the grid), **New job** (Part search
  chooses the part; stock jobs search made parts and bought parts with a routing). The part screen's Create sales order / Create
  purchase order open the record with the search window already open on that part. Service `addOneOffPoLine`. Browser-test
  helper `searchAndAdd`. 326 logic + 63 browser tests.
- **Purchasing and shop floor plan (owner 2026-12-11)**, each to the test site when done: (A) **jobs reserve stock and make
  requirements** (done, below); (B) **barcodes + shop floor scanning + issue material** (below); (C) **PO line buttons**:
  SEARCH JOB REQUIREMENTS (tick several jobs' requirements; one line per part with a portion per job, e.g. 2 + 1 = 3 units of
  4140 for J-100-01 and J-104-01), PART SEARCH and **QUICK PART** (the one-off item, renamed); each line for jobs or stock;
  (D) a **Receiving** screen of its own (menu): search for a PO, or "Create receiver" on a PO; numbered receivers; a partial
  receipt fills the job with the **earliest due date** first; (E) **RFQs** with the same three line buttons, printable,
  RFQ → PO, and the supplier screen's Create RFQ.
- **Barcode plan (owner 2026-12-11, piece B)**: **Code 128** barcodes (any USB scanner, phone cameras too; a phone camera
  scanner can come later in the browser, no app store app needed). **Traveler**: the job's barcode at the top and, on every
  routed step, one barcode with job, step number and work center; the pull ticket's parts with their part and lot/bin
  barcodes so more can be issued. **Shop floor**: operator scans their **badge barcode + PIN** (printable employee badges);
  Start setup / Start production, then scan the step; Stop asks setup **% complete** or good + scrap pieces, scrap asks for a
  reason from a **Scrap reasons** list in Company setup. **Unplanned work**: scan the job barcode, enter step **0**, scan (or
  pick) a work center: a **new step is added** to the end of the job's routing on that work center, marked "added on the
  shop floor". **Work centers** page prints a barcoded list of work centers. Every prompt also offers a drop-down.
  **Part tags** printed from the part screen: part barcode plus lot and bin barcodes. **Issue material** on the shop floor
  screen: scan the job, the part and the lot/bin, enter the quantity.
- **Barcodes, part 1: printing** (branch `barcodes`, piece B of the purchasing and shop floor plan). Code 128 barcodes
  drawn on the server (`src/components/barcode.tsx`, free `bwip-js` library), with the text printed underneath for typing.
  What each barcode says is defined once in `src/lib/barcodes.ts` (`barcodeText`, `parseScan`): job `J-1001-01`, step
  `J-1001-01*20*VF2`, work center `WC*VF2`, badge `EMP*1234`, part `P*BRK-100*B`, lot `LOT*HEAT 5`, bin `BIN*Rack 1`. **Work
  centers have a barcode code** (short, unique per company; blank = made from the name, e.g. HAASVF2, then HAASVF2-2; can be
  typed, e.g. VF2). **Traveler**: the job's barcode under the job number, a Scan column with a barcode on every in-house step
  (outside steps have none), and **Material to pull**: each stocked material's part barcode with the lot and bin barcodes of
  what was issued or is reserved. **Work centers → Print barcode list** (Admin + Office). **Employees → Print badges** (and
  "Print badge" on an employee): name and badge barcode, no pay. **Part screen → Stock → Print part tags**: a tag for the part
  plus one per lot in stock (part, lot/heat and bin barcodes, received date, quantity); "Tag" on a lot prints just that one.
  **Migration** gives existing work centers codes from their names (tested on a practice table; safe to run twice). Scanning on
  the shop floor comes in part 2. 331 logic + 64 browser tests.
- **Barcodes, part 2: scan station, scrap reasons, setup %, step 0** (branch `shop-scan`). The **Shop floor** screen has a
  **scan station** on top: scan the badge (or type the number) and the PIN → **Start setup**, **Start production** or **Stop**
  → scan the step barcode from the traveler (or scan/type the job and pick or type the step; a list of jobs is offered). A
  step barcode whose work center code differs from the step's says where it was scanned. **Step 0 = unplanned work**: then
  scan the work center barcode (or type its code, or pick from the list); a **new step** is added at the end of the routing
  ("Unplanned work (added on the shop floor by Pat Diaz)", marked added on the floor) and the person is clocked on to it
  (qualification checked first; nothing is added if clocking on fails). Steps added on the floor don't change the piece-count
  rules for the planned steps (they don't count as "the step before" and don't make the job short). **Stop** asks
  **Setup % complete** (0–100; 100 = setup done) for setup time, or good + scrap pieces, with a **scrap reason from the
  company's list**; reasons can ask for a note ("Say what happened"). The station clears for the next person after each
  start or stop. **Company settings → Scrap reasons** (Admin): a grid of reasons (name, "Ask for a note", stop using / use
  again; at least one stays in use), starting with Setup piece, Machining error, Material defect, Other (asks for a note).
  The old clock-on cards keep working and use the same Stop fields. The job page's time table shows "setup 60% complete".
  Table `ScrapReasonCode`; `TimeEntry.scrapReasonId`, `scrapReasonName` (name copied), `setupPercent`;
  `JobOperation.addedOnFloor`. **Migration** sets up the four starting reasons for companies with scrap already recorded,
  points old entries at them and sets 100% on setups already marked complete (tested on a scratch database, safe to run
  twice); the old `TimeEntry.scrapReason` column is no longer set (drop in a later release). Logic in
  `services/shop-scan.ts`, `services/scrap-reasons.ts`. 336 logic + 65 browser tests.
- **Barcodes, part 3: issue material on the shop floor** (branch `shop-scan`). The scan station's menu has **Issue
  material**: scan the job (or a step barcode, or type/pick the job) → the job's stocked materials are listed with needed,
  issued and reserved → scan the **part tag** (or type the part number, or tap the material) → scan a **lot or bin** barcode
  (or pick a lot; blank = oldest first; a bin takes its lots oldest first) → quantity (suggests what is still needed) →
  **Issue**. Only material already on the job's materials list can be issued here ("SCR-1 isn't on J-1001's materials. Ask
  the office to add it to the job first."), so the job's plan and cost stay right. Stock held for other jobs is refused as on
  the job page; the job's own reservation is used up. The stock move records the **operator's name** (not the shop PC's
  login) and "Issued at the scan station". Logic in `services/shop-issue.ts`. **Piece B (barcodes) is done.**
  340 logic + 66 browser tests.
- **PO line buttons** (branch `po-line-buttons`, piece C of the purchasing and shop floor plan). Under a draft PO's lines
  (the typed add row is gone) three buttons: **SEARCH JOB REQUIREMENTS** (a window listing every job requirement still to
  buy, with a count on the button: job, customer, item, to buy, in stock, needed by; search any words of job, customer, part
  or description; tick rows or "Tick all shown"; "Add N to this PO"): one line per part, rounded up to whole buy units and
  the minimum order with the extra for stock, each job's share shown on the line ("For J-1001: 60 in"); typed-in material
  and outside services get a line each. **A part already on the draft gets the jobs added to its line**: the line's extra
  for stock is used first, then the line grows (never shrinks). **PART SEARCH** as before (a line for stock; "Buy some of
  this line for a job" under the line puts part of it toward a job). **QUICK PART** (the old one-off row, renamed): what,
  quantity, unit, price, due date, "Add to part master" (+ part number), for a job and how much (blank = all); a failed add
  keeps what was typed. The Job requirements page's "Put on purchase order" works as before and now also joins an existing
  line. Logic in `createPoFromRequirements` (`services/requirements.ts`); screen `purchasing/[id]/po-add-buttons.tsx`.
  Browser-test helper `addQuickPart`. 341 logic + 67 browser tests.
- **Receiving screen** (branch `receiving`, piece D of the purchasing and shop floor plan). **Purchasing → Receiving**
  (Admin + Office): a search box (PO, supplier, item, job, receiver or packing slip; every word must match), **Waiting to
  arrive** (ordered and partly received POs with something still to come, earliest due first: supplier, due, first job due,
  which jobs, what is still to come, **Create receiver**) and **Receivers** (newest first). **Create receiver** (also on an
  ordered PO's header) opens a form for one delivery: date received (today by default; not in the future; an earlier date
  is kept on the lots), the supplier's **packing slip number**, notes, then every open line with ordered, still to come,
  who it is for (jobs with due dates, stock), **Received now** (blank = didn't come; "Fill in everything still to come"),
  lot/heat number, bin, cert note (stocked lines) and price if changed. **Save receiver** books everything on one numbered
  receiver **RCV-1001…** or nothing if a line is wrong, and opens the receiver: header (PO, supplier, date and who,
  packing slip, notes) and the lines with lot, bin, cert and **where each went** ("J-1002: 60 in · J-1001: 20 in", "Stock:
  10 in"). **A partial delivery fills the job with the earliest due date first** (was: the order the jobs were added to the
  line); the PO lists a line's jobs in that order. Receiving one line from the PO page or the supplier's Receive material
  screen also makes a receiver; PO receipts link to their receiver and show the bin and where it went. Table `Receiver`,
  `PoReceipt.receiverId` and `distribution` (no data conversion: receipts made before this have no receiver). Logic in
  `receiveDelivery` (`services/purchasing.ts`) and `services/receiving.ts`. 345 logic + 68 browser tests.
- **RFQs** (branch `rfqs`, piece E of the purchasing and shop floor plan). **Purchasing → RFQs** (Admin + Office): requests
  for quote RFQ-1001… per company, Draft → **Mark as sent** → Closed (every line on a PO) or Cancelled; "Back to draft" while
  sent. **New RFQ** (also **Create RFQ** on a supplier's screen, which fills in that supplier): first supplier, respond-by date,
  notes printed on the RFQ. **Suppliers asked**: as many as wanted ("Ask another supplier"; removing one clears its prices).
  **Lines** (draft only), with the same three buttons as POs: **SEARCH JOB REQUIREMENTS** (one line per part, rounded up to
  whole buy units and the minimum order, each job's share kept; a requirement already on an open RFQ shows "On RFQ-…"), **PART
  SEARCH** and **QUICK PART** (typed item, e.g. an outside service); quantity and a note for the supplier typed in place.
  **Print RFQ** per supplier (letterhead, "Attn:", respond-by, items with quantity, blank columns for their price and lead
  time, notes, footer; save as PDF to email). Once sent, **Enter replies** per supplier (price per unit, lead time in days,
  note; blank = no quote) and **Compare prices** (lowest in bold); each line is ordered from the lowest price (then shortest
  lead time) unless "Order from" picks another supplier. **Create purchase orders** makes one draft PO per supplier ("From
  RFQ-1001") with the jobs' portions on its lines; the RFQ header lists the POs and the RFQ closes when every line is on one.
  Taking a line off that PO (or cancelling the PO) reopens the RFQ. Tables `Rfq`, `RfqSupplier`, `RfqLine`,
  `RfqLineRequirement`, `RfqQuote` (no data conversion). Logic in `services/rfqs.ts`; the requirement search window is shared
  with POs (`src/components/requirement-search.tsx`). **Piece E done: the purchasing and shop floor plan (A–E) is finished.**
  Not yet: emailing RFQs from the app. 348 logic + 69 browser tests. (Reworked to one supplier per RFQ, below.)
- **RFQs from the estimating screens** (branch `rfq-estimating`, owner: "go ahead with RFQs from the estimating screens").
  On a **draft quote**, every **material** row and **outside-service** row has **Ask for prices**: a window with the item, the
  **quantity to ask for** (suggested for the quote's largest quantity: a part in its buy unit, rounded up to whole buy units
  and the minimum order, e.g. 600 in of bar → 5 bars; a typed material in its unit; a service per piece), **Put it on** a new
  RFQ (with a respond-by date) or a draft one, a **note for the supplier** ("For quote Q-1001: 10, 100 pcs"), and the
  **suppliers to tick** (as many as wanted; a find box when there are many). "Open RFQ-…" goes to it; the RFQ is then printed,
  sent and replies entered as usual. The quote row shows its RFQs: "RFQ-1001 · sent · 1 of 2 priced · $79.2/bar Valley
  Metals = $0.55/in, 3 days" and **Use $0.55**, which puts the chosen price (the supplier picked under "Order from", else the
  lowest) on the quote: a material's unit cost per stock unit (price ÷ stock units per buy unit, 4 decimals) or an outside
  service's cost per piece with the supplier as its vendor (lot charge kept). The RFQ page shows "Quote Q-1001 (material)"
  for such lines and a **Use on Q-1001** button in Compare prices. **Lines asked for a quote are never ordered** ("Create
  purchase orders" skips them and isn't offered when every line is one); such RFQs are finished with **Close RFQ** (sent
  RFQs; **Reopen** puts it back). Only draft quotes can ask or take a price. Columns `RfqLine.quoteId` (linked to the quote),
  `quoteMaterialId`, `quoteOutsideId` (plain ids: a removed quote row just loses the link; no data conversion). Logic in
  `services/rfqs.ts` (`quoteRowForRfq`, `askSuppliersFromQuote`, `rfqsForQuote`, `usePriceOnQuote`); screen
  `quotes/[id]/ask-prices.tsx`. Also fixed: a quote's unit cost, cost per piece and vendor boxes now show a value changed
  from elsewhere without reloading the page. 350 logic + 70 browser tests.
- **Differs from part master + Update part master from this quote** (branch `quote-to-part-master`, the last item of the
  quote plan). Each quote line made from a part compares its own copy with the part as it is now and shows **"Differs from
  part master (N changes)"** (click to see them): routing step by step in order ("Step 20 (Mill): setup 1 → 1.5 h", "Step 30
  added: Mill: Drill", "Step 40 removed: …", outside vendor, cost per piece, lot charge) and, for lines with a materials list,
  top-level materials ("BAR — Bar: 6 → 6.5 in per piece", "Added: …", "Removed: …"; unit cost isn't compared). Changes that
  **stay on the quote only** are listed apart: typed-in materials (not parts) and materials inside sub-assemblies (change that
  sub-assembly itself). On a **won** quote the list has **Update part master from this quote**: new revision (the next free
  one suggested: B after A, 3 after 2, A after none) and "What changed" ("From quote Q-1001"); it makes a **draft revision**
  (a copy of the active one, then the quote's routing replaces its routing, the quote's top-level parts set its BOM
  quantities, are added, or removed when the quote dropped them; sub-assemblies stay; materials linked to a step keep the
  step with the same number) and opens it for review and "Make active". The line then shows "Sent to the part master as
  VB-1 Rev B (draft)" and can't be sent again. Column `QuoteLine.sentToPartId` (no data conversion). Logic in
  `services/quote-part-master.ts`; screen `quotes/[id]/part-master-note.tsx`. 352 logic + 71 browser tests.
- **Jobs reserve stock and make requirements** (branch `job-reserve`, piece A of the purchasing plan; owner: "Reserve it").
  When a job is made (any way: New job, Create jobs, sales order release, stock job, sub-jobs) and when a material or an
  outside-service step is added to an open job, the job **checks stock**: each bought-in material still needed is
  **reserved** from what is free (on hand less what other open, in-progress or complete jobs hold); the stock stays on the
  shelf but other jobs can't take it. What isn't free becomes a **job requirement** ("Not in stock when the job was made");
  typed-in material always does ("Typed-in material to buy"); every **outside-service step** becomes a requirement ("Step 20:
  Heat treat (Heat Co)", quantity = the job's make quantity, unit ea), bought on a PO at the step's cost per piece plus its
  lot charge spread over the job. Removing the step withdraws its open request. **Pulling** (pull screen, "Issue" on the job,
  backflush) takes the job's own reserved stock first plus whatever other jobs don't hold, and uses up the reservation;
  issuing by hand more than is free is refused ("Only 80 in is free: 60 of the 140 on hand is held for other jobs.");
  backflush takes what is free and shows any shortfall. Cancelled, shipped and closed jobs let go of what they held.
  **Screens**: job materials show "Reserved: 60 in"; the pull screen has a Reserved column and pulls the reserved stock by
  default; the pull ticket shows "60 in reserved, to pull:" with lot and bin, oldest first; the part's Stock section and the
  Inventory list show **Reserved for jobs** and **Available**. Columns `JobMaterial.reserved`, `JobRequirement.jobOperationId`
  (no data conversion: jobs made before this hold nothing until their materials are pulled or bought as before). Logic in
  `services/job-reserve.ts`. 327 logic + 63 browser tests.
- **Quotes vs engineering (owner 2026-12-11, "Quote copy + send back")**: a quote line holds its **own editable copy** of
  the part's routing, outside services and materials; editing it never changes the part master. A changed line shows
  "differs from part master". After a quote is won, **"Update part master from this quote"** makes a new **draft
  revision** with the quote's routing and materials, for review and "Make active". Jobs are built from the quote.
- **Product class** (branch `product-class`, on the test site, owner 2026-12-11, "Company list"; replaces Material on parts). **Setup →
  Product classes** (Admin + Office): a grid of classes (name, description, how many parts use it, linked to the parts list),
  typed in place, last row adds one, "Stop using" / "Use again" (names unique ignoring upper/lower case). Each **part** picks
  one ("Product class" on the part form, where Material was; "No class" allowed); a switched-off class stays on the parts that
  have it but isn't offered for others; a new revision keeps its class. The part page shows it next to the type and customer.
  **Parts list**: Product class column (sort, filter, group by) and a "All product classes" filter next to the type filter
  (`/parts?class=…`). **Jobs list**: Product class column; the job page and traveler show the class where Material was.
  **Quotes list**: Product class column (the classes of the quote's parts). The quote screen shows the class under each part;
  the printed quote no longer prints the old material text. The old Material text stays in the records (`Part.material`, not
  shown or editable; not converted, since material isn't a class). Table `ProductClass`, `Part.productClassId` (no data
  conversion). Logic in `services/product-classes.ts`. 308 logic + 56 browser tests.
- **Work center and estimating plan (owner 2026-12-11, "go with your recommendations on all four")**, in this order,
  each to the test site when done: (1) alternates per machine (done, above); (2) **availability calendar** (done, above): a company
  calendar (hours per weekday + holidays/shutdowns), each work center uses it unless its own weekly hours or specific
  dates are changed; each work center is **Finite** or **Infinite** for scheduling; (3) **billing rates** (done, above): rate names
  defined once for the company (e.g. Standard, Rush, Best customer; renamable), a price per name on each work center;
  a quote picks a rate, a line can override it; (4) **pricing worksheet** per quote: method **Billing rate** or **Cost +
  markup**; rows labor, burden, machine and overhead, material, outside services, each with its own cost, % and price;
  shows **suggested selling price** and **profit $** live. Cost + markup uses a **markup %** per row (added on cost);
  Billing rate prices labor from the chosen rate and uses a **profit %** (share of the price) on material and outside
  services; every row shows its profit. Labor cost for estimating = a **standard labor cost per hour** on each work
  center (burden its own row). Then the rest of the receiving/issuing request: "Receiving" and "Issue Material" menu
  screens, with per-user permission so chosen Shop Floor users can use them.
- **Next pieces (owner: "go with your recommendations and that order", 2026-12-11)**: (1) miscellaneous charges (done,
  above); (2) **build to order + stock on one job** (done, above): job has "For the order" + "For stock" quantities, make quantity =
  both; releasing an order line suggests a stock quantity from the part's standard make (lot) qty and reorder point
  (editable); stock-only jobs (no customer order) allowed; on finishing the last step, good pieces fill the order first,
  the rest (including any over-run) go into stock at the job's actual cost per piece (Standard-cost companies: the
  standard, with the variance recorded); fewer made = less to stock; undoing the step reverses it while the stock is
  unused; part records only; on assemblies the stock quantity is on the main job; (3) pricing worksheet; (4) RFQs;
  (5) Receiving / Issue Material screens. **Owner 2026-12-11: the record screen redesign (header + editable line grid) goes
  first, before the worksheet**, starting with purchase orders, then sales orders, quotes, jobs, parts, shipments.
- **RFQs to suppliers (owner request 2026-12-11, "eventually"; after the worksheet)**: an RFQ area under Purchasing, also
  reachable while estimating when choosing material (e.g. bar stock) or an outside service (e.g. heat treat); choose how
  many suppliers to ask; a print/send RFQ button; a printable RFQ form.
- **Piece 5 plan (owner answers 2026-12-11)**, each to the test site when done: (5a) the
  customer shortcuts above; (5b) BOM lines linked to the routing step that uses them, and a
  per-part choice: issue by hand or backflush (use up automatically when that step completes);
  (5c) inventory with a company choice of valuation (average, FIFO or standard cost) and
  lot/heat numbers with cert notes on every receipt; (5d) suppliers + purchase orders with
  partial receiving; (5e) issuing to jobs (by hand or backflush, recording the lot) and actual
  material cost on jobs.
- **Database clean-up** (branch `db-cleanup`, owner: "the strength of the database structure is paramount" for the headless
  ERP / MCP plan). **Removed** what nothing uses any more: the `WorkCenterGroup` table and `WorkCenter.groupId` (replaced by
  alternates), `QuoteLine.markupPercent` and `Company.defaultMarkupPercent` (replaced by the worksheet's markups),
  `Supplier.contactName` (replaced by supplier contacts), `TimeEntry.scrapReason` and its list of values (replaced by the
  company's scrap reasons), and the customer's old **shipping address** columns (replaced by locations; New customer's shipping
  address now goes only onto the first location, and a customer whose default location has no address ships to the billing
  address). Safe to do now because the live site is still on version 1: none of these ever reached it. **Before removing**, the
  migration keeps everything they held: old scrap entries get the reason's name, every customer has a default location with
  its address (made from the shipping address, else billing, where missing or blank), every supplier's old contact is a
  contact. **Real links** instead of loose ids: `QuoteLine.sentToPartId` → the part, `TimeEntry.scrapReasonId` → the scrap
  reason, `TimeEntry.rateClassId` → the pay class (any that pointed at nothing were cleared first). **Indexes on every link**
  (40 added; Postgres doesn't index links by itself, so looking up a customer's quotes or a part's job materials would slow
  down as data grows). Tested on a scratch database with old-style data, run twice. New test
  `tests/unit/schema-structure.test.ts` checks the schema itself on every run: every table but `Company` and `User` carries the
  company; every link between company records includes the company; every linked-to table can be found by company + id; every
  link has an index; no …Id column is a loose id, except three on a short, explained list (`RecordImage.recordId`, which points
  at several kinds of record; `RfqLine.quoteMaterialId` / `quoteOutsideId`, whose quote rows can be removed). 357 logic +
  71 browser tests.
- **Database rules** (branch `db-rules`, owner: "copy material into notes, then add the database rules"). **Part material**: the
  old hidden Material text now starts the part's notes ("Material: 4140 steel", then any notes it had) and the column is gone.
  **The database itself now refuses bad data**, whatever writes it (a bug today, the API or an AI agent later): **126 value
  rules**: no negative quantities, prices, costs, rates, hours or markups; conversions (stock units per buy unit) and quantities
  per piece above zero; calendar hours 0–24; setup % 0–100; record numbers above zero; customer, supplier, work center and
  employee names and part numbers not blank. **"Only one" rules**: one default location per customer, one primary contact per
  customer and per supplier, one Standard billing rate per company, one active revision per part number, and part number +
  revision unique ignoring upper/lower case, including shop parts (until now the app alone kept these). Before adding them, the
  migration fixes any doubles (keeps the oldest default/primary/Standard, the newest active revision). A value rule that older
  rows break doesn't stop the release: it applies to new and changed rows at once and is reported, so those rows can be fixed
  (checked: none on the development data; tested on a scratch database with planted bad rows, run twice). Rules are named
  `<Table>_<column>_rule`; Prisma doesn't manage them (they live in the migration `db_rules`), and `prisma migrate diff` leaves
  them alone. New test `tests/unit/database-rules.test.ts` writes bad data straight to the database and expects it refused,
  and checks every rule was checked against existing rows. Also (owner): the part screen's Create quote / sales order / stock
  job / purchase order buttons, the supplier's Create RFQ and Receive material, and the customer's New sales order and New job
  are now **yellow** like the main buttons (Archive/Restore stay white). Owner: keep reorder point and standard make quantity on
  every part (made shop parts are kept in stock; bought parts can be made). 361 logic + 71 browser tests.
- **RFQs: one supplier each, compare, accept** (branch `rfq-single-supplier`, owner 2026-12-12: "each RFQ record needs to be unique
  to a single supplier … a screen layout … like the PO screen … enter their pricing and delivery time … a screen to analyze RFQs
  … a button to select a RFQ … creates a PO and takes us to the PO record … marking it as won or accepted"). Each **RFQ goes to
  one supplier**. Asking several suppliers makes an RFQ each (RFQ-1001, RFQ-1002…) linked as one **request** with the same
  lines; **Ask another supplier** on an RFQ makes another linked RFQ (copies the lines and jobs' portions, respond-by and
  notes; a supplier already asked in the request is refused). **RFQ screen** in the PO layout: header card (supplier with
  contact, changeable on a draft; respond by; sent; total and how many lines are priced, longest lead time; accepted/not
  chosen date and who; purchase order; the other RFQs of the request; notes), then the **line grid**: quantity and note for the
  supplier on drafts, **price per unit and lead time (days)** typed on each line on drafts and sent RFQs (blank = no quote),
  line total, who it is for, the supplier's note once sent. Buttons: **Accept this RFQ**, **Compare N suppliers**, Print RFQ
  (one copy, to its supplier), Ask another supplier, Mark as sent / Back to draft / Close / Reopen / Cancel. **Compare screen**
  (`/rfqs/<id>/compare`): the request's RFQs side by side (cancelled left out), one row per item (matched by the quote row it
  prices, else part or typed item and unit), price, total and lead time per supplier with the **lowest price and shortest lead
  time in bold**, totals per supplier (the lowest in bold among those who priced every line), "Use on Q-…" for estimating rows,
  and **Accept this RFQ** under each open RFQ. **Accepting** makes one draft PO to that supplier for its priced lines not yet
  on a PO, with the jobs' portions, and opens it; lines asked for a quote put their price on that quote instead (draft quotes
  only; then the quote opens if no PO was made); the RFQ becomes **Accepted** (date and who) and the request's other draft and
  sent RFQs **Not chosen**. Lines with no price are left off. Reopen works on Closed, Not chosen and Accepted RFQs (Accepted
  only once nothing is on a live PO). The RFQs list shows supplier, priced lines, total, longest lead and how many suppliers
  the request asked; each **supplier page** lists its RFQs with "Accepted N · not chosen N". **Estimating**: "Ask for prices"
  makes an RFQ per ticked supplier (or adds the row to every draft RFQ of a request, and new suppliers get their own RFQ); the
  quote row shows the request ("RFQ-1001, RFQ-1002 · sent · 1 of 2 priced") and its best price: the accepted RFQ's, else the
  lowest. **Migration** (two parts: new statuses, then the split): each old RFQ with several suppliers became one RFQ per
  supplier (the first supplier asked keeps the number, the others get the next numbers), linked as one request, each with its
  own prices and lead times and its jobs' portions; a line already on a PO stays with the supplier that PO went to; closed RFQs
  whose lines went onto a PO became Accepted and the others of the request Not chosen (tested on a scratch database with
  old-style data, run twice). Tables `RfqRequest`; `Rfq.requestId`, `supplierId`, `decidedAt`, `decidedByName`;
  `RfqLine.unitPrice`, `leadDays`, `replyNote`; statuses `ACCEPTED`, `NOT_CHOSEN`; `RfqSupplier`, `RfqQuote` and the line's
  "order from" choice are gone. New database rules: price and lead time not negative; an RFQ past draft has a supplier. Logic in
  `services/rfqs.ts` (`askAnotherSupplier`, `acceptRfq`, `compareRequest`); screens `rfqs/[id]/page.tsx`, `rfqs/[id]/compare`.
  361 logic + 71 browser tests.
- **"Material", not "component"** (branch `material-wording`, owner 2026-12-12: "I do not believe the word component should be
  used"). Every screen and message now says **material** for what goes into a part's bill of materials: the BOM grid's
  "Material" column, **Add material** (the same button name as on quotes and jobs), "No materials.", "Material added.", the
  part search's "Materials" count, and the server's messages ("Choose a material.", "That material is already on the list…").
  Code names (`componentPartId` and the like) are unchanged; only words people see changed. 361 logic + 71 browser tests.
- **Job materials made clear** (branch `job-materials-status`, owner 2026-12-12: "clearer on how to … automatically allocate any
  available stock … how to add additional materials … which … have been put on allocation, which are still open job
  requirements that need to be purchased, which … have been purchased and … purchased and received"). The job's Materials
  section has a yellow **Reserve stock & request the rest** button (with the number of lines needing it): reserves free stock
  for every material not yet covered, moves requests that aren't on a PO or RFQ yet onto stock that has come in since (the
  request shrinks or closes), and asks Purchasing for the rest; pressing it again changes nothing. A new **Status** column shows
  per line a headline (**Needs action** red, **To buy** orange, **On order** amber, **Ready to issue** blue, **All issued** green)
  and every quantity that applies: Not covered, Reserved, To buy (requirements), On order (PO links), Received (PO links),
  Issued. A **summary** above the grid counts lines per headline, with what each means. Under the grid, **Part search** and
  **Quick material** (typed in; replaces the old last row) add materials any time until the job ships. "Check stock & pull
  material" is now a white button next to it. Shop Floor sees the status (without Purchasing links) but not the button. Logic in
  `services/job-material-status.ts` (`jobMaterialStatus`, `reserveAndRequest`); screens `jobs/[id]/material-status.tsx`,
  `job-materials.tsx`. 366 logic + 72 browser tests.
- **Record screens consistent: jump bar, grid tools, buttons** (branch `record-screens-consistent`, owner 2026-12-12: "a consistent look
  between each screen including navigation, grid layout including sorting, filtering, grouping as well as the location and color of
  buttons"). Every record screen (customer, supplier, work center, employee, part, quote, sales order, job, PO, RFQ, receiver,
  shipment) uses the shared header card, with the title on the left and its buttons top-right (yellow = create or the main step,
  white = secondary, red text = remove, cancel or void; one size everywhere). Under the header a **jump bar** ("Jump to: Top ·
  Details · Revisions · Routing …") stays at the top while scrolling; it lists the screen's sections by itself (`data-jump` on each
  section; `RecordSection` does it), so new screens get it too. **Every line grid** inside a record (PO, sales order, quote, RFQ,
  receiver and shipment lines; job and part routing; job materials; BOM; contacts, locations, billing rates, alternates, the
  supplier's POs and RFQs, scrap reasons, product classes) now sorts by clicking a column title (again to reverse, a third time back
  to the record's own order), has **Find in these lines** (every word must match) and **Group by** a column (collapsible groups with
  counts), remembered per kind of grid in the browser, with Reset; typing in the cells still saves as before. Each line gives its
  values (`EditableRow values`); rows without values (a fixed first row, the add row) keep their place. **Part screen tightened**:
  its Create quote / sales order / stock job / purchase order buttons moved up beside Archive, and the part's details form is its
  own "Details" section under the header. Components `src/components/jump-bar.tsx`, `LineGrid` in `line-grid.tsx`.
  366 logic + 73 browser tests.
- **Job costing: costs land when they happen** (branch `job-costing-timing`, owner 2026-12-12: "applying costs to the job at the
  appropriate times by industry standards … material allocations, the purchasing and receiving of materials and subcontracted work and
  finally labor entry"). Checked and fixed, all in one place (`services/job-actuals.ts`, used by the job page, the job cost summary
  and the value of pieces finished into stock): **reserved stock** is still inventory, no cost; **material** costs the job when it is
  **issued** (by hand, pulled, backflushed, scanned; returns take it off) or, bought for the job, when it is **received** at the price
  paid; **outside services** cost the job when their **PO line is received**, at the price paid (before, the planned cost counted as
  actual from day one, and a received service was counted again as material: fixed); **labor and machine** cost the job when a time
  entry is **stopped** (unchanged). **Committed** (sent POs for the job not yet received, material and outside services) is a new
  column on the job cost summary and per outside step ("on order: $76.00"); drafts are not commitments. An outside step under way or
  done with nothing received or ordered is flagged ("no actual cost yet"). The full-cycle story test now buys and receives the outside
  service on the PO and checks its cost to the cent. 369 logic + 73 browser tests.
- Not yet: overtime is not decided automatically (entries use the first pay class, Regular; Admin/Office correct
  it); no clock-in/out for the whole shift (time is per job step); Shop Floor can't receive POs; POs can't be
  voided after receiving; outside-service vendors are still text, not suppliers;
  quotes still copy
  only the part's own top-level routing (sub-assembly labor is added by hand on the quote).
- Shipping gaps to revisit: company address/logo on the packing slip (same company
  settings page as quotes); shipping can't be done by Shop Floor users; no shipping labels
  or carrier integration; no invoice from a shipment yet (invoicing is Phase 4).
- Quote gaps to revisit: company address/logo on the printout (needs a company settings
  page); emailing quotes; copying a quote; default markup is a fixed 25%.
- Phase 0 merged to `main` and deployed on Render (2026-12-10):
  https://job-shop-erp.onrender.com (web service + Postgres both reported "success").
  Owner's click-through check of the live site passed. Note: Claude's cloud session
  cannot reach render.com/onrender.com; deploy results are visible via GitHub deployments
  (`gh api repos/jphillipps2112/DEV/deployments`).
- Known limits, planned for later: no password reset or email invitations yet (needs an
  email service); no login rate limiting yet (add before launch); a user belongs to one
  company in practice (no company switcher). Postgres row-level security was planned before launch for
  the shared database; with one database per customer it is no longer required (decide in the platform
  piece whether to keep it as an extra lock while any shared database remains).
- Housekeeping: a test branch `claude-push-test` exists and is currently GitHub's default branch.
  Owner to switch the default to `main` (Settings → General → Default branch), then delete
  `claude-push-test`.

## QuickBooks Online notes (for Phase 4, with invoicing; owner asked 2026-12-11)

Each customer company connects **its own** QuickBooks Online company. Nothing is built yet. When it is:
- **One Intuit app** (WorkingMan's), connected per customer with OAuth; each customer's access/refresh tokens are stored
  encrypted **in that customer's database**. The control database maps QuickBooks' company id (realmId) to the customer
  database, so incoming webhooks find the right one.
- QuickBooks requires **DisplayName to be unique across customers, suppliers and employees**; plan name clashes.
- Invoice lines must equal quantity × price **to the cent** (our exact decimals already do this).
- Store the QuickBooks id and "synced at" on each synced record, so nothing is posted twice; a **sync errors screen**
  shows what failed and lets the office retry. Respect the QuickBooks **closing date** (no changes to closed periods).
- Intuit App Partner Program: writing to QuickBooks (Core) is free; reading (CorePlus) is metered, so use **webhooks,
  not polling**. Intuit reviews the app before it can go live. The owner needs an Intuit developer account.
- This cloud session can't reach Intuit's servers yet (network allow-list).

## Open decisions

- **QuickBooks Online (Phase 4):** (1) which system is the master for each kind of record (customers, suppliers,
  items, invoices, payments); (2) inventory kept only in WorkingMan, sent to QuickBooks as non-inventory items
  (suggested); (3) QuickBooks calculates sales tax (suggested); (4) who numbers invoices, WorkingMan or QuickBooks.

- **Database hosting for one database per customer:** how many customer databases share a server, which
  provider/plan, backup schedule and retention, and whether any customer can buy a server of their own.
  Claude to bring options with monthly costs at the start of the platform piece.

- **Headless ERP / AI agents (owner idea 2026-12-11, to plan with the platform piece):** customers build their own screens
  with an AI agent of their choice and read (later write) WorkingMan data through an **API plus an MCP server**. Claude's
  proposal, not yet approved: agents go only through the same service functions as the screens (never the database);
  read-only first, then safe writes (draft quotes, requirements, receipts) with every agent change logged; keys per user
  made by the company's Admin (read-only or read-write, the user's role, pay rates Admin-only, revocable, rate-limited);
  the key picks the customer's database. Watch for confident AI mistakes and instructions hidden in data. Possibly a
  higher-priced plan. Meanwhile keep all business rules in `src/server/services/` so the API can reuse them.

- **Footer discount.** Shops that keep the "is a WorkingMan Shop" footer on printed forms
  will get a subscription discount (amount and terms to decide with Stripe billing, Phase 3).

## Decision log

| Date | Decision |
|------|----------|
| 2026-12-10 | First version = Quote → Job → Ship core loop. |
| 2026-12-10 | Owner has industry experience, no pilot shop yet; recruiting one is a Phase 2 goal. |
| 2026-12-10 | Team = owner + Claude; choose mainstream tools so developers can be hired later. |
| 2026-12-10 | Accounting integration target = QuickBooks Online (not in v1). |
| 2026-12-10 | Stack: TypeScript, Next.js, PostgreSQL + Prisma, Tailwind, Vitest/Playwright. |
| 2026-12-10 | Versions: Next.js 16 (Cache Components on), Prisma 7.10 (stable; 8.x was only a release candidate). |
| 2026-12-10 | Auth built on the Next.js guide's pattern rather than an auth library, to keep full control of the company/role model. |
| 2026-12-10 | ~~Tenant isolation enforced in code by `tenantDb`; Postgres row-level security added before launch.~~ Replaced 2026-12-11: one database per customer. |
| 2026-12-10 | Hosting: Render (app + Postgres on one bill). |
| 2026-12-10 | Work centers carry one all-in hourly "shop rate" (labor + machine + overhead) for quoting; separate setup/labor rates can come later if pilots need them. |
| 2026-12-10 | Customers/contacts: Admin + Office. Work centers: Admin edits, Office views. Shop Floor: neither. |
| 2026-12-10 | ~~Every part belongs to a customer~~ — replaced below. |
| 2026-12-10 | Each part revision is its own record, so quotes/jobs keep the revision they were made to. |
| 2026-12-10 | Quote pricing: setup once per order, run × qty, material × qty, outside (per piece × qty + lot charge); markup on cost; unit price rounded half-up to the cent; total = unit × qty. |
| 2026-12-10 | Work-center rates are copied onto quote steps when added; sent quotes are locked. |
| 2026-12-10 | Quote PDF = printable page saved via the browser (no PDF library yet). |
| 2026-12-10 | One job per part per order; a quote line becomes a job when the quote is won. Job price is copied at creation. |
| 2026-12-10 | Shop Floor sees jobs and travelers without prices; Admin + Office create and change jobs. |
| 2026-12-10 | Job traveler = printable page (same approach as the quote PDF). |
| 2026-12-10 | Shop floor tracking: everyone in the company can start/complete steps; job status is set by its steps, not by hand. Steps can be worked out of order (only flagged as "waiting"). Completing with fewer good pieces than ordered is allowed. |
| 2026-12-10 | The name of whoever finished a step is copied onto the step, so it stays if the user is later removed. |
| 2026-12-10 | Shipping: one customer per shipment, several jobs per shipment, partial shipments; job is Shipped when fully shipped or a line is marked final; over-shipping allowed; shipments are voided, never deleted. |
| 2026-12-10 | Ship-to address is copied onto each shipment so old packing slips never change. Packing slips carry no prices. |
| 2026-12-10 | Admin + Office create/void shipments; Shop Floor can view shipments and print packing slips. |
| 2026-12-10 | Dashboard money figures: open order value = unshipped pieces × agreed job price; shipped this month = shipped pieces × job price by ship date (calendar month, UTC). Shop Floor sees no money. |
| 2026-12-10 | Test site on Render (~$13/month, owner approved), deployed from the `staging` branch, separate database. |
| 2026-12-10 | Owner OK: finished, tested work goes onto the test site (`staging`) without asking; the live site (`main`) still needs the owner's OK. |
| 2026-12-10 | Product name: **WorkingMan ERP**. Tagline: "Spend Less on Software. Invest More in Your People." Website: www.workingmanerp.com. Colors: Charcoal, Safety Yellow, Steel Gray, Off White. |
| 2026-12-10 | Printed forms can carry a "<company> is a WorkingMan Shop. www.workingmanerp.com" footer, switched in Company settings; shops that keep it will get a subscription discount (marketing). |
| 2026-12-10 | Parts are **Purchased** or **Manufactured**. Customer is optional: purchased parts and the shop's own parts have none; manufactured parts may belong to one customer. Quotes/jobs accept a part with no customer or the same customer. |
| 2026-12-10 | Part quantities: buy unit with a conversion to the stock unit; minimum order qty (purchased), standard make/lot qty (manufactured), reorder point (stock units). Exact decimals. |
| 2026-12-10 | Assembly jobs: owner chooses per job between one job for everything or a parent job with sub-jobs numbered J-1001-01, J-1001-02, … (parent keeps J-1001). |
| 2026-12-10 | Inventory and purchasing come right after the parts/BOM/assembly work. |
| 2026-12-11 | BOM quantities are per one parent, in the component's stock unit (exact, up to 6 decimals). Any active part can be a component; customer ownership is not checked between assembly and component. Material cost rolls up purchased parts only (labor roll-up comes with quoting from the routing). |
| 2026-12-11 | Quotes and jobs can be for a part record or a freeform item; freeform items can later be saved as parts (their steps become the routing). Owner asked for creating freeform and new parts (with BOM and routing) from quotes and jobs. |
| 2026-12-11 | Adding a part to a quote copies its routing (today's work-center rates) and BOM material cost by default; a job for a part copies its routing as steps. Later routing/BOM changes never alter existing quotes or jobs. |
| 2026-12-11 | Assembly jobs: choice per job/quote line (default one job). Sub-jobs share the main job's number with -01, -02… in depth-first BOM order, have no price, ship only through the main job, and follow its cancel/reopen. Planned job cost uses the rate copied onto each step. |
| 2026-12-11 | On a one-job assembly, a component's run time and outside cost per piece are multiplied by how many go into one assembly (setup and lot charges stay once). |
| 2026-12-11 | Owner: be able to start at tables (customers, parts) or at transactions (quotes, jobs) and create the other from there. |
| 2026-12-11 | Inventory: valuation method is the shop's choice (average, FIFO or standard); lot/heat numbers tracked; per part, material is issued by hand or backflushed at the routing step its BOM line is linked to. |
| 2026-12-11 | Material bought on a PO for a job is charged to the job at the price paid (not the average). Backflush takes what's on hand and shows any shortfall instead of stopping the operator. Anyone in the company can issue/return material. |
| 2026-12-11 | Labor costing: employees are separate from logins and sign in at a shared shop tablet with badge number + PIN; only Admins see pay rates; work centers keep the all-in rate for quotes and gain a machine + overhead rate for actual cost (actual = hours × pay × pay-class multiplier × (1 + burden) + hours × machine rate). Pay classes are multipliers (Regular ×1, Overtime ×1.5, Double time ×2 to start). Alternates are work center groups, not machine-to-machine pairs. Employees list which work centers they may run. |
| 2026-12-11 | Sales orders sit above jobs: a customer's PO is a sales order with lines; lines are released to one or more jobs. Won quotes become sales orders (jobs optional at the same time); New job is a shortcut that writes a one-line order. Late is measured against the promise date. Existing jobs get orders by customer + PO. Shipping by order line comes next; then time tracking. |
| 2026-12-11 | A job step may only move to an alternate work center (same group); the planned rate follows the machine. The scheduling board will use the same rule. |
| 2026-12-11 | One PO line can buy for several jobs and for stock. Receiving fills the jobs' portions first (oldest first), straight to the job at the price paid; the rest goes to stock. Job requirements are bought from Purchasing; PO quantities round up to whole buy units and the minimum order, extra to stock. |
| 2026-12-11 | Owner: alternates are per machine, not groups ("Lathe 2 is an alternate for Lathe 1"), and each work center chooses whether its work moves to alternates automatically or manually. Owner: one direction only (Lathe 2 an alternate for Lathe 1 does not make Lathe 1 one for Lathe 2; add both if wanted). Replaces the groups decision above. |
| 2026-12-11 | Pulling material for a job takes it out of stock by default (oldest lot first); per line the user can buy it instead (job requirement) or leave it; stock shortfalls become requirements. Pull tickets list lot, bin and quantity per material, without prices, for everyone. |
| 2026-12-11 | Top menu follows quote to cash (Sales → Engineering → Purchasing → Production → Inventory → Shipping, then Setup). List tables sort, filter and group (pivot style) in the browser, remembered per user's browser; totals are exact. |
| 2026-12-11 | Pictures on customers, suppliers, parts, employees and work centers: small on screen, click to enlarge, click to shrink; stored in the database (no paid file service yet), resized on upload. A new part revision copies the picture. |
| 2026-12-11 | Part revisions: **one active revision at a time** per part number. Each revision keeps its own BOM and routing; old revisions stay viewable but read-only. Only the active revision goes on new quotes, sales orders and jobs; the BOM and routing follow the part onto them. |
| 2026-12-11 | Labor is recorded only on the shop floor screen (not the job page). Operators choose Setup or Production. Owner said yes to five shop floor rules: (1) on stopping setup the operator ticks "Setup 100% complete" or leaves it to finish later; production can't start until setup is done, unless the step has no planned setup; (2) each entry records good and scrap pieces; scrap needs a reason (setup piece, machining error, material defect, other + note); a quality non-conformance / corrective action section comes later; (3) the first step may go over the job quantity after a "you're over by X" confirmation; later steps can't report more good pieces than came out of the step before; (4) a step can be completed short; the next step then expects the lower count and the job shows a red "Short X pcs" flag; (5) only Admin and Office can undo a finished step or correct a time entry. |
| 2026-12-11 | Time tracking (built while the owner slept, from the rules already approved): time entries are per job step and per employee, identified by badge + PIN at the tablet; managers can stop someone's entry without the PIN. Entries use the first pay class (Regular) until corrected. Job cost summary compares the planned cost (all-in rates) with actual labor + machine, material and outside cost; outside actual = planned until vendor bills are linked. |
| 2026-12-11 | **Every customer company gets its own database** (owner decision). A central control database holds logins, memberships, which database each company uses, and billing. Built as a platform piece before selling (Phase 3); until then the shared database stays, and new work follows "Building for one database per customer". Hosting cost and layout (how many customer databases per server) to be checked with the owner before buying. |
| 2026-12-11 | Part revisions (owner: "go with your recommendations"): a new revision is a **Draft** (editable, unusable) until "Make active"; the old one then becomes **Inactive** (read-only). Assemblies using an inactive component revision get a warning with a one-click switch, never an automatic switch. Old-revision stock is a warning, not a block. |
| 2026-12-11 | QuickBooks Online: each customer connects its own QuickBooks company through one WorkingMan Intuit app; tokens live in the customer's database; built with invoicing in Phase 4. |
| 2026-12-11 | Work centers and estimating (owner: "go with your recommendations on all four"): groups removed; alternates are a per-machine, one-direction list with a by-hand/automatic setting. Billing rate names are company-wide, priced per work center; a quote picks one, a line may override. Pricing method per quote: Billing rate or Cost + markup; worksheet rows each with their own %; markup % (on cost) for Cost + markup, profit % (of price) on material/outside for Billing rate. Estimating labor cost = a standard labor cost per hour per work center, burden as its own row. Order: alternates → calendar (company default, per-machine changes, finite/infinite) → billing rates → worksheet → receiving/issue screens. |
| 2026-12-11 | Owner asked for a text message when work finishes. Claude can't send text messages from this session; it sends a Claude app notification to the owner's phone instead when a piece is finished. The phone number is not stored anywhere. |
| 2026-12-11 | Calendar (owner: "go ahead"): hours per weekday (decimal hours, not shift times) for the shop, holidays/special days as dates or ranges; each work center may have its own week and its own dates; most specific wins (machine date → shop date → machine week → shop week). New work centers are Finite by default. |
| 2026-12-11 | Billing rates (owner: "go ahead"): a Standard rate that every work center has (its hourly rate) plus optional named rates priced per work center, falling back to Standard; picking a rate on a draft quote or line re-prices its in-house steps. |
| 2026-12-11 | Owner: a new routing step defaults to an in-house work center. |
| 2026-12-11 | Miscellaneous charges (owner: "go with your recommendations"): a company list with usual amounts; several per quote/order line; flat per line, printed separately from the piece price, only when present; copied from quote to order; on jobs only as revenue (first live job of the order line), never on the traveler. |
| 2026-12-11 | Build to order and to stock on one job (owner: "go with your recommendations"): see "Next pieces" above. Order of work: charges → build to stock → worksheet → RFQs → receiving/issue screens. |
| 2026-12-11 | Billing rates: a rate's price can be pushed to every work center at once (owner request), then changed per machine. |
| 2026-12-11 | Build to stock: over-run pieces go into stock automatically; finished pieces are valued at the job's actual cost per good piece. |
| 2026-12-11 | Record screens (owner request): header information on top, then a grid of line items edited in place, with an add-line row where adding lines makes sense. Done before the pricing worksheet so new screens use it from the start; purchase orders first, for the owner to try. Cells save when you leave them (no Save button). |
| 2026-12-11 | Quotes (owner): part master holds defaults; routing, outside services and materials are copied onto a quote line and edited there; materials copied at all levels; jobs from a won quote take the quote's materials; quote screen: collapsible sections, clear line boundaries, charges styled like the other sections. Customers get several locations (ship-to addresses); each contact belongs to a location; a quote's contact fills in its address, editable on the quote. Order: screen cleanup → locations/contact → quote materials → worksheet → outside-service POs. |
| 2026-12-11 | Quote lines keep their own editable routing/outside/materials copy; the part master changes only through "Update part master from this quote" (a draft revision) after winning. Product class is a company list on parts, replacing Material in the part header. Quote sections: Quantities & pricing → Routing (with outside services) → Miscellaneous charges; part master: revisions above routing. |
| 2026-12-11 | Printed forms and reports (owner agreed to Claude's plan): no drag-and-drop form designer for now. First, settings per form (logo, which columns and fields show, terms text, footer notes); then saved views and CSV/Excel export on every list table; a small report builder later only if pilot shops ask. |
| 2026-12-11 | Quote materials: only bought-in (purchased) material is listed, at every level; made components stay as steps/sub-jobs. A line's material cost is its list's total once the list has rows. Jobs from a quote take its materials; sub-jobs of assemblies keep the part master. Quote lines made before this keep their typed cost and BOM-based jobs. |
| 2026-12-11 | Pricing worksheet (owner: calculator button per quote line, save updates the line; "establish a field for standard labor cost on the work centers"): method per line (Billing rate or Cost + markup), markup or margin typed per row, what-if quantities, nothing saved until Save; standard labor cost per work center, burden from the company %; cost rates copied onto quote steps when added. Built before product class (owner). |
| 2026-12-11 | Quotes open with every section closed; the typed price sits next to the quantity (owner). |
| 2026-12-11 | No separate setup vs run billing rate for now (owner); an optional setup rate per work center can come if a pilot asks. Setup screens (company, work centers) follow the record-screen layout; suppliers get several contacts, the primary one printed on POs. Product class next (owner). |
| 2026-12-11 | Product class: a company list kept by Admin + Office; switched off, never deleted; replaces Material on screens and printouts (old text kept, hidden). Quote add buttons QUICK QUOTE + PART SEARCH next (owner). |
| 2026-12-11 | Quotes: QUICK QUOTE (freeform with quantity + price) and PART SEARCH (word search, filters, keyboard, several at once) replace the add row's drop-down (owner). Sales orders and jobs keep their drop-downs for now; the same search can be added there. |
| 2026-12-11 | Start from either end (owner): quote ↔ sales order, sales order ↔ job, part and supplier screen buttons; part type becomes "how we usually get it", so manufactured parts can be bought and purchased parts made. Order: see the plan above. |
| 2026-12-11 | Part screen buttons open the normal new-record forms with the part filled in, rather than one-click records: quantities, prices, customer and supplier are still typed by a person. |
| 2026-12-11 | Part type is how a part is usually got: made parts can be bought on POs; bought parts can be made on stock jobs once they have a routing, but stay off quotes, orders and customer jobs, and count as bought material inside other parts. |
| 2026-12-11 | Part search replaces every part drop-down; line grids keep their last row for typed-in items. A one-off PO item is added to the part master only when "Add to part master" is ticked (owner). |
| 2026-12-11 | Jobs **reserve** free stock when made (not taken out until pulled); shortages, typed-in material and outside-service steps become job requirements for RFQs and POs. PO/RFQ line buttons: SEARCH JOB REQUIREMENTS, PART SEARCH, **QUICK PART**. Order: reserve → barcodes/shop floor → PO buttons → Receiving → RFQs (owner). |
| 2026-12-11 | Barcodes (owner): Code 128 on travelers (job; each step = job + step + work center), part tags (part, lot, bin), badges and a printed work center list. Operators scan badge + PIN. Step 0 = unplanned work: a new step is added on the scanned work center. Scrap reasons are a company list. Drop-downs offered alongside scanning. |
| 2026-12-11 | Receiving: every delivery is a numbered receiver for one PO; receipts made before receivers keep none (not converted). A receiver's lines start blank ("Fill in everything still to come" fills them) so nothing is received by mistake. Receiving stays Admin + Office for now. |
| 2026-12-11 | PO buttons: a requirement for a part already on the draft PO joins that line (its stock extra is used first), so a PO has one line per part. |
| 2026-12-11 | Issuing at the scan station only takes material that is on the job's materials list; the office adds anything else first. |
| 2026-12-12 | ~~RFQs: one RFQ goes to several suppliers; each line is ordered from the lowest price unless the buyer picks another; "Create purchase orders" makes one draft PO per supplier carrying the jobs' portions.~~ Replaced the same day: one supplier per RFQ (below). RFQs are printed (save as PDF) rather than emailed until an email service is chosen. |
| 2026-12-12 | RFQs from estimating: a quote's material or outside service is asked on an RFQ (new or draft, suppliers ticked, quantity suggested for the largest quantity break); the chosen price is brought onto the quote only when someone clicks "Use"; estimating lines are never turned into POs, and such RFQs are closed by hand. |
| 2026-12-12 | Update part master from a won quote: one draft revision per quote line, sent once; routing replaced in step order; top-level part materials only (typed-in and sub-assembly materials stay on the quote, listed as such); unit costs aren't sent back. The active revision changes only through "Make active". |
| 2026-12-12 | Database clean-up (owner: strength first, for the headless ERP): retired columns are removed once nothing uses them and their data is carried over; every link between records is a real database link with an index; the rules are checked by a test on the schema. |
| 2026-12-12 | Database rules (owner): the database refuses negative or impossible values and doubles of one-of-a-kind flags itself; old rows that break a value rule don't stop a release (reported, enforced on new writes). Part Material text moved into notes. Reorder point and standard make quantity stay on every part. Create/New buttons on record screens are yellow. |
| 2026-12-12 | Job costing timing (owner, industry standard): reserved = no cost; material on issue, or on receipt when bought for the job; outside services on PO receipt at the price paid; labor and machine when time is stopped; sent but unreceived POs shown as committed, not cost. |
| 2026-12-12 | Record screens (owner): the same header card, button places and colours, a jump bar of sections, and sort / find / group on every line grid, like the list tables. |
| 2026-12-12 | Job materials (owner): one button reserves free stock and requests the rest (also moving not-yet-bought requests onto stock that came in); each line shows Needs action / To buy / On order / Ready to issue / All issued with the quantities behind it; materials are added with Part search or Quick material until the job ships. |
| 2026-12-12 | Wording (owner): the word "component" is not used on screens or in messages; what goes into a part is a "material" everywhere. |
| 2026-12-12 | RFQs (owner): one supplier per RFQ; asking several suppliers makes linked RFQs (one request) with the same lines; prices and lead times are typed on the RFQ's lines; a compare screen shows the request side by side; "Accept this RFQ" makes the PO and opens it, marks the RFQ Accepted and the others Not chosen (win/loss per supplier). Old multi-supplier RFQs were split per supplier, prices and POs kept. Supplier replies can be typed on drafts too (prices often come back by phone). |
| 2026-12-11 | Shop floor scanning: the station signs the person out after each start or stop (shared PC). Steps added on the floor (step 0) don't count toward planned piece-count rules or the Short flag. Scrap reasons are switched off, never deleted; the name is copied onto each time entry. |
| 2026-12-10 | Users are added by an Admin with a starting password until an email service is chosen. |
