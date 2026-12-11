import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addJobMaterial, createJob, getJob } from "@/server/services/jobs";
import { getPartStock } from "@/server/services/inventory";
import { createSupplier } from "@/server/services/suppliers";
import { addAllocation, addPoLine, createPurchaseOrder, getPurchaseOrder, markOrdered, receiveDelivery, receivePoLine } from "@/server/services/purchasing";
import { getReceiver, listReceivers, waitingToArrive } from "@/server/services/receiving";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * PO-1001 from Steel Co: 10 bars of ROD (12 ft each, $24 a bar), 2 bars for J-1001 (due Mar 1) and 2 for J-1002
 * (due Feb 1, added to the line second); plus a typed-in line of 2 end mills. Ordered.
 */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Robin" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const rod = await createPart(ctx, {
    type: "PURCHASED", partNumber: "ROD", description: "Rod", stockUnit: "ft", buyUnit: "bar", buyToStockFactor: "12", unitCost: "24",
  });
  const jobs = [];
  for (const due of ["2099-03-01", "2099-02-01"]) {
    const j = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "10", unitPrice: "5", dueDate: due });
    await addJobMaterial(ctx, j.id, { partId: rod.id, quantityPer: "2" });
    jobs.push(j);
  }
  const supplier = await createSupplier(ctx, { name: `${name} Steel Co` });
  const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
  const rodLine = await addPoLine(ctx, po.id, { partId: rod.id, quantity: "10" });
  for (const j of jobs) await addAllocation(ctx, rodLine.id, { jobId: j.id, quantity: "2" }); // 24 ft each
  const millLine = await addPoLine(ctx, po.id, { description: "1/2 in end mill", quantity: "2", unitPrice: "38.50" });
  await markOrdered(ctx, po.id);
  return { ctx, rod, jobs, supplier, po, rodLine, millLine };
}

const rodIssued = async (ctx: Awaited<ReturnType<typeof shop>>["ctx"], jobId: string) =>
  (await getJob(ctx, jobId)).materials[0].issued;

