import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addPartOperation } from "@/server/services/bom";
import { createWorkCenter } from "@/server/services/work-centers";
import { cancelJob, createJob, getJob, listJobs, suggestedStockQuantity, updateJobDetails } from "@/server/services/jobs";
import { completeStep, reopenStep } from "@/server/services/shop-floor";
import { adjustStock, getPartStock } from "@/server/services/inventory";
import { addSalesOrderLine, createSalesOrder, getSalesOrder, releaseLine } from "@/server/services/sales-orders";
import { createShipment, shippingCandidates as shippableFor } from "@/server/services/shipping";
import { jobCostReport } from "@/server/services/job-cost-report";
import { splitFinished, suggestStock } from "@/server/services/job-finish";
import { buyOutsideSteps, makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const D = (v: string | number) => new Prisma.Decimal(v);

/** A part whose only cost is an outside step at $2.00 per piece, so the cost per piece is easy to check. */
async function shop(name = "A", part: { makeLotQty?: string; reorderPoint?: string } = {}) {
  const ctx = { ...(await makeCompany(name)), userName: "Pat", timeZone: "UTC" };
  const customer = await createCustomer(ctx, { name: `${name} Hydraulics`, paymentTerms: "NET_30" });
  await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const p = await createPart(ctx, { partNumber: "PIN-1", revision: "A", description: "Pin", ...part });
  await addPartOperation(ctx, p.id, { kind: "OUTSIDE", description: "Turn", costPerPiece: "2", lotCharge: "0", setupHours: "0", runMinutesPerPiece: "0" });
  return { ctx, customer, part: p };
}

async function finish(ctx: Awaited<ReturnType<typeof shop>>["ctx"], jobId: string, good: string) {
  // The outside step's cost reaches the job when its PO line is received.
  await buyOutsideSteps(ctx, jobId);
  const job = await getJob(ctx, jobId);
  for (const op of job.operations) await completeStep(ctx, op.id, good, true);
  return job;
}

describe("the rules (no database, hand-checked)", () => {
  it("good pieces fill the order first; the rest go to stock", () => {
    const job = { quantity: 15, stockQuantity: 5 };
    expect(splitFinished(15, job)).toEqual({ forOrder: 10, toStock: 5 });
    expect(splitFinished(12, job)).toEqual({ forOrder: 10, toStock: 2 });
    expect(splitFinished(8, job)).toEqual({ forOrder: 8, toStock: 0 });
    expect(splitFinished(17, job)).toEqual({ forOrder: 10, toStock: 7 }); // over-run goes to stock too
    expect(splitFinished(12, { quantity: 10, stockQuantity: 0 })).toEqual({ forOrder: 10, toStock: 2 });
  });

  it("suggests stock from the reorder point and the standard make quantity", () => {
    const part = (onHand: string, reorderPoint: string | null, lot: string | null) => ({
      onHand: D(onHand), reorderPoint: reorderPoint ? D(reorderPoint) : null, makeLotQty: lot ? D(lot) : null,
    });
    expect(suggestStock(10, part("0", null, "25"), 0).quantity).toBe(15); // round 10 up to 25
    expect(suggestStock(30, part("0", null, "25"), 0).quantity).toBe(20); // 30 → 50
    expect(suggestStock(10, part("3", "8", null), 0).quantity).toBe(5); // back up to the reorder point
    expect(suggestStock(10, part("3", "8", null), 5).quantity).toBe(0); // already being made
    expect(suggestStock(10, part("3", "8", "25"), 0).quantity).toBe(15); // 10 + 5 = 15 → 25
    expect(suggestStock(10, part("0", null, null), 0)).toEqual({ quantity: 0, reason: expect.stringContaining("No extra") });
    expect(suggestStock(10, part("0", null, "25"), 0).reason).toContain("standard make quantity of 25");
  });
});

describe("a job for an order plus stock", () => {
  it("makes 15 (10 + 5); finishing puts 5 into stock at the job's cost per piece; 10 are left to ship", async () => {
    const s = await shop();
    const job = await createJob(s.ctx, {
      customerId: s.customer.id, partId: s.part.id, quantity: "10", stockQuantity: "5", unitPrice: "9", dueDate: "2099-01-10",
    });
    let j = await getJob(s.ctx, job.id);
    expect([j.quantity, j.orderQuantity, j.stockQuantity, j.total]).toEqual([15, 10, 5, "90.00"]);
    // The order line is for 10.
    const so = await getSalesOrder(s.ctx, j.salesOrder!.id);
    expect(so.lines[0]).toMatchObject({ quantity: 10, released: 10 });
    expect(so.lines[0].jobs[0]).toMatchObject({ quantity: 10, stockQuantity: 5 });

    await finish(s.ctx, job.id, "15");
    j = await getJob(s.ctx, job.id);
    expect(j.status).toBe("COMPLETE");
    // Cost: outside $2 × 15 = $30 ÷ 15 good = $2.00 each; 5 into stock = $10.00
    let stock = await getPartStock(s.ctx, s.part.id);
    expect([stock.onHand, stock.value]).toEqual(["5", "10.00"]);
    expect(stock.lots[0].lotNumber).toBe(`J-${j.number}`);
    // Shipping offers the 10 for the order.
    const ship = await shippableFor(s.ctx, s.customer.id);
    expect(ship.jobs[0]).toMatchObject({ quantity: 10, remaining: 10 });
    await createShipment(s.ctx, { customerId: s.customer.id, shipDate: "2099-01-10", shipToName: "x", lines: [{ jobId: job.id, quantity: "10" }] });
    expect((await getJob(s.ctx, job.id)).status).toBe("SHIPPED");

    // Cost summary: revenue for the 10; the 5 in stock are credited back.
    const r = await jobCostReport(s.ctx, job.id);
    expect(r.revenue.orderValue).toBe("90.00");
    const stockRow = r.rows.find((x) => x.key === "stock")!;
    expect([stockRow.estimate, stockRow.actual]).toEqual(["-10.00", "-10.00"]);
    expect(r.totals.actual).toBe("20.00");
    stock = await getPartStock(s.ctx, s.part.id);
    expect(stock.onHand).toBe("5");
  });

  it("making fewer fills the order first; undoing the last step takes the stock back out (unless it's been used)", async () => {
    const s = await shop();
    const job = await createJob(s.ctx, {
      customerId: s.customer.id, partId: s.part.id, quantity: "10", stockQuantity: "5", unitPrice: "9", dueDate: "2099-01-10",
    });
    const j = await finish(s.ctx, job.id, "12");
    // $30 ÷ 12 good = $2.50 each; 2 into stock = $5.00
    expect(await getPartStock(s.ctx, s.part.id)).toMatchObject({ onHand: "2", value: "5.00" });
    expect((await shippableFor(s.ctx, s.customer.id)).jobs[0].remaining).toBe(10);

    await reopenStep(s.ctx, j.operations[0].id);
    expect((await getJob(s.ctx, job.id)).status).toBe("IN_PROGRESS");
    expect((await getPartStock(s.ctx, s.part.id)).onHand).toBe("0");
    await completeStep(s.ctx, j.operations[0].id, "8");
    expect((await getPartStock(s.ctx, s.part.id)).onHand).toBe("0"); // 8 good: all for the order, short 2
    await reopenStep(s.ctx, j.operations[0].id);
    await completeStep(s.ctx, j.operations[0].id, "15");
    expect((await getPartStock(s.ctx, s.part.id)).onHand).toBe("5");

    // Once some of that stock is used, the job can't be reopened.
    await adjustStock(s.ctx, s.part.id, { direction: "remove", quantity: "1", reason: "Count correction" });
    await expect(reopenStep(s.ctx, j.operations[0].id)).rejects.toThrow("already been used");
    expect((await getJob(s.ctx, job.id)).status).toBe("COMPLETE");
  });

  it("releasing an order line with extra for stock; changing the stock quantity on the job", async () => {
    const s = await shop("A", { makeLotQty: "25" });
    const so = await createSalesOrder(s.ctx, { customerId: s.customer.id });
    const line = await addSalesOrderLine(s.ctx, so.id, { partId: s.part.id, quantity: "10", unitPrice: "9" });
    expect(await suggestedStockQuantity(s.ctx, s.part.id, 10)).toMatchObject({ quantity: 15 });
    const job = await releaseLine(s.ctx, line.id, { quantity: "10", stockQuantity: "15", dueDate: "2099-02-01" });
    let j = await getJob(s.ctx, job.id);
    expect([j.quantity, j.orderQuantity, j.stockQuantity]).toEqual([25, 10, 15]);
    expect((await getSalesOrder(s.ctx, so.id)).lines[0]).toMatchObject({ released: 10, toRelease: 0 });

    await updateJobDetails(s.ctx, job.id, { dueDate: "2099-02-01", stockQuantity: "5" });
    j = await getJob(s.ctx, job.id);
    expect([j.quantity, j.orderQuantity, j.stockQuantity]).toEqual([15, 10, 5]);
    await updateJobDetails(s.ctx, job.id, { dueDate: "2099-02-02" }); // stock left out: unchanged
    expect((await getJob(s.ctx, job.id)).quantity).toBe(15);
    await expect(updateJobDetails(s.ctx, job.id, { dueDate: "2099-02-02", stockQuantity: "-1" })).rejects.toThrow();
  });
});

describe("stock-only jobs", () => {
  it("have no customer or order, never ship, put every good piece into stock and leave the active list when done", async () => {
    const s = await shop();
    const job = await createJob(s.ctx, { purpose: "stock", partId: s.part.id, quantity: "20", dueDate: "2099-03-01" });
    let j = await getJob(s.ctx, job.id);
    expect([j.customer, j.salesOrder, j.quantity, j.orderQuantity, j.stockQuantity]).toEqual([null, null, 20, 0, 20]);
    expect((await listJobs(s.ctx, { status: "ACTIVE" })).map((x) => x.id)).toContain(job.id);
    await updateJobDetails(s.ctx, job.id, { dueDate: "2099-03-01", stockQuantity: "18" });
    expect((await getJob(s.ctx, job.id)).quantity).toBe(18);

    await finish(s.ctx, job.id, "18");
    j = await getJob(s.ctx, job.id);
    expect(j.status).toBe("COMPLETE");
    expect(await getPartStock(s.ctx, s.part.id)).toMatchObject({ onHand: "18", value: "36.00" });
    expect((await listJobs(s.ctx, { status: "ACTIVE" })).map((x) => x.id)).not.toContain(job.id);
    expect((await shippableFor(s.ctx, s.customer.id)).jobs).toHaveLength(0);
  });

  it("need a part record; quick items can't be made for stock", async () => {
    const s = await shop();
    await expect(createJob(s.ctx, { purpose: "stock", quantity: "5", dueDate: "2099-03-01" } as never)).rejects.toThrow();
    await expect(
      createJob(s.ctx, { customerId: s.customer.id, freeformDescription: "Bracket", quantity: "5", stockQuantity: "2", unitPrice: "1", dueDate: "2099-03-01" }),
    ).rejects.toThrow("Only part records");
    const cancelled = await createJob(s.ctx, { purpose: "stock", partId: s.part.id, quantity: "5", dueDate: "2099-03-01" });
    await cancelJob(s.ctx, cancelled.id);
  });
});
