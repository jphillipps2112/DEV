import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer, setCustomerActive } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addLine, addOperation, addQuantity, createQuote, setQuoteStatus, updateLineCosts } from "@/server/services/quotes";
import { addPartOperation } from "@/server/services/bom";
import { cancelJob, createJob, getJob, updateJobDetails } from "@/server/services/jobs";
import { createShipment } from "@/server/services/shipping";
import {
  addSalesOrderLine, cancelSalesOrder, createSalesOrder, createSalesOrderFromQuote, getSalesOrder, listSalesOrders,
  releaseLine, removeSalesOrderLine, reopenSalesOrder, salesOrdersForQuote, updateSalesOrder, updateSalesOrderLine,
} from "@/server/services/sales-orders";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat", timeZone: "UTC" };
  const customer = await createCustomer(ctx, {
    name: `${name} Hydraulics`, paymentTerms: "NET_45", shippingLine1: "100 Industrial Pkwy", shippingCity: "Dayton",
  });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "4" });
  return { ctx, customer, mill, part };
}

describe("sales orders", () => {
  it("entered by hand: header with dates and ship-to, lines, release in two jobs, ship", async () => {
    const { ctx, customer, part } = await shop();
    const so = await createSalesOrder(ctx, {
      customerId: customer.id, customerPo: "PO-45123", needBy: "2099-03-01", promiseDate: "2099-03-10", notes: "Certs required",
    });
    expect(so.number).toBe(1001);
    const line = await addSalesOrderLine(ctx, so.id, { partId: part.id, quantity: "500", unitPrice: "12.50" });
    await addSalesOrderLine(ctx, so.id, {
      freeformNumber: "BRK-7", freeformDescription: "Bracket per sketch", quantity: "20", unitPrice: "8", promiseDate: "2099-04-01",
    });
    let o = await getSalesOrder(ctx, so.id);
    expect(o).toMatchObject({
      label: "SO-1001", customerPo: "PO-45123", statusLabel: "Open", total: "6410.00", enteredByName: "Pat",
      paymentTerms: "NET_45", shipTo: { name: "A Hydraulics", line1: "100 Industrial Pkwy", city: "Dayton" },
    });
    // Lines take the header's dates unless they have their own
    expect(o.lines.map((l) => [l.lineNumber, l.total, day(l.needBy), day(l.promiseDate), l.progress])).toEqual([
      [1, "6250.00", "2099-03-01", "2099-03-10", "NOT_RELEASED"],
      [2, "160.00", "2099-03-01", "2099-04-01", "NOT_RELEASED"],
    ]);

    // Release 250 now, 250 later; the job carries the price, PO, due date and the part's routing
    const j1 = await releaseLine(ctx, line.id, { quantity: "250", dueDate: "2099-03-10" });
    o = await getSalesOrder(ctx, so.id);
    expect(o.lines[0]).toMatchObject({ released: 250, toRelease: 250, progress: "PARTLY_RELEASED" });
    expect(o.statusLabel).toBe("In work");
    const job = await getJob(ctx, j1.id);
    expect(job).toMatchObject({
      quantity: 250, unitPrice: "12.50", customerPo: "PO-45123",
      salesOrder: { label: "SO-1001", lineNumber: 1, customerPo: "PO-45123" },
    });
    expect(job.operations).toHaveLength(1);
    expect(day(job.salesOrder!.needBy)).toBe("2099-03-01");
    expect(day(job.salesOrder!.promiseDate)).toBe("2099-03-10");
    const j2 = await releaseLine(ctx, line.id, { quantity: "250", dueDate: "2099-03-20" });
    expect((await getSalesOrder(ctx, so.id)).lines[0].progress).toBe("RELEASED");
    // A cancelled job no longer counts as released
    await cancelJob(ctx, j2.id);
    expect((await getSalesOrder(ctx, so.id)).lines[0]).toMatchObject({ released: 250, toRelease: 250 });

    // Ship the first 250 + make the rest; line shipped once 500 have gone
    const j3 = await releaseLine(ctx, line.id, { quantity: "250", dueDate: "2099-03-20" });
    for (const j of [j1, j3]) {
      await createShipment(ctx, {
        customerId: customer.id, shipDate: "2099-03-09", shipToName: "A Hydraulics", lines: [{ jobId: j.id, quantity: "250" }],
      });
    }
    o = await getSalesOrder(ctx, so.id);
    expect(o.lines[0]).toMatchObject({ shipped: 500, progress: "SHIPPED" });
    expect(o.statusLabel).toBe("In work"); // line 2 still to do

    // Lines with jobs stay; empty lines can go
    await expect(removeSalesOrderLine(ctx, line.id)).rejects.toThrow("has jobs");
    await removeSalesOrderLine(ctx, o.lines[1].id);
    expect((await getSalesOrder(ctx, so.id)).statusLabel).toBe("Shipped");
  });

  it("changing the PO on the order (or on a job) changes it everywhere; lines can be changed", async () => {
    const { ctx, customer, part } = await shop();
    const so = await createSalesOrder(ctx, { customerId: customer.id, customerPo: "PO-1" });
    const line = await addSalesOrderLine(ctx, so.id, { partId: part.id, quantity: "10", unitPrice: "5" });
    const job = await releaseLine(ctx, line.id, { quantity: "10", dueDate: "2099-01-01" });
    await updateSalesOrder(ctx, so.id, {
      customerPo: "PO-2", needBy: "2099-01-05", shipToName: "Dock 4", shipToCity: "Troy", paymentTerms: "NET_30",
    });
    expect((await getJob(ctx, job.id)).customerPo).toBe("PO-2");
    expect((await getSalesOrder(ctx, so.id)).shipTo).toMatchObject({ name: "Dock 4", city: "Troy", line1: null });
    await updateJobDetails(ctx, job.id, { dueDate: "2099-01-02", customerPo: "PO-3" });
    expect((await getSalesOrder(ctx, so.id)).customerPo).toBe("PO-3");

    await updateSalesOrderLine(ctx, line.id, { quantity: "12", unitPrice: "4.75", promiseDate: "2099-02-01" });
    const l = (await getSalesOrder(ctx, so.id)).lines[0];
    expect(l).toMatchObject({ quantity: 12, unitPrice: "4.75", total: "57.00", released: 10, toRelease: 2 });
    expect((await getJob(ctx, job.id)).unitPrice).toBe("5.00"); // jobs keep the price they were made at
  });

  it("checks parts, quantities and prices, and cancels only without jobs", async () => {
    const { ctx, customer, part } = await shop();
    const other = await createCustomer(ctx, { name: "Other Co", paymentTerms: "NET_30" });
    const theirs = await createPart(ctx, { customerId: other.id, partNumber: "X-1", description: "Theirs" });
    const bought = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR", description: "Bar", stockUnit: "in" });
    const so = await createSalesOrder(ctx, { customerId: customer.id });
    await expect(addSalesOrderLine(ctx, so.id, { partId: theirs.id, quantity: "1", unitPrice: "1" })).rejects.toThrow("this customer's");
    await expect(addSalesOrderLine(ctx, so.id, { partId: bought.id, quantity: "1", unitPrice: "1" })).rejects.toThrow("manufactured");
    await expect(addSalesOrderLine(ctx, so.id, { quantity: "1", unitPrice: "1" })).rejects.toThrow("describe");
    await expect(addSalesOrderLine(ctx, so.id, { partId: part.id, quantity: "0", unitPrice: "1" })).rejects.toThrow();
    await expect(addSalesOrderLine(ctx, so.id, { partId: part.id, quantity: "1", unitPrice: "1.005" })).rejects.toThrow("unit price");
    await expect(createSalesOrder(ctx, { customerId: customer.id, promiseDate: "2099-02-30" })).rejects.toThrow("promise date");

    const line = await addSalesOrderLine(ctx, so.id, { partId: part.id, quantity: "5", unitPrice: "1" });
    const job = await releaseLine(ctx, line.id, { quantity: "5", dueDate: "2099-01-01" });
    await expect(cancelSalesOrder(ctx, so.id)).rejects.toThrow("Cancel its jobs first");
    await cancelJob(ctx, job.id);
    await cancelSalesOrder(ctx, so.id);
    expect((await getSalesOrder(ctx, so.id)).statusLabel).toBe("Cancelled");
    await expect(addSalesOrderLine(ctx, so.id, { partId: part.id, quantity: "1", unitPrice: "1" })).rejects.toThrow("cancelled");
    await expect(releaseLine(ctx, line.id, { quantity: "1", dueDate: "2099-01-01" })).rejects.toThrow("cancelled");
    await reopenSalesOrder(ctx, so.id);
    expect((await getSalesOrder(ctx, so.id)).status).toBe("OPEN");

    await setCustomerActive(ctx, customer.id, false);
    await expect(createSalesOrder(ctx, { customerId: customer.id })).rejects.toThrow("archived");
  });

  it("lists open, late and searched orders", async () => {
    const { ctx, customer, part } = await shop();
    const late = await createSalesOrder(ctx, { customerId: customer.id, customerPo: "PO-OLD", promiseDate: "2020-01-01" });
    await addSalesOrderLine(ctx, late.id, { partId: part.id, quantity: "1", unitPrice: "1" });
    const fine = await createSalesOrder(ctx, { customerId: customer.id, customerPo: "PO-NEW", promiseDate: "2099-01-01" });
    await addSalesOrderLine(ctx, fine.id, { partId: part.id, quantity: "1", unitPrice: "1" });
    expect((await listSalesOrders(ctx, { status: "LATE" })).map((o) => o.customerPo)).toEqual(["PO-OLD"]);
    expect((await listSalesOrders(ctx, { status: "OPEN" })).map((o) => o.customerPo)).toEqual(["PO-NEW", "PO-OLD"]);
    expect((await listSalesOrders(ctx, { search: "po-new" })).map((o) => o.label)).toEqual(["SO-1002"]);
    expect((await listSalesOrders(ctx, { search: "so-1001" })).map((o) => o.label)).toEqual(["SO-1001"]);
    expect((await listSalesOrders(ctx, { search: "VB-1" }))).toHaveLength(2);
  });

  it("a quick New job writes a one-line sales order behind it", async () => {
    const { ctx, customer, part } = await shop();
    const job = await createJob(ctx, {
      customerId: customer.id, partId: part.id, quantity: "25", unitPrice: "40", dueDate: "2099-03-01", customerPo: "PO-9",
    });
    const j = await getJob(ctx, job.id);
    expect(j.salesOrder).toMatchObject({ label: "SO-1001", lineNumber: 1, customerPo: "PO-9" });
    const o = await getSalesOrder(ctx, j.salesOrder!.id);
    expect(o.lines).toHaveLength(1);
    expect(o.lines[0]).toMatchObject({ quantity: 25, unitPrice: "40.00", released: 25, progress: "RELEASED" });
    expect(day(o.lines[0].promiseDate)).toBe("2099-03-01");
    // If the job can't be made, no order is left behind
    await expect(createJob(ctx, { customerId: customer.id, partId: "nope", quantity: "1", unitPrice: "1", dueDate: "2099-01-01" })).rejects.toThrow();
    expect(await listSalesOrders(ctx)).toHaveLength(1);
  });
});

