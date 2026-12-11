import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, listParts, searchParts } from "@/server/services/parts";
import { addPartOperation } from "@/server/services/bom";
import { createSupplier } from "@/server/services/suppliers";
import { addOneOffPoLine, createPurchaseOrder, getPurchaseOrder } from "@/server/services/purchasing";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const numbers = (r: { rows: { partNumber: string }[] }) => r.rows.map((x) => x.partNumber);

describe("part search for every screen", () => {
  it("SELL: the customer's made parts and shop parts; MAKE: made parts and bought parts with a routing; ANY: every part, by type", async () => {
    const ctx = await makeCompany("A");
    const dayton = await createCustomer(ctx, { name: "Dayton", paymentTerms: "NET_30" });
    const acme = await createCustomer(ctx, { name: "Acme", paymentTerms: "NET_30" });
    await createPart(ctx, { customerId: dayton.id, partNumber: "VB-1", description: "Valve body" });
    await createPart(ctx, { customerId: acme.id, partNumber: "AC-1", description: "Acme part" });
    await createPart(ctx, { partNumber: "SH-1", description: "Shop spacer" });
    await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar" });
    const pin = await createPart(ctx, { type: "PURCHASED", partNumber: "PIN-1", description: "Pin" });
    await addPartOperation(ctx, pin.id, { kind: "OUTSIDE", description: "Cut", setupHours: "", runMinutesPerPiece: "" });

    expect(numbers(await searchParts(ctx, { purpose: "SELL", customerId: dayton.id }))).toEqual(["SH-1", "VB-1"]);
    expect(numbers(await searchParts(ctx, { purpose: "MAKE" }))).toEqual(["AC-1", "PIN-1", "SH-1", "VB-1"]);
    expect(numbers(await searchParts(ctx, { purpose: "ANY" }))).toEqual(["AC-1", "BAR-1", "PIN-1", "SH-1", "VB-1"]);
    expect(numbers(await searchParts(ctx, { purpose: "ANY", type: "PURCHASED" }))).toEqual(["BAR-1", "PIN-1"]);
    expect(numbers(await searchParts(ctx, { purpose: "ANY", q: "bar" }))).toEqual(["BAR-1"]);
    // Another company sees none of them
    const other = await makeCompany("B");
    expect(numbers(await searchParts(other, { purpose: "ANY" }))).toEqual([]);
  });
});

describe("one-off items on a purchase order", () => {
  it("a one-time buy stays off the part master; ticking Add to part master makes a purchased part and a stocked line", async () => {
    const ctx = await makeCompany("A");
    const supplier = await createSupplier(ctx, { name: "Tool Supply", contactName: "Lee" });
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });

    await addOneOffPoLine(ctx, po.id, { description: "1/2 in end mill", quantity: "2", unit: "ea", unitPrice: "38.50" });
    expect(await listParts(ctx, {})).toHaveLength(0);

    await expect(addOneOffPoLine(ctx, po.id, { description: "Special nut", quantity: "10", unitPrice: "1.20", addToPartMaster: "on" }))
      .rejects.toThrow("Give it a part number");
    await expect(addOneOffPoLine(ctx, po.id, { description: "Special nut", quantity: "10", unit: "bottle", unitPrice: "1.20", addToPartMaster: "on", partNumber: "NUT-9" }))
      .rejects.toThrow("Use a unit from the part master's list");
    await expect(addOneOffPoLine(ctx, po.id, { description: "Special nut", quantity: "10", addToPartMaster: "on", partNumber: "NUT-9" }))
      .rejects.toThrow("Enter the price");
    expect(await listParts(ctx, {})).toHaveLength(0); // nothing half-made

    await addOneOffPoLine(ctx, po.id, { description: "Special nut", quantity: "10", unit: "ea", unitPrice: "1.20", addToPartMaster: "on", partNumber: "NUT-9" });
    const parts = await listParts(ctx, {});
    expect(parts.map((p) => [p.partNumber, p.type, p.stockUnit, p.unitCost?.toString()])).toEqual([["NUT-9", "PURCHASED", "ea", "1.2"]]);
    const v = await getPurchaseOrder(ctx, po.id);
    expect(v.lines.map((l) => [l.part?.partNumber ?? null, l.description, l.quantity, l.unitPrice])).toEqual([
      [null, "1/2 in end mill", "2", "38.5"],
      ["NUT-9", "NUT-9 — Special nut", "10", "1.2"],
    ]);
  });
});
