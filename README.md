# Job Shop ERP

Cloud ERP for manufacturing job shops: quoting, jobs, shop floor and shipping.

See [CLAUDE.md](CLAUDE.md) for the plan, rules, code layout and commands.

## Run it locally

1. Install Node.js 22+ and PostgreSQL 16.
2. Create a database and user matching `.env.example`, then `cp .env.example .env`.
3. `npm install`
4. `npm run db:migrate`
5. `npm run dev` and open http://localhost:3000

## Deploy to Render

1. Create an account at render.com and connect your GitHub account, giving Render access to this repository.
2. In the Render dashboard choose **New → Blueprint**, pick this repository and the `main` branch.
3. Render reads `render.yaml` and shows what it will create: the web app `job-shop-erp` and
   the database `job-shop-erp-db`. Approve it.
4. The first deploy takes a few minutes. Render then shows the site address (ending in `.onrender.com`).

After that, every push to `main` deploys automatically.

## Test site (staging)

`render.yaml` also defines a test site, `job-shop-erp-staging`, with its own database
`job-shop-erp-staging-db`. It deploys every push to the `staging` branch and shows a yellow
"TEST SITE" banner (it sets `APP_ENV=staging`). Testers sign up their own test companies there;
its data is separate from the live site and may be wiped.

If Render doesn't create it on its own after `render.yaml` changes, open the Blueprint in the
Render dashboard and press **Manual Sync**, then approve the new resources.
