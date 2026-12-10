import { execSync } from "node:child_process";

// Applies any pending migrations to the separate test database before tests run.
// Tests empty the tables themselves (see helpers.ts resetDb).
export default function setup() {
  const url =
    process.env.TEST_DATABASE_URL ?? "postgresql://erp:erp@localhost:5432/erp_test?schema=public";
  if (!/_test(\?|$)/.test(url)) {
    throw new Error("Refusing to run tests: TEST_DATABASE_URL must point at a *_test database");
  }
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
