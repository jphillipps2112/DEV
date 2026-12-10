# Job Shop ERP

Cloud ERP for manufacturing job shops: quoting, jobs, shop floor and shipping.

See [CLAUDE.md](CLAUDE.md) for the plan, rules, code layout and commands.

## Run it locally

1. Install Node.js 22+ and PostgreSQL 16.
2. Create a database and user matching `.env.example`, then `cp .env.example .env`.
3. `npm install`
4. `npm run db:migrate`
5. `npm run dev` and open http://localhost:3000
