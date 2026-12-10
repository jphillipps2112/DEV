import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TENANT_MODELS } from "@/server/db/tenant";

// Models that carry companyId but are account-level, not business data.
const ACCOUNT_MODELS = new Set(["Session"]);

describe("tenant model registry", () => {
  it("every model with a companyId column is registered as a tenant model", () => {
    const schema = readFileSync(path.resolve(__dirname, "../../prisma/schema.prisma"), "utf8");
    const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
    const withCompanyId = models
      .filter(([, , body]) => /^\s+companyId\s/m.test(body))
      .map(([, name]) => name)
      .filter((name) => !ACCOUNT_MODELS.has(name));
    expect(withCompanyId.length).toBeGreaterThan(0);
    for (const name of withCompanyId) {
      expect(TENANT_MODELS.has(name), `${name} has companyId but is not in TENANT_MODELS`).toBe(true);
    }
  });
});
