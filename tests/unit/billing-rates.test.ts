import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addPartOperation } from "@/server/services/bom";
import { createWorkCenter, setWorkCenterActive, updateWorkCenter } from "@/server/services/work-centers";
import {
  billingRateGrid, createBillingRate, listBillingRates, renameBillingRate, setBillingRateActive, setRateOnAllWorkCenters,
  workCenterRates,
} from "@/server/services/billing-rates";
import {
  addLine, addOperation, addQuantity, createQuote, getQuote, setLineBillingRate, setQuoteBillingRate, setQuoteStatus,
} from "@/server/services/quotes";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  await createBillingRate(ctx, { name: "Rush" });
  await createBillingRate(ctx, { name: "Best customer" });
  const [standard, rush, best] = await listBillingRates(ctx);
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95", rates: { [rush.id]: "140", [best.id]: "85.50" } });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40", rates: { [rush.id]: "60" } }); // no Best price
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  return { ctx, standard, rush, best, mill, deburr, customer };
}

const rates = (q: Awaited<ReturnType<typeof getQuote>>, i = 0) => q.lines[i].operations.map((o) => `${o.workCenter.name} ${o.hourlyRate}`);

describe("billing rate names", () => {
  it("start with Standard; can be added, renamed and stopped, but Standard always stays", async () => {
    const ctx = await makeCompany();
    expect((await listBillingRates(ctx)).map((r) => [r.name, r.isStandard])).toEqual([["Standard", true]]);
    await createBillingRate(ctx, { name: "Rush" });
    await expect(createBillingRate(ctx, { name: "Rush" })).rejects.toThrow("already exists");
    const [standard, rush] = await listBillingRates(ctx);
    await renameBillingRate(ctx, standard.id, { name: "Regular" });
    await renameBillingRate(ctx, rush.id, { name: "Need it now" });
    expect((await listBillingRates(ctx)).map((r) => r.name)).toEqual(["Regular", "Need it now"]);
    await expect(setBillingRateActive(ctx, standard.id, false)).rejects.toThrow("stays");
    await setBillingRateActive(ctx, rush.id, false);
    expect((await listBillingRates(ctx)).map((r) => r.name)).toEqual(["Regular"]);
    expect((await listBillingRates(ctx, { includeInactive: true })).length).toBe(2);
  });

  it("only Admins change them; Office can see them; Shop Floor can't", async () => {
    const ctx = await makeCompany();
    await expect(createBillingRate({ ...ctx, role: "OFFICE" }, { name: "Rush" })).rejects.toThrow(ForbiddenError);
    expect((await listBillingRates({ ...ctx, role: "OFFICE" })).length).toBe(1);
    await expect(listBillingRates({ ...ctx, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });
});

describe("prices per work center", () => {
  it("saves, changes and clears a work center's price per rate; blank falls back to Standard", async () => {
    const s = await shop();
    let grid = await billingRateGrid(s.ctx);
    expect(grid.rates.map((r) => r.name)).toEqual(["Standard", "Rush", "Best customer"]);
    expect(grid.rows.map((w) => [w.name, ...w.prices])).toEqual([
      ["Deburr", "40.00", "60.00", null],
      ["Mill", "95.00", "140.00", "85.50"],
    ]);
    await updateWorkCenter(s.ctx, s.mill.id, { name: "Mill", hourlyRate: "100", rates: { [s.rush.id]: "", [s.best.id]: "90" } });
    expect((await workCenterRates(s.ctx, s.mill.id)).map((r) => [r.name, r.rate])).toEqual([["Rush", null], ["Best customer", "90.00"]]);
    // Leaving rates out of a save keeps them.
    await updateWorkCenter(s.ctx, s.mill.id, { name: "Mill", hourlyRate: "100" });
    grid = await billingRateGrid(s.ctx);
    expect(grid.rows[1].prices).toEqual(["100.00", null, "90.00"]);
    await expect(updateWorkCenter(s.ctx, s.mill.id, { name: "Mill", hourlyRate: "100", rates: { [s.best.id]: "abc" } })).rejects.toThrow("Best customer");
  });

  it("a new rate can be priced on every work center at once, then changed on one; an existing rate can be reset on all", async () => {
    const s = await shop();
    const inactive = await createWorkCenter(s.ctx, { name: "Old lathe", hourlyRate: "50" });
    await setWorkCenterActive(s.ctx, inactive.id, false);

    expect((await createBillingRate(s.ctx, { name: "Weekend", amount: "125" })).count).toBe(2);
    const weekend = (await listBillingRates(s.ctx)).find((r) => r.name === "Weekend")!;
    await updateWorkCenter(s.ctx, s.deburr.id, { name: "Deburr", hourlyRate: "40", rates: { [weekend.id]: "70" } });
    let grid = await billingRateGrid(s.ctx);
    expect(grid.rows.map((w) => w.prices[3])).toEqual(["70.00", "125.00"]); // Deburr, Mill
    expect((await workCenterRates(s.ctx, inactive.id)).find((r) => r.name === "Weekend")!.rate).toBeNull(); // inactive left out

    expect(await setRateOnAllWorkCenters(s.ctx, s.best.id, "88")).toBe(2);
    grid = await billingRateGrid(s.ctx);
    expect(grid.rows.map((w) => w.prices[2])).toEqual(["88.00", "88.00"]);
    await expect(setRateOnAllWorkCenters(s.ctx, s.standard.id, "88")).rejects.toThrow("own hourly rate");
    await expect(setRateOnAllWorkCenters(s.ctx, s.best.id, "lots")).rejects.toThrow("dollar amount");
    await expect(createBillingRate(s.ctx, { name: "Bad", amount: "x" })).rejects.toThrow("dollar amount");
    await expect(setRateOnAllWorkCenters({ ...s.ctx, role: "OFFICE" }, s.best.id, "1")).rejects.toThrow(ForbiddenError);
  });

  it("won't take another company's rate", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await expect(updateWorkCenter(a.ctx, a.mill.id, { name: "Mill", hourlyRate: "95", rates: { [b.rush.id]: "1" } })).rejects.toThrow("no longer exists");
    expect((await billingRateGrid(b.ctx)).rows.find((w) => w.name === "Mill")!.prices).toEqual(["95.00", "140.00", "85.50"]);
  });
});

describe("quotes pick a billing rate", () => {
  it("prices steps at the quote's rate, a line can override, and changing a rate re-prices the steps", async () => {
    const s = await shop();
    const part = await createPart(s.ctx, { customerId: s.customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
    await addPartOperation(s.ctx, part.id, { kind: "WORK_CENTER", workCenterId: s.mill.id, setupHours: "1", runMinutesPerPiece: "6" });
    await addPartOperation(s.ctx, part.id, { kind: "WORK_CENTER", workCenterId: s.deburr.id, setupHours: "0", runMinutesPerPiece: "3" });
    const quote = await createQuote(s.ctx, s.customer.id);

    // A new quote uses Standard.
    const first = await addLine(s.ctx, quote.id, part.id);
    expect(rates(await getQuote(s.ctx, quote.id))).toEqual(["Mill 95.00", "Deburr 40.00"]);

    // The whole quote at Rush: existing steps re-priced, new lines priced at Rush.
    await setQuoteBillingRate(s.ctx, quote.id, s.rush.id);
    await addLine(s.ctx, quote.id, part.id);
    let q = await getQuote(s.ctx, quote.id);
    expect(q.billingRate?.name).toBe("Rush");
    expect(rates(q, 0)).toEqual(["Mill 140.00", "Deburr 60.00"]);
    expect(rates(q, 1)).toEqual(["Mill 140.00", "Deburr 60.00"]);

    // One line at Best customer; Deburr has no Best price, so it charges its Standard price.
    await setLineBillingRate(s.ctx, first.id, s.best.id);
    await addOperation(s.ctx, first.id, { workCenterId: s.mill.id, setupHours: "0", runMinutesPerPiece: "1" });
    q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].billingRate?.name).toBe("Best customer");
    expect(rates(q, 0)).toEqual(["Mill 85.50", "Deburr 40.00", "Mill 85.50"]);

    // Changing the quote's rate leaves the line with its own rate alone.
    await setQuoteBillingRate(s.ctx, quote.id, s.standard.id);
    q = await getQuote(s.ctx, quote.id);
    expect(rates(q, 0)).toEqual(["Mill 85.50", "Deburr 40.00", "Mill 85.50"]);
    expect(rates(q, 1)).toEqual(["Mill 95.00", "Deburr 40.00"]);

    // Picking Standard on a line overrides a Rush quote; "same as the quote" (null) follows the quote again.
    await setQuoteBillingRate(s.ctx, quote.id, s.rush.id);
    await setLineBillingRate(s.ctx, first.id, s.standard.id);
    expect(rates(await getQuote(s.ctx, quote.id), 0)).toEqual(["Mill 95.00", "Deburr 40.00", "Mill 95.00"]);
    await setLineBillingRate(s.ctx, first.id, null);
    expect(rates(await getQuote(s.ctx, quote.id), 0)).toEqual(["Mill 140.00", "Deburr 60.00", "Mill 140.00"]);
  });

  it("the price follows the rate (hand-checked)", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const part = await createPart(s.ctx, { customerId: s.customer.id, partNumber: "P-1", revision: "A", description: "Pin" });
    const line = await addLine(s.ctx, quote.id, part.id);
    // 1 h setup + 6 min/pc on the Mill, 10 pieces = 2 h. Material 0, markup 25% (company default).
    await addOperation(s.ctx, line.id, { workCenterId: s.mill.id, setupHours: "1", runMinutesPerPiece: "6" });
    await addQuantity(s.ctx, line.id, { quantity: "10" });
    let p = (await getQuote(s.ctx, quote.id)).lines[0].quantities[0].price;
    expect([p.cost, p.unitPrice]).toEqual(["190.00", "23.75"]); // 2 × 95 = 190; × 1.25 ÷ 10
    await setQuoteBillingRate(s.ctx, quote.id, s.rush.id);
    p = (await getQuote(s.ctx, quote.id)).lines[0].quantities[0].price;
    expect([p.cost, p.unitPrice]).toEqual(["280.00", "35.00"]); // 2 × 140 = 280; × 1.25 ÷ 10
  });

  it("refuses rates no longer used (unless already on the quote), other companies' rates, and sent quotes", async () => {
    const s = await shop("A");
    const other = await shop("B");
    const quote = await createQuote(s.ctx, s.customer.id);
    await setQuoteBillingRate(s.ctx, quote.id, s.best.id);
    await setBillingRateActive(s.ctx, s.best.id, false);
    await setQuoteBillingRate(s.ctx, quote.id, s.best.id); // already there: fine
    await setQuoteBillingRate(s.ctx, quote.id, s.rush.id);
    await expect(setQuoteBillingRate(s.ctx, quote.id, s.best.id)).rejects.toThrow("no longer used");
    await expect(setQuoteBillingRate(s.ctx, quote.id, other.rush.id)).rejects.toThrow("Choose a billing rate");
    const part = await createPart(s.ctx, { customerId: s.customer.id, partNumber: "P-1", revision: "A", description: "Pin" });
    const line = await addLine(s.ctx, quote.id, part.id);
    await addQuantity(s.ctx, line.id, { quantity: "1" });
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await expect(setQuoteBillingRate(s.ctx, quote.id, s.standard.id)).rejects.toThrow("Only draft quotes");
    await expect(setLineBillingRate(s.ctx, line.id, s.standard.id)).rejects.toThrow("Only draft quotes");
  });
});
