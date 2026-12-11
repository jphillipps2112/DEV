import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer } from "@/server/services/customers";
import { createPart, setPartActive } from "@/server/services/parts";
import { createWorkCenter, updateWorkCenter } from "@/server/services/work-centers";
import {
  addLine, addOperation, addOutsideService, addQuantity, createQuote, getQuote, listQuotes,
  removeLine, removeOperation, removeOutsideService, removeQuantity, setQuantityOverride,
  setQuoteStatus, updateLineCosts, updateLineRow, updateOperation, updateOutsideService, updateQuoteHeader,
} from "@/server/services/quotes";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40" });
  return { ctx, customer, part, mill, deburr };
}

/** Builds the same line as the pricing test, so prices can be checked by hand. */
async function buildQuote(s: Awaited<ReturnType<typeof shop>>) {
  const quote = await createQuote(s.ctx, s.customer.id);
  const line = await addLine(s.ctx, quote.id, s.part.id);
  await updateLineCosts(s.ctx, line.id, { materialCostPerPiece: "12.3456", markupPercent: "25" });
  await addOperation(s.ctx, line.id, { workCenterId: s.mill.id, setupHours: "1.5", runMinutesPerPiece: "6", description: "Mill complete" });
  await addOperation(s.ctx, line.id, { workCenterId: s.deburr.id, setupHours: "", runMinutesPerPiece: "1.5" });
  await addOutsideService(s.ctx, line.id, { description: "Anodize", vendor: "Plating Co", costPerPiece: "2.25", lotCharge: "75" });
  await addQuantity(s.ctx, line.id, { quantity: "10" });
  await addQuantity(s.ctx, line.id, { quantity: "100" });
  return { quote, line };
}

describe("editing a quote in the grid", () => {
  it("changes steps, services and a line's costs in place; only on drafts, only in the company", async () => {
    const s = await shop();
    const { quote } = await buildQuote(s);
    let [line] = (await getQuote(s.ctx, quote.id)).lines;
    const [mill] = line.operations;
    // Run time 6 → 5 min, setup and description too; the work center and its rate stay
    await updateOperation(s.ctx, mill.id, { description: "Mill op 1", setupHours: "2", runMinutesPerPiece: "5" });
    await updateOutsideService(s.ctx, line.outside[0].id, { description: "Anodize black", vendor: "Plating Co", costPerPiece: "2.5", lotCharge: "80" });
    await updateLineRow(s.ctx, line.id, { materialCostPerPiece: "10", markupPercent: "30" });
    [line] = (await getQuote(s.ctx, quote.id)).lines;
    expect([line.operations[0].description, line.operations[0].setupHours, line.operations[0].runMinutesPerPiece, line.operations[0].hourlyRate])
      .toEqual(["Mill op 1", "2", "5", "95.00"]);
    expect([line.outside[0].description, line.outside[0].costPerPiece, line.outside[0].lotCharge]).toEqual(["Anodize black", "2.5", "80.00"]);
    expect([line.materialCostPerPiece, line.markups.markupMaterial, line.markups.markupInHouse]).toEqual(["10", "30", "30"]);
    await expect(updateOperation(s.ctx, mill.id, { setupHours: "x", runMinutesPerPiece: "1" })).rejects.toThrow();

    // Another company can't touch them
    const other = await shop("B");
    await expect(updateOperation(other.ctx, mill.id, { setupHours: "1", runMinutesPerPiece: "1" })).rejects.toThrow(UserFacingError);
    await expect(updateOutsideService(other.ctx, line.outside[0].id, { description: "X", costPerPiece: "1", lotCharge: "1" })).rejects.toThrow(UserFacingError);

    // Sent quotes are locked
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await expect(updateOperation(s.ctx, mill.id, { setupHours: "1", runMinutesPerPiece: "1" })).rejects.toThrow(UserFacingError);
    await expect(updateLineRow(s.ctx, line.id, { materialCostPerPiece: "1", markupPercent: "1" })).rejects.toThrow(UserFacingError);
  });
});