describe("from a won quote", () => {
  async function won() {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.part.id, { copyStructure: false });
    await updateLineCosts(s.ctx, line.id, { materialCostPerPiece: "10", markupPercent: "25" });
    await addOperation(s.ctx, line.id, { workCenterId: s.mill.id, setupHours: "0", runMinutesPerPiece: "0" });
    await addQuantity(s.ctx, line.id, { quantity: "10" });
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await setQuoteStatus(s.ctx, quote.id, "WON");
    return { ...s, quote, line };
  }

  it("makes the order at the quoted price, and its jobs now or later", async () => {
    const s = await won();
    // Order only: lines wait to be released
    const { order, jobs } = await createSalesOrderFromQuote(s.ctx, s.quote.id, {
      customerPo: "PO-77", needBy: "2099-05-01", makeJobs: false,
      lines: [{ lineId: s.line.id, quantity: "10", dueDate: "2099-05-10" }],
    });
    expect(jobs).toHaveLength(0);
    let o = await getSalesOrder(s.ctx, order.id);
    expect(o).toMatchObject({ customerPo: "PO-77", quote: { number: 1001 }, total: "125.00" });
    expect(o.lines[0]).toMatchObject({ unitPrice: "12.50", fromQuote: true, progress: "NOT_RELEASED" });
    // Released later: the job gets the quoted step (not the part's routing) and links to the quote
    const job = await getJob(s.ctx, (await releaseLine(s.ctx, o.lines[0].id, { quantity: "10", dueDate: "2099-05-10" })).id);
    expect(job.operations.map((op) => op.runMinutesPerPiece)).toEqual(["0"]);
    expect(job.quote).toMatchObject({ number: 1001 });

    // Order + jobs in one go; another quantity is priced fresh
    const second = await createSalesOrderFromQuote(s.ctx, s.quote.id, {
      lines: [{ lineId: s.line.id, quantity: "20", dueDate: "2099-06-01" }],
    });
    expect(second.jobs).toHaveLength(1);
    o = await getSalesOrder(s.ctx, second.order.id);
    expect(o.lines[0]).toMatchObject({ quantity: 20, unitPrice: "12.50", progress: "RELEASED" });
    expect((await salesOrdersForQuote(s.ctx, s.quote.id)).map((x) => x.label)).toEqual(["SO-1001", "SO-1002"]);
  });

  it("only from sent or won quotes (a draft is refused)", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.part.id);
    await addQuantity(s.ctx, line.id, { quantity: "1" });
    await expect(createSalesOrderFromQuote(s.ctx, quote.id, { lines: [{ lineId: line.id, quantity: "1", dueDate: "2099-01-01" }] }))
      .rejects.toThrow("Only sent or won quotes");
  });
});

