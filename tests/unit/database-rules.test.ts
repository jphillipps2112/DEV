import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer } from "@/server/services/customers";
import { createPart, createRevision } from "@/server/services/parts";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * The database's own rules (migration `db_rules`). These writes go straight to the database, past every check in the
 * services, the way a bug or a future outside program might: the database itself must refuse them.
 */
describe("database rules", () => {
  it("every rule is in force and was checked against the existing rows", async () => {
    const rows = await db.$queryRaw<{ total: bigint; validated: bigint }[]>`
      SELECT count(*) AS total, count(*) FILTER (WHERE convalidated) AS validated FROM pg_constraint WHERE conname LIKE '%\\_rule'`;
    expect(Number(rows[0].total)).toBeGreaterThan(120);
    expect(rows[0].validated).toBe(rows[0].total);
  });

  it("refuses negative and impossible numbers, and blank names", async () => {
    const ctx = await makeCompany("A");
    const part = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR", description: "Bar", stockUnit: "in", unitCost: "1" });
    const refused = (p: Promise<unknown>) => expect(p).rejects.toThrow(/rule/);
    await refused(db.part.update({ where: { id: part.id }, data: { onHand: -1 } }));
    await refused(db.part.update({ where: { id: part.id }, data: { unitCost: -0.01 } }));
    await refused(db.part.update({ where: { id: part.id }, data: { buyToStockFactor: 0 } }));
    await refused(db.part.update({ where: { id: part.id }, data: { partNumber: "  " } }));
    await refused(db.customer.create({ data: { companyId: ctx.companyId, name: "", paymentTerms: "NET_30" } }));
    await refused(db.shopCalendar.create({ data: { companyId: ctx.companyId, mon: 25 } }));
    // An empty optional value is fine; zero is fine where zero makes sense.
    await db.part.update({ where: { id: part.id }, data: { unitCost: null, onHand: 0 } });
  });

  it("allows one default location, one primary contact and one active revision", async () => {
    const ctx = { ...(await makeCompany("A")), userName: "Robin" };
    const customer = await createCustomer(ctx, { name: "Dayton", paymentTerms: "NET_30" });
    // New customers start with their default location "Main".
    await expect(
      db.customerLocation.create({ data: { companyId: ctx.companyId, customerId: customer.id, name: "Second", isDefault: true } }),
    ).rejects.toThrow();
    await db.customerLocation.create({ data: { companyId: ctx.companyId, customerId: customer.id, name: "Second" } });
    await db.contact.create({ data: { companyId: ctx.companyId, customerId: customer.id, name: "Lee", isPrimary: true } });
    await expect(db.contact.create({ data: { companyId: ctx.companyId, customerId: customer.id, name: "Pat", isPrimary: true } })).rejects.toThrow();

    const revA = await createPart(ctx, { customerId: customer.id, partNumber: "BRK-1", revision: "A", description: "Bracket" });
    const revB = await createRevision(ctx, revA.id, "B");
    await expect(db.part.update({ where: { id: revB.id }, data: { revisionStatus: "ACTIVE" } })).rejects.toThrow();
    // Part number + revision ignore upper/lower case, also for shop parts (no customer).
    await expect(
      db.part.create({ data: { companyId: ctx.companyId, customerId: customer.id, partNumber: "brk-1", revision: "a", description: "X", revisionStatus: "DRAFT" } }),
    ).rejects.toThrow();
    await db.part.create({ data: { companyId: ctx.companyId, partNumber: "SHOP-1", revision: "A", description: "X" } });
    await expect(
      db.part.create({ data: { companyId: ctx.companyId, partNumber: "shop-1", revision: "A", description: "Y", revisionStatus: "DRAFT" } }),
    ).rejects.toThrow();
  });

  it("applies each company's rules to that company only", async () => {
    const a = { ...(await makeCompany("A")), userName: "Robin" };
    const b = { ...(await makeCompany("B")), userName: "Sam" };
    // The same shop part number in two companies is fine.
    await createPart(a, { partNumber: "SHOP-1", description: "X" });
    await expect(createPart(b, { partNumber: "SHOP-1", description: "X" })).resolves.toBeTruthy();
  });
});
