import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, createRevision, setPartActive } from "@/server/services/parts";
import { assertQuotablePart } from "@/server/services/quotes";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

describe("Create quote from a part: the part is checked before the quote is made", () => {
  it("allows the customer's own part and shop parts; refuses another customer's, bought-in, archived, draft and other companies' parts", async () => {
    const ctx = await makeCompany("A");
    const dayton = await createCustomer(ctx, { name: "Dayton Hydraulics", paymentTerms: "NET_30" });
    const acme = await createCustomer(ctx, { name: "Acme Pumps", paymentTerms: "NET_30" });
    const vb = await createPart(ctx, { customerId: dayton.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
    const shop = await createPart(ctx, { partNumber: "SH-1", description: "Spacer" });
    const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar" });
    const old = await createPart(ctx, { customerId: dayton.id, partNumber: "OLD-1", description: "Old" });
    await setPartActive(ctx, old.id, false);
    const draft = await createRevision(ctx, vb.id, "B");

    await expect(assertQuotablePart(ctx, vb.id, dayton.id)).resolves.toBeTruthy();
    await expect(assertQuotablePart(ctx, shop.id, acme.id)).resolves.toBeTruthy();
    await expect(assertQuotablePart(ctx, vb.id, acme.id)).rejects.toThrow("different customer");
    await expect(assertQuotablePart(ctx, bar.id, dayton.id)).rejects.toThrow("Only manufactured parts");
    await expect(assertQuotablePart(ctx, old.id, dayton.id)).rejects.toThrow("archived");
    await expect(assertQuotablePart(ctx, draft.id, dayton.id)).rejects.toThrow(/draft/i);

    const other = await makeCompany("B");
    const theirs = await createCustomer(other, { name: "Theirs", paymentTerms: "NET_30" });
    await expect(assertQuotablePart(other, vb.id, theirs.id)).rejects.toThrow("Part not found.");
  });
});