describe("access and isolation", () => {
  it("Shop Floor can't see sales orders; other companies can't see or use them", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const so = await createSalesOrder(a.ctx, { customerId: a.customer.id, customerPo: "SECRET" });
    const line = await addSalesOrderLine(a.ctx, so.id, { partId: a.part.id, quantity: "1", unitPrice: "1" });
    const floor = { ...a.ctx, role: "SHOP_FLOOR" as const };
    await expect(listSalesOrders(floor)).rejects.toThrow(ForbiddenError);
    await expect(getSalesOrder(floor, so.id)).rejects.toThrow(ForbiddenError);

    expect(await listSalesOrders(b.ctx)).toHaveLength(0);
    await expect(getSalesOrder(b.ctx, so.id)).rejects.toThrow("not found");
    await expect(updateSalesOrder(b.ctx, so.id, { shipToName: "X", paymentTerms: "NET_30" })).rejects.toThrow("not found");
    await expect(addSalesOrderLine(b.ctx, so.id, { partId: b.part.id, quantity: "1", unitPrice: "1" })).rejects.toThrow("not found");
    await expect(releaseLine(b.ctx, line.id, { quantity: "1", dueDate: "2099-01-01" })).rejects.toThrow("not found");
    await expect(cancelSalesOrder(b.ctx, so.id)).rejects.toThrow("not found");
    await expect(createSalesOrder(b.ctx, { customerId: a.customer.id })).rejects.toThrow("not found");
    // B's order can't take A's part
    const soB = await createSalesOrder(b.ctx, { customerId: b.customer.id });
    await expect(addSalesOrderLine(b.ctx, soB.id, { partId: a.part.id, quantity: "1", unitPrice: "1" })).rejects.toThrow();
  });

  it("the database refuses order rows and job links across companies", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const soA = await createSalesOrder(a.ctx, { customerId: a.customer.id });
    const lineA = await addSalesOrderLine(a.ctx, soA.id, { partId: a.part.id, quantity: "1", unitPrice: "1" });
    const jobB = await createJob(b.ctx, { customerId: b.customer.id, partId: b.part.id, quantity: "1", unitPrice: "1", dueDate: "2099-01-01" });
    await expect(db.job.update({ where: { id: jobB.id }, data: { salesOrderLineId: lineA.id } })).rejects.toThrow();
    await expect(db.salesOrderLine.create({
      data: { companyId: b.ctx.companyId, salesOrderId: soA.id, lineNumber: 9, quantity: 1, unitPrice: "1" },
    })).rejects.toThrow();
    await expect(db.salesOrder.create({
      data: { companyId: b.ctx.companyId, number: 5000, customerId: a.customer.id, shipToName: "X" },
    })).rejects.toThrow();
  });
});