describe("receivers", () => {
  it("a delivery on a numbered receiver: several lines at once; a part receipt fills the earliest-due job first", async () => {
    const { ctx, rod, jobs, po, rodLine, millLine } = await shop();
    // The PO shows the jobs in the order they'll be filled.
    expect((await getPurchaseOrder(ctx, po.id)).lines[0].forJobs.map((j) => j.label)).toEqual(["J-1002", "J-1001"]);

    const r = await receiveDelivery(ctx, po.id, {
      packingSlip: "PS 88123",
      notes: "Two bundles",
      lines: [
        { lineId: rodLine.id, quantity: "3", lotNumber: "HEAT 7", location: "Rack 2", certNote: "MTR 7" }, // 36 ft
        { lineId: millLine.id, quantity: "" }, // didn't come
      ],
    });
    // 36 ft: 24 to J-1002 (due first), 12 to J-1001; nothing left for stock.
    expect([await rodIssued(ctx, jobs[0].id), await rodIssued(ctx, jobs[1].id)]).toEqual(["12", "24"]);
    expect((await getPartStock(ctx, rod.id)).onHand).toBe("0");

    const view = await getReceiver(ctx, r.id);
    expect(view).toMatchObject({ label: "RCV-1001", po: { label: "PO-1001" }, packingSlip: "PS 88123", notes: "Two bundles", byName: "Robin" });
    expect(view.lines.map((l) => [l.description, l.quantity, l.unit, l.lotNumber, l.location, l.certNote, l.distribution])).toEqual([
      ["ROD — Rod", "3", "bar", "HEAT 7", "Rack 2", "MTR 7", "J-1002: 24 ft · J-1001: 12 ft"],
    ]);

    // The rest arrives: 7 bars = 84 ft: 12 to J-1001, 72 to stock; and the end mills. Each delivery is its own receiver.
    const r2 = await receiveDelivery(ctx, po.id, {
      lines: [{ lineId: rodLine.id, quantity: "7", lotNumber: "HEAT 9" }, { lineId: millLine.id, quantity: "2" }],
    });
    expect((await getReceiver(ctx, r2.id)).lines.map((l) => [l.description, l.distribution])).toEqual([
      ["ROD — Rod", "J-1001: 12 ft · Stock: 72 ft"],
      ["1/2 in end mill", "Not stocked: 2 ea"],
    ]);
    expect((await getPurchaseOrder(ctx, po.id)).status).toBe("RECEIVED");
    const poView = await getPurchaseOrder(ctx, po.id);
    expect(poView.lines[0].receipts.map((x) => x.receiver?.label)).toEqual(["RCV-1001", "RCV-1002"]);
    expect((await listReceivers(ctx)).map((x) => [x.label, x.lines])).toEqual([["RCV-1002", 2], ["RCV-1001", 1]]);
    expect((await listReceivers(ctx, { search: "88123" })).map((x) => x.label)).toEqual(["RCV-1001"]);
  });

  it("nothing entered, a bad line or a future date books nothing; an earlier date is kept on the lot", async () => {
    const { ctx, rod, po, rodLine, millLine } = await shop();
    await expect(receiveDelivery(ctx, po.id, { lines: [{ lineId: rodLine.id, quantity: " " }] })).rejects.toThrow("at least one line");
    await expect(
      receiveDelivery(ctx, po.id, { lines: [{ lineId: rodLine.id, quantity: "1" }, { lineId: millLine.id, quantity: "-1" }] }),
    ).rejects.toThrow();
    await expect(receiveDelivery(ctx, po.id, { receivedAt: "2999-01-01", lines: [{ lineId: rodLine.id, quantity: "1" }] })).rejects.toThrow("future");
    expect((await getPartStock(ctx, rod.id)).onHand).toBe("0");
    expect(await listReceivers(ctx)).toEqual([]);

    const r = await receiveDelivery(ctx, po.id, { receivedAt: "2026-01-05", lines: [{ lineId: rodLine.id, quantity: "1" }] });
    expect((await getReceiver(ctx, r.id)).receivedAt.toISOString().slice(0, 10)).toBe("2026-01-05");
    expect((await getPartStock(ctx, rod.id)).lots.length).toBe(0); // all 12 ft went to J-1002
    // One line from the PO page still makes a receiver.
    await receivePoLine(ctx, millLine.id, { quantity: "1" });
    expect((await listReceivers(ctx)).map((x) => x.label)).toEqual(["RCV-1002", "RCV-1001"]);
  });

  it("waiting to arrive: ordered POs with something to come, earliest due first, searchable by job or item", async () => {
    const { ctx, po, rodLine, millLine, supplier } = await shop();
    const draft = await createPurchaseOrder(ctx, { supplierId: supplier.id, dueDate: "2099-01-01" });
    await addPoLine(ctx, draft.id, { description: "Drill", quantity: "1", unitPrice: "5" });
    let list = await waitingToArrive(ctx);
    expect(list.map((p) => [p.label, p.jobs])).toEqual([["PO-1001", ["J-1001", "J-1002"]]]); // drafts aren't waiting
    expect(list[0].jobDue?.toISOString().slice(0, 10)).toBe("2099-02-01");
    expect((await waitingToArrive(ctx, "j-1002 rod")).length).toBe(1);
    expect((await waitingToArrive(ctx, "drill")).length).toBe(0);
    await receiveDelivery(ctx, po.id, { lines: [{ lineId: rodLine.id, quantity: "10" }, { lineId: millLine.id, quantity: "2" }] });
    list = await waitingToArrive(ctx);
    expect(list).toEqual([]);
  });

  it("another company can't see or receive against a company's POs and receivers", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const r = await receiveDelivery(a.ctx, a.po.id, { lines: [{ lineId: a.rodLine.id, quantity: "1" }] });
    await expect(getReceiver(b.ctx, r.id)).rejects.toThrow(UserFacingError);
    expect(await listReceivers(b.ctx)).toEqual([]);
    await expect(receiveDelivery(b.ctx, a.po.id, { lines: [{ lineId: a.rodLine.id, quantity: "1" }] })).rejects.toThrow(UserFacingError);
    await expect(receiveDelivery(b.ctx, b.po.id, { lines: [{ lineId: a.rodLine.id, quantity: "1" }] })).rejects.toThrow("Line not found");
    expect((await waitingToArrive(b.ctx)).map((p) => p.supplier.name)).toEqual(["B Steel Co"]);
    // Office can receive; Shop Floor can't (yet).
    await expect(listReceivers({ ...a.ctx, role: "SHOP_FLOOR" })).rejects.toThrow();
  });
});