describe("building a quote", () => {
  it("numbers quotes per company starting at 1001", async () => {
    const a = await shop("A");
    const b = await shop("B");
    expect((await createQuote(a.ctx, a.customer.id)).number).toBe(1001);
    expect((await createQuote(a.ctx, a.customer.id)).number).toBe(1002);
    expect((await createQuote(b.ctx, b.customer.id)).number).toBe(1001);
  });

  it("prices each quantity from the line's steps, material and outside services", async () => {
    const s = await shop();
    const { quote } = await buildQuote(s);
    const q = await getQuote(s.ctx, quote.id);
    const [line] = q.lines;
    expect(line.operations.map((o) => [o.sequence, o.workCenter.name, o.hourlyRate])).toEqual([
      [10, "Mill", "95.00"],
      [20, "Deburr", "40.00"],
    ]);
    expect(line.quantities.map((x) => [x.quantity, x.price.unitPrice, x.price.total])).toEqual([
      [10, "58.56", "585.60"],
      [100, "34.09", "3409.00"],
    ]);
    const list = await listQuotes(s.ctx);
    expect(list[0]).toMatchObject({ number: 1001, value: "585.60", lineCount: 1, status: "DRAFT" });
  });

  it("keeps the rate a step was quoted at when the work center rate changes later", async () => {
    const s = await shop();
    const { quote } = await buildQuote(s);
    await updateWorkCenter(s.ctx, s.mill.id, { name: "Mill", hourlyRate: "150" });
    const q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].operations[0].hourlyRate).toBe("95.00");
    expect(q.lines[0].quantities[0].price.unitPrice).toBe("58.56");
  });

  it("supports price overrides, duplicate-quantity checks and removing items", async () => {
    const s = await shop();
    const { quote, line } = await buildQuote(s);
    let q = await getQuote(s.ctx, quote.id);
    const ten = q.lines[0].quantities[0];
    await setQuantityOverride(s.ctx, ten.id, "60");
    q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].quantities[0].price).toMatchObject({ unitPrice: "60.00", calculatedUnitPrice: "58.56", overridden: true });
    await setQuantityOverride(s.ctx, ten.id, "");
    q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].quantities[0].price.overridden).toBe(false);

    await expect(addQuantity(s.ctx, line.id, { quantity: "10" })).rejects.toThrow(UserFacingError);
    await expect(addQuantity(s.ctx, line.id, { quantity: "0" })).rejects.toThrow();
    await expect(addQuantity(s.ctx, line.id, { quantity: "2.5" })).rejects.toThrow();

    await removeOperation(s.ctx, q.lines[0].operations[1].id);
    await removeOutsideService(s.ctx, q.lines[0].outside[0].id);
    await removeQuantity(s.ctx, q.lines[0].quantities[1].id);
    q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].operations).toHaveLength(1);
    expect(q.lines[0].outside).toHaveLength(0);
    expect(q.lines[0].quantities).toHaveLength(1);
    await removeLine(s.ctx, line.id);
    expect((await getQuote(s.ctx, quote.id)).lines).toHaveLength(0);
  });

  it("rejects bad inputs", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.part.id);
    await expect(updateLineCosts(s.ctx, line.id, { materialCostPerPiece: "-1", markupPercent: "25" })).rejects.toThrow();
    await expect(updateLineCosts(s.ctx, line.id, { materialCostPerPiece: "1.23456", markupPercent: "25" })).rejects.toThrow();
    await expect(addOperation(s.ctx, line.id, { workCenterId: s.mill.id, setupHours: "abc", runMinutesPerPiece: "1" })).rejects.toThrow();
    await expect(addOutsideService(s.ctx, line.id, { description: " ", costPerPiece: "1", lotCharge: "" })).rejects.toThrow();
    await expect(updateQuoteHeader(s.ctx, quote.id, { validUntil: "2026-13-45" })).rejects.toThrow();
  });

  it("only allows parts of the quote's customer, and active ones", async () => {
    const s = await shop();
    const other = await createCustomer(s.ctx, { name: "Other", paymentTerms: "NET_30" });
    const otherPart = await createPart(s.ctx, { customerId: other.id, partNumber: "X", description: "X" });
    const quote = await createQuote(s.ctx, s.customer.id);
    await expect(addLine(s.ctx, quote.id, otherPart.id)).rejects.toThrow("different customer");
    await setPartActive(s.ctx, s.part.id, false);
    await expect(addLine(s.ctx, quote.id, s.part.id)).rejects.toThrow("archived");
  });
});

