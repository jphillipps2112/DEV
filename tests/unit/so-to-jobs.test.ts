import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addPartOperation } from "@/server/services/bom";
import { getJob } from "@/server/services/jobs";
import {
  addSalesOrderLine, cancelSalesOrder, createSalesOrder, getSalesOrder, linesToRelease, releaseAllLines, releaseLine,
} from "@/server/services/sales-orders";
import { UserFacingError } from "@/server/services/errors";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat", timeZone: "UTC" };
  const customer = await createCustomer(ctx, { name: `${name} Hydraulics`, paymentTerms: "NET_30" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "4" });
  return { ctx, customer, part };
}

describe("jobs from a sales order", () => {
  it("Create jobs: one job per line for what's left, due on the line's promise date (or the order's)", async () => {
    const s = await shop();
    const so = await createSalesOrder(s.ctx, { customerId: s.customer.id, customerPo: "PO-1", promiseDate: "2099-03-10" });
    const l1 = await addSalesOrderLine(s.ctx, so.id, { partId: s.part.id, quantity: "100", unitPrice: "12.50" });
    await addSalesOrderLine(s.ctx, so.id, { freeformDescription: "Bracket", quantity: "20", unitPrice: "8", promiseDate: "2099-04-01" });
    await releaseLine(s.ctx, l1.id, { quantity: "40", dueDate: "2099-03-01" }); // 60 left on line 1

    const jobs = await releaseAllLines(s.ctx, so.id);
    expect(jobs).toHaveLength(2);
    const made = await Promise.all(jobs.map((j) => getJob(s.ctx, j.id)));
    expect(made.map((j) => [j.quantity, j.dueDate.toISOString().slice(0, 10), j.customerPo])).toEqual([
      [60, "2099-03-10", "PO-1"],
      [20, "2099-04-01", "PO-1"],
    ]);
    expect(made[0].operations).toHaveLength(1); // the part's routing came along
    const o = await getSalesOrder(s.ctx, so.id);
    expect(o.lines.map((l) => l.toRelease)).toEqual([0, 0]);
    await expect(releaseAllLines(s.ctx, so.id)).rejects.toThrow("Every line already has its jobs.");
  });

  it("asks for a promise date first, makes nothing on a cancelled order, and makes all or none", async () => {
    const s = await shop();
    const so = await createSalesOrder(s.ctx, { customerId: s.customer.id });
    await addSalesOrderLine(s.ctx, so.id, { partId: s.part.id, quantity: "5", unitPrice: "1", promiseDate: "2099-01-01" });
    await addSalesOrderLine(s.ctx, so.id, { partId: s.part.id, quantity: "5", unitPrice: "1" }); // no date anywhere
    await expect(releaseAllLines(s.ctx, so.id)).rejects.toThrow("Give line 2 (or the order) a promise date first");
    expect((await getSalesOrder(s.ctx, so.id)).lines.map((l) => l.released)).toEqual([0, 0]); // nothing made

    const other = await createSalesOrder(s.ctx, { customerId: s.customer.id, promiseDate: "2099-01-01" });
    await addSalesOrderLine(s.ctx, other.id, { partId: s.part.id, quantity: "5", unitPrice: "1" });
    await cancelSalesOrder(s.ctx, other.id);
    await expect(releaseAllLines(s.ctx, other.id)).rejects.toThrow("cancelled");
  });

  it("New job → From a sales order lists open lines still to release, searchable", async () => {
    const s = await shop();
    const so = await createSalesOrder(s.ctx, { customerId: s.customer.id, customerPo: "PO-77", promiseDate: "2099-03-10" });
    const l1 = await addSalesOrderLine(s.ctx, so.id, { partId: s.part.id, quantity: "10", unitPrice: "1" });
    await addSalesOrderLine(s.ctx, so.id, { freeformNumber: "BRK-7", freeformDescription: "Bracket", quantity: "4", unitPrice: "1" });
    const done = await createSalesOrder(s.ctx, { customerId: s.customer.id, customerPo: "PO-88", promiseDate: "2099-03-10" });
    const dl = await addSalesOrderLine(s.ctx, done.id, { partId: s.part.id, quantity: "3", unitPrice: "1" });
    await releaseLine(s.ctx, dl.id, { quantity: "3", dueDate: "2099-03-10" });

    expect((await linesToRelease(s.ctx)).map((w) => [w.orderLabel, w.line.lineNumber, w.line.toRelease])).toEqual([
      ["SO-1001", 1, 10], ["SO-1001", 2, 4],
    ]);
    expect((await linesToRelease(s.ctx, { q: "PO-77" })).length).toBe(2);
    expect((await linesToRelease(s.ctx, { q: "PO-88" })).length).toBe(0);
    await releaseLine(s.ctx, l1.id, { quantity: "4", dueDate: "2099-03-10" });
    expect((await linesToRelease(s.ctx, { q: "VB-1" })).map((w) => w.line.toRelease)).toEqual([6]);
  });

  it("other companies and Shop Floor can't use them", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const so = await createSalesOrder(a.ctx, { customerId: a.customer.id, promiseDate: "2099-01-01" });
    await addSalesOrderLine(a.ctx, so.id, { partId: a.part.id, quantity: "5", unitPrice: "1" });
    expect(await linesToRelease(b.ctx)).toEqual([]);
    await expect(releaseAllLines(b.ctx, so.id)).rejects.toThrow(UserFacingError);
    await expect(releaseAllLines({ ...a.ctx, role: "SHOP_FLOOR" }, so.id)).rejects.toThrow(ForbiddenError);
    expect((await getSalesOrder(a.ctx, so.id)).lines[0].released).toBe(0);
  });
});
