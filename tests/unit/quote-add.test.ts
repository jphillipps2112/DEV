import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, createRevision, searchParts, setPartActive, PART_SEARCH_LIMIT } from "@/server/services/parts";
import { createProductClass } from "@/server/services/product-classes";
import { addQuickQuoteLine, createQuote, getQuote, setQuoteStatus } from "@/server/services/quotes";
import { UserFacingError } from "@/server/services/errors";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const dayton = await createCustomer(ctx, { name: "Dayton Hydraulics", paymentTerms: "NET_30" });
  const acme = await createCustomer(ctx, { name: "Acme Pumps", paymentTerms: "NET_30" });
  return { ctx, dayton, acme };
}

const numbers = (r: { rows: { label: string }[] }) => r.rows.map((x) => x.label);

describe("part search", () => {
  it("finds the customer's parts and shop parts by any words, in any order, with filters", async () => {
    const { ctx, dayton, acme } = await shop();
    const fittings = await createProductClass(ctx, { name: "Hydraulic fittings" });
    await createPart(ctx, { customerId: dayton.id, partNumber: "VB-100", revision: "A", description: "Valve body, 6061" });
    await createPart(ctx, { customerId: dayton.id, partNumber: "EL-200", description: "Elbow", productClassId: fittings.id });
    await createPart(ctx, { partNumber: "SH-1", description: "Shop spacer 6061" }); // shop part
    await createPart(ctx, { customerId: acme.id, partNumber: "VB-900", description: "Acme valve body" }); // other customer
    await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-6061", description: "6061 bar" }); // can't be quoted

    const all = await searchParts(ctx, { customerId: dayton.id });
    expect(numbers(all)).toEqual(["EL-200", "SH-1", "VB-100 Rev A"]);
    expect(all.more).toBe(false);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, q: "6061 valve" }))).toEqual(["VB-100 Rev A"]);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, q: "6061" }))).toEqual(["SH-1", "VB-100 Rev A"]);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, q: "dayton" }))).toEqual(["EL-200", "VB-100 Rev A"]);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, q: "fittings" }))).toEqual(["EL-200"]); // by class name
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, scope: "SHOP" }))).toEqual(["SH-1"]);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, scope: "CUSTOMER" }))).toEqual(["EL-200", "VB-100 Rev A"]);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, productClassId: fittings.id }))).toEqual(["EL-200"]);
    const el = (await searchParts(ctx, { customerId: dayton.id, q: "el-2" })).rows[0];
    expect(el).toMatchObject({ customerName: "Dayton Hydraulics", productClass: "Hydraulic fittings", stockUnit: "ea", steps: 0, components: 0 });
  });

  it("lists part numbers starting with the first word first; only active revisions; archived parts left out; at most 50", async () => {
    const { ctx, dayton } = await shop();
    await createPart(ctx, { partNumber: "AA-1", description: "Spacer for BRK" });
    const brk = await createPart(ctx, { partNumber: "BRK-1", revision: "A", description: "Bracket" });
    await createRevision(ctx, brk.id, "B"); // a draft: not offered
    const old = await createPart(ctx, { partNumber: "OLD-1", description: "Old bracket brk" });
    await setPartActive(ctx, old.id, false);
    expect(numbers(await searchParts(ctx, { customerId: dayton.id, q: "brk" }))).toEqual(["BRK-1 Rev A", "AA-1"]);

    for (let i = 0; i < PART_SEARCH_LIMIT + 3; i++) await createPart(ctx, { partNumber: `P-${String(i).padStart(3, "0")}`, description: "Pin" });
    const many = await searchParts(ctx, { customerId: dayton.id, q: "pin" });
    expect(many.rows).toHaveLength(PART_SEARCH_LIMIT);
    expect(many.more).toBe(true);
  });

  it("never shows another company's parts; Shop Floor can't search", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await createPart(a.ctx, { partNumber: "SECRET-1", description: "A's shop part" });
    expect(numbers(await searchParts(b.ctx, { customerId: b.dayton.id, q: "secret" }))).toEqual([]);
    // Even naming A's customer finds nothing from B's side
    expect(numbers(await searchParts(b.ctx, { customerId: a.dayton.id }))).toEqual([]);
    await expect(searchParts({ ...a.ctx, role: "SHOP_FLOOR" }, { customerId: a.dayton.id })).rejects.toThrow(ForbiddenError);
  });
});

describe("quick quote", () => {
  it("adds a freeform line with its quantity and typed price in one step", async () => {
    const { ctx, dayton } = await shop();
    const quote = await createQuote(ctx, dayton.id);
    await addQuickQuoteLine(ctx, quote.id, { freeformNumber: "CUST-7", freeformDescription: "Bracket per sketch", quantity: "25", unitPriceOverride: "42.50" });
    await addQuickQuoteLine(ctx, quote.id, { freeformDescription: "Spacer" }); // quantity added later
    const view = await getQuote(ctx, quote.id);
    expect(view.lines).toHaveLength(2);
    expect(view.lines[0].quantities.map((q) => [q.quantity, q.price.unitPrice, q.price.total])).toEqual([[25, "42.50", "1062.50"]]);
    expect(view.lines[1].quantities).toEqual([]);
  });

  it("checks everything before saving anything", async () => {
    const { ctx, dayton } = await shop();
    const quote = await createQuote(ctx, dayton.id);
    await expect(addQuickQuoteLine(ctx, quote.id, { freeformDescription: "" })).rejects.toThrow();
    await expect(addQuickQuoteLine(ctx, quote.id, { freeformDescription: "X", unitPriceOverride: "10" })).rejects.toThrow("quantity");
    await expect(addQuickQuoteLine(ctx, quote.id, { freeformDescription: "X", quantity: "2.5" })).rejects.toThrow();
    await expect(addQuickQuoteLine(ctx, quote.id, { freeformDescription: "X", quantity: "5", unitPriceOverride: "abc" })).rejects.toThrow();
    expect((await getQuote(ctx, quote.id)).lines).toHaveLength(0);

    const other = await shop("B");
    await expect(addQuickQuoteLine(other.ctx, quote.id, { freeformDescription: "Spy" })).rejects.toThrow(UserFacingError);
    await addQuickQuoteLine(ctx, quote.id, { freeformDescription: "X", quantity: "1", unitPriceOverride: "5" });
    await setQuoteStatus(ctx, quote.id, "SENT");
    await expect(addQuickQuoteLine(ctx, quote.id, { freeformDescription: "Late" })).rejects.toThrow(UserFacingError);
  });
});
