import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer, setCustomerActive } from "@/server/services/customers";
import {
  createPart, createRevision, getPart, listParts, partFitsCustomer, partLabel, setPartActive, updatePart,
} from "@/server/services/parts";
import { addLine, createQuote } from "@/server/services/quotes";
import { createJob } from "@/server/services/jobs";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function setup() {
  const a = await makeCompany();
  const cust = await createCustomer(a, { name: "Dayton Hydraulics", paymentTerms: "NET_30" });
  return { a, cust };
}

describe("parts", () => {
  it("creates, searches and edits parts", async () => {
    const { a, cust } = await setup();
    const p = await createPart(a, {
      customerId: cust.id, partNumber: " 1001-A ", revision: "B",
      description: "Valve body",
    }, { material: "6061-T6 Aluminum" }); // old free-text material (no longer typed on the form)
    expect(p).toMatchObject({ partNumber: "1001-A", revision: "B", material: "6061-T6 Aluminum" });
    expect(partLabel(p)).toBe("1001-A Rev B");
    await createPart(a, { customerId: cust.id, partNumber: "2002", description: "Shaft" });

    expect((await listParts(a, { search: "valve" })).map((x) => x.partNumber)).toEqual(["1001-A"]);
    expect((await listParts(a, { search: "dayton" }))).toHaveLength(2);
    expect((await listParts(a, { customerId: cust.id }))).toHaveLength(2);

    await updatePart(a, p.id, { customerId: cust.id, partNumber: "1001-A", revision: "B", description: "Valve body, machined" });
    expect((await getPart(a, p.id)).description).toBe("Valve body, machined");
    // Editing never wipes the old material text, which is no longer on the form
    expect((await getPart(a, p.id)).material).toBe("6061-T6 Aluminum");
  });

  it("treats part number + revision as unique per customer, ignoring case", async () => {
    const { a, cust } = await setup();
    const other = await createCustomer(a, { name: "Other Co", paymentTerms: "NET_30" });
    await createPart(a, { customerId: cust.id, partNumber: "AB-1", revision: "a", description: "X" });
    await expect(
      createPart(a, { customerId: cust.id, partNumber: "ab-1", revision: "A", description: "Y" }),
    ).rejects.toThrow(UserFacingError);
    // Same number for a different customer is fine, and so is another revision
    await expect(createPart(a, { customerId: other.id, partNumber: "AB-1", revision: "A", description: "Z" })).resolves.toBeTruthy();
    await expect(createPart(a, { customerId: cust.id, partNumber: "AB-1", revision: "B", description: "X" })).resolves.toBeTruthy();
  });

  it("creates a new revision that copies details and links the revisions", async () => {
    const { a, cust } = await setup();
    const revA = await createPart(a, { customerId: cust.id, partNumber: "300", revision: "A", description: "Bracket" }, { material: "Steel" });
    const revB = await createRevision(a, revA.id, "B");
    expect(revB).toMatchObject({ partNumber: "300", revision: "B", description: "Bracket", material: "Steel" });
    expect((await getPart(a, revA.id)).otherRevisions.map((r) => r.revision)).toEqual(["B"]);
    await expect(createRevision(a, revA.id, "B")).rejects.toThrow(UserFacingError);
  });

  it("archives parts and refuses new parts for archived customers", async () => {
    const { a, cust } = await setup();
    const p = await createPart(a, { customerId: cust.id, partNumber: "1", description: "X" });
    await setPartActive(a, p.id, false);
    expect(await listParts(a)).toHaveLength(0);
    expect(await listParts(a, { includeArchived: true })).toHaveLength(1);
    await setCustomerActive(a, cust.id, false);
    await expect(createPart(a, { customerId: cust.id, partNumber: "2", description: "Y" })).rejects.toThrow(UserFacingError);
  });

  it("validates required fields and is off limits to Shop Floor", async () => {
    const { a, cust } = await setup();
    await expect(createPart(a, { customerId: cust.id, partNumber: "", description: "X" })).rejects.toThrow();
    await expect(createPart(a, { customerId: cust.id, partNumber: "1", description: " " })).rejects.toThrow();
    await expect(createPart(a, { customerId: "nope", partNumber: "1", description: "X" })).rejects.toThrow(UserFacingError);
    await expect(createPart(a, { partNumber: "1", description: "X", stockUnit: "furlong" })).rejects.toThrow();
    await expect(listParts({ ...a, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });
});

describe("part types, units and shop parts", () => {
  it("defaults to a manufactured part stocked in each", async () => {
    const { a, cust } = await setup();
    const p = await createPart(a, { customerId: cust.id, partNumber: "1", description: "X" });
    expect(p).toMatchObject({ type: "MANUFACTURED", stockUnit: "ea", buyUnit: null });
    expect(p.buyToStockFactor.toString()).toBe("1");
  });

  it("stores purchased parts with a buy unit, conversion, minimum order and cost, exactly", async () => {
    const { a } = await setup();
    const p = await createPart(a, {
      type: "PURCHASED", partNumber: "6061-RB-1.0", description: "6061 round bar 1.0 in",
      stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", minOrderQty: "2.5",
      unitCost: "123.4567", reorderPoint: "288", makeLotQty: "50",
    });
    expect(p).toMatchObject({ type: "PURCHASED", customerId: null, stockUnit: "in", buyUnit: "bar" });
    expect(p.buyToStockFactor.toString()).toBe("144");
    expect(p.minOrderQty?.toString()).toBe("2.5");
    expect(p.unitCost?.toString()).toBe("123.4567");
    expect(p.reorderPoint?.toString()).toBe("288");
    expect(p.makeLotQty).toBeNull(); // only for manufactured parts
  });

  it("clears the buy unit when it is the same as the stock unit, and purchase fields on manufactured parts", async () => {
    const { a } = await setup();
    const same = await createPart(a, { type: "PURCHASED", partNumber: "SHCS", description: "Screw", stockUnit: "ea", buyUnit: "ea", buyToStockFactor: "5" });
    expect(same.buyUnit).toBeNull();
    expect(same.buyToStockFactor.toString()).toBe("1");
    const made = await createPart(a, {
      type: "MANUFACTURED", partNumber: "M1", description: "Made", buyUnit: "box", minOrderQty: "10", unitCost: "5", makeLotQty: "25",
    });
    expect(made).toMatchObject({ buyUnit: null, minOrderQty: null, unitCost: null });
    expect(made.makeLotQty?.toString()).toBe("25");
  });

  it("refuses bad units, zero conversions, negative quantities and purchased parts with a customer", async () => {
    const { a, cust } = await setup();
    const base = { type: "PURCHASED" as const, partNumber: "P", description: "X" };
    await expect(createPart(a, { ...base, buyUnit: "furlong" })).rejects.toThrow();
    await expect(createPart(a, { ...base, buyUnit: "box", buyToStockFactor: "0" })).rejects.toThrow();
    await expect(createPart(a, { ...base, reorderPoint: "-1" })).rejects.toThrow();
    await expect(createPart(a, { ...base, unitCost: "abc" })).rejects.toThrow();
    await expect(createPart(a, { ...base, customerId: cust.id })).rejects.toThrow(/customer/);
    await expect(createPart(a, { partNumber: "M", description: "X", makeLotQty: "0" })).rejects.toThrow();
  });

  it("keeps shop part numbers unique among shop parts, separate from customers' parts", async () => {
    const { a, cust } = await setup();
    await createPart(a, { partNumber: "BRKT-1", description: "Shop bracket" });
    await expect(createPart(a, { partNumber: "brkt-1", description: "Again" })).rejects.toThrow(UserFacingError);
    await expect(createPart(a, { type: "PURCHASED", partNumber: "BRKT-1", description: "Bought" })).rejects.toThrow(UserFacingError);
    await expect(createPart(a, { customerId: cust.id, partNumber: "BRKT-1", description: "Customer's" })).resolves.toBeTruthy();
  });

  it("lists by type and includes shop parts for a customer when asked", async () => {
    const { a, cust } = await setup();
    const other = await createCustomer(a, { name: "Other Co", paymentTerms: "NET_30" });
    await createPart(a, { customerId: cust.id, partNumber: "C1", description: "Customer part" });
    await createPart(a, { customerId: other.id, partNumber: "O1", description: "Other's part" });
    await createPart(a, { partNumber: "S1", description: "Shop part" });
    await createPart(a, { type: "PURCHASED", partNumber: "B1", description: "Bar stock" });
    expect((await listParts(a, { type: "PURCHASED" })).map((p) => p.partNumber)).toEqual(["B1"]);
    expect((await listParts(a, { customerId: cust.id })).map((p) => p.partNumber)).toEqual(["C1"]);
    expect(
      (await listParts(a, { customerId: cust.id, includeShopParts: true, type: "MANUFACTURED" })).map((p) => p.partNumber),
    ).toEqual(["C1", "S1"]);
  });

  it("decides which parts fit a customer", () => {
    expect(partFitsCustomer({ type: "MANUFACTURED", customerId: null }, "c1")).toBe(true);
    expect(partFitsCustomer({ type: "MANUFACTURED", customerId: "c1" }, "c1")).toBe(true);
    expect(partFitsCustomer({ type: "MANUFACTURED", customerId: "c2" }, "c1")).toBe(false);
    expect(partFitsCustomer({ type: "PURCHASED", customerId: null }, "c1")).toBe(false);
  });

  it("puts shop parts on any customer's quotes and jobs, but never purchased parts", async () => {
    const { a, cust } = await setup();
    const other = await createCustomer(a, { name: "Other Co", paymentTerms: "NET_30" });
    const shop = await createPart(a, { partNumber: "S1", description: "Shop part" });
    const bought = await createPart(a, { type: "PURCHASED", partNumber: "B1", description: "Bar stock" });
    const othersPart = await createPart(a, { customerId: other.id, partNumber: "O1", description: "Other's" });
    const q = await createQuote(a, cust.id);
    await expect(addLine(a, q.id, shop.id)).resolves.toBeTruthy();
    await expect(addLine(a, q.id, bought.id)).rejects.toThrow(/manufactured/);
    await expect(addLine(a, q.id, othersPart.id)).rejects.toThrow(UserFacingError);
    const job = { quantity: "10", unitPrice: "5.00", dueDate: "2027-01-15" };
    await expect(createJob(a, { ...job, customerId: cust.id, partId: shop.id })).resolves.toBeTruthy();
    await expect(createJob(a, { ...job, customerId: cust.id, partId: bought.id })).rejects.toThrow(UserFacingError);
    await expect(createJob(a, { ...job, customerId: cust.id, partId: othersPart.id })).rejects.toThrow(UserFacingError);
  });

  it("refuses another company's shop part and customer on a quote or job", async () => {
    const { a, cust } = await setup();
    const b = await makeCompany("B");
    const custB = await createCustomer(b, { name: "B Customer", paymentTerms: "NET_30" });
    const shopB = await createPart(b, { partNumber: "B-SHOP", description: "B's shop part" });
    const shopA = await createPart(a, { partNumber: "A-SHOP", description: "A's shop part" });
    expect(await listParts(a, { customerId: cust.id, includeShopParts: true })).toHaveLength(1);
    const q = await createQuote(a, cust.id);
    await expect(addLine(a, q.id, shopB.id)).rejects.toThrow(UserFacingError);
    const job = { quantity: "1", unitPrice: "1.00", dueDate: "2027-01-15" };
    await expect(createJob(a, { ...job, customerId: cust.id, partId: shopB.id })).rejects.toThrow(UserFacingError);
    await expect(createJob(a, { ...job, customerId: custB.id, partId: shopA.id })).rejects.toThrow(UserFacingError);
  });
});

describe("parts data isolation", () => {
  it("a company cannot see, edit, revise or attach parts to another company's records", async () => {
    const { a } = await setup();
    const b = await makeCompany("B");
    const custB = await createCustomer(b, { name: "B Customer", paymentTerms: "NET_30" });
    const partB = await createPart(b, { customerId: custB.id, partNumber: "SECRET-1", description: "B only" });

    expect(await listParts(a, { includeArchived: true })).toHaveLength(0);
    expect(await listParts(a, { search: "SECRET" })).toHaveLength(0);
    await expect(getPart(a, partB.id)).rejects.toThrow(UserFacingError);
    await expect(updatePart(a, partB.id, { customerId: custB.id, partNumber: "X", description: "X" })).rejects.toThrow(UserFacingError);
    await expect(createRevision(a, partB.id, "Z")).rejects.toThrow(UserFacingError);
    await expect(setPartActive(a, partB.id, false)).rejects.toThrow(UserFacingError);
    // A's part cannot be attached to B's customer
    await expect(createPart(a, { customerId: custB.id, partNumber: "X", description: "X" })).rejects.toThrow(UserFacingError);
    expect(await getPart(b, partB.id)).toMatchObject({ partNumber: "SECRET-1", active: true });
  });

  it("the database refuses a part linked to another company's customer", async () => {
    const { a } = await setup();
    const b = await makeCompany("B");
    const custB = await createCustomer(b, { name: "B Customer", paymentTerms: "NET_30" });
    await expect(
      db.part.create({ data: { companyId: a.companyId, customerId: custB.id, partNumber: "X", description: "X" } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