describe("quote status", () => {
  it("must have parts and quantities before it can be sent", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    await expect(setQuoteStatus(s.ctx, quote.id, "SENT")).rejects.toThrow("at least one part");
    await addLine(s.ctx, quote.id, s.part.id);
    await expect(setQuoteStatus(s.ctx, quote.id, "SENT")).rejects.toThrow("Add a quantity for VB-1");
  });

  it("follows Draft → Sent → Won/Lost, and locks sent quotes", async () => {
    const s = await shop();
    const { quote, line } = await buildQuote(s);
    await expect(setQuoteStatus(s.ctx, quote.id, "WON")).rejects.toThrow(UserFacingError);
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    let q = await getQuote(s.ctx, quote.id);
    expect(q.status).toBe("SENT");
    expect(q.sentAt).toBeInstanceOf(Date);

    // Sent quotes can't be edited
    await expect(addQuantity(s.ctx, line.id, { quantity: "50" })).rejects.toThrow("Only draft quotes");
    await expect(updateLineCosts(s.ctx, line.id, { materialCostPerPiece: "1", markupPercent: "1" })).rejects.toThrow("Only draft quotes");
    await expect(updateQuoteHeader(s.ctx, quote.id, { notes: "x" })).rejects.toThrow("Only draft quotes");
    await expect(removeOperation(s.ctx, q.lines[0].operations[0].id)).rejects.toThrow("Only draft quotes");

    await setQuoteStatus(s.ctx, quote.id, "WON");
    q = await getQuote(s.ctx, quote.id);
    expect(q.status).toBe("WON");
    expect(q.decidedAt).toBeInstanceOf(Date);
    await expect(setQuoteStatus(s.ctx, quote.id, "LOST")).rejects.toThrow(UserFacingError);

    await setQuoteStatus(s.ctx, quote.id, "SENT"); // reopen
    await setQuoteStatus(s.ctx, quote.id, "DRAFT");
    await expect(addQuantity(s.ctx, line.id, { quantity: "50" })).resolves.toBeTruthy();
    expect((await listQuotes(s.ctx, { status: "DRAFT" }))).toHaveLength(1);
    expect((await listQuotes(s.ctx, { search: "q-1001" }))).toHaveLength(1);
  });

  it("is off limits to Shop Floor", async () => {
    const s = await shop();
    const floor = { ...s.ctx, role: "SHOP_FLOOR" as const };
    await expect(listQuotes(floor)).rejects.toThrow(ForbiddenError);
    await expect(createQuote(floor, s.customer.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("quote data isolation", () => {
  it("a company cannot see or change another company's quotes, or use its records", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const { quote: qb, line: lb } = await buildQuote(b);
    const qbFull = await getQuote(b.ctx, qb.id);

    expect(await listQuotes(a.ctx)).toHaveLength(0);
    await expect(getQuote(a.ctx, qb.id)).rejects.toThrow(UserFacingError);
    await expect(updateQuoteHeader(a.ctx, qb.id, { notes: "x" })).rejects.toThrow(UserFacingError);
    await expect(setQuoteStatus(a.ctx, qb.id, "SENT")).rejects.toThrow(UserFacingError);
    await expect(addLine(a.ctx, qb.id, a.part.id)).rejects.toThrow(UserFacingError);
    await expect(updateLineCosts(a.ctx, lb.id, { materialCostPerPiece: "0", markupPercent: "0" })).rejects.toThrow(UserFacingError);
    await expect(addQuantity(a.ctx, lb.id, { quantity: "5" })).rejects.toThrow(UserFacingError);
    await expect(removeQuantity(a.ctx, qbFull.lines[0].quantities[0].id)).rejects.toThrow(UserFacingError);
    await expect(removeOperation(a.ctx, qbFull.lines[0].operations[0].id)).rejects.toThrow(UserFacingError);
    await expect(removeLine(a.ctx, lb.id)).rejects.toThrow(UserFacingError);

    // A's quote can't use B's customer, part or work center
    await expect(createQuote(a.ctx, b.customer.id)).rejects.toThrow(UserFacingError);
    const qa = await createQuote(a.ctx, a.customer.id);
    await expect(addLine(a.ctx, qa.id, b.part.id)).rejects.toThrow(UserFacingError);
    const la = await addLine(a.ctx, qa.id, a.part.id);
    await expect(addOperation(a.ctx, la.id, { workCenterId: b.mill.id, setupHours: "1", runMinutesPerPiece: "1" })).rejects.toThrow(UserFacingError);

    const after = await getQuote(b.ctx, qb.id);
    expect(after.lines[0].quantities.map((x) => x.price.total)).toEqual(qbFull.lines[0].quantities.map((x) => x.price.total));
  });

  it("the database refuses quote rows linked across companies", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const qa = await createQuote(a.ctx, a.customer.id);
    await expect(
      db.quote.create({ data: { companyId: a.ctx.companyId, customerId: b.customer.id, number: 5000 } }),
    ).rejects.toThrow(/foreign key/i);
    await expect(
      db.quoteLine.create({ data: { companyId: a.ctx.companyId, quoteId: qa.id, partId: b.part.id, sortOrder: 1 } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
