import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addJobOperation, createJob } from "@/server/services/jobs";
import { completeStep, startStep } from "@/server/services/shop-floor";
import { createShipment } from "@/server/services/shipping";
import { addLine, addQuantity, createQuote, setQuoteStatus, updateLineCosts } from "@/server/services/quotes";
import { getDashboard } from "@/server/services/dashboard";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function busyShop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: `${name}-1`, description: "Bracket" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "100" });
  const job = (quantity: string, unitPrice: string, dueDate: string) =>
    createJob(ctx, { customerId: customer.id, partId: part.id, quantity, unitPrice, dueDate });
  const step = async (jobId: string) =>
    addJobOperation(ctx, jobId, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "", runMinutesPerPiece: "" });

  const late = await job("10", "5.00", "2000-01-01"); // 10 × $5 = $50 open
  const lateStep = await step(late.id);
  const soon = await job("4", "12.50", day(3)); // $50 open
  await step(soon.id);
  const later = await job("10", "10.00", day(30)); // ships 4 → 6 × $10 = $60 open, $40 shipped
  const laterStep = await step(later.id);
  await startStep(ctx, laterStep.id);
  const done = await job("2", "100.00", day(10)); // complete, ready to ship: $200 open
  const doneStep = await step(done.id);
  await completeStep(ctx, doneStep.id, "2");
  const shipped = await job("3", "1.00", day(5)); // fully shipped: not open, $3 shipped
  await createShipment(ctx, {
    customerId: customer.id, shipDate: day(0), shipToName: "x",
    lines: [{ jobId: later.id, quantity: "4" }, { jobId: shipped.id, quantity: "3" }],
  });

  // Quotes: one draft and one sent, each 10 pcs of a $10-cost part at 0% markup = $100
  for (const status of ["DRAFT", "SENT"] as const) {
    const q = await createQuote(ctx, customer.id);
    const line = await addLine(ctx, q.id, part.id);
    await updateLineCosts(ctx, line.id, { materialCostPerPiece: "10", markupPercent: "0" });
    await addQuantity(ctx, line.id, { quantity: "10" });
    if (status === "SENT") await setQuoteStatus(ctx, q.id, "SENT");
  }
  return { ctx, late, lateStep, soon, later, done };
}

describe("dashboard", () => {
  it("shows the workload and the money for the office", async () => {
    const s = await busyShop();
    const d = await getDashboard(s.ctx);
    expect(d.late.map((j) => j.number)).toEqual([s.late.number]);
    expect(d.dueThisWeek.map((j) => j.number)).toEqual([s.soon.number]);
    expect(d.inProgressCount).toBe(1);
    expect(d.openCount).toBe(3);
    expect(d.stepsReady).toBe(3); // late, soon and later each have one step to do
    expect(d.stepsRunning).toBe(1);
    expect(d.office).toMatchObject({
      draftCount: 1,
      draftValue: "100.00",
      sentValue: "100.00",
      openOrderValue: "360.00", // 50 + 50 + 60 + 200
      shippedThisMonth: { value: "43.00", shipments: 1 }, // 4 × $10 + 3 × $1
    });
    expect(d.office!.readyToShip.map((j) => j.number)).toEqual([s.done.number]);
    expect(d.office!.quotesAwaiting).toHaveLength(1);
  });

  it("finishing a late job takes it off the late list", async () => {
    const s = await busyShop();
    await completeStep(s.ctx, s.lateStep.id, "10");
    const d = await getDashboard(s.ctx);
    expect(d.late).toEqual([]);
    expect(d.office!.readyToShip).toHaveLength(2);
  });

  it("shop floor users see the workload but no quotes or money", async () => {
    const s = await busyShop();
    const d = await getDashboard({ ...s.ctx, role: "SHOP_FLOOR" });
    expect(d.office).toBeNull();
    expect(d.late[0].unitPrice).toBeNull();
    expect(JSON.stringify(d)).not.toMatch(/"(unitPrice|total)":"\d/);
  });

  it("only counts the company's own data", async () => {
    await busyShop("B");
    const a = await makeCompany("A");
    const d = await getDashboard(a);
    expect(d).toMatchObject({ late: [], dueThisWeek: [], openCount: 0, stepsReady: 0 });
    expect(d.office).toMatchObject({ draftCount: 0, openOrderValue: "0.00", shippedThisMonth: { value: "0.00", shipments: 0 } });
  });
});
