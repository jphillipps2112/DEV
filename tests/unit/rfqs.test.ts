import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addJobMaterial, createJob } from "@/server/services/jobs";
import { createSupplier } from "@/server/services/suppliers";
import { getPurchaseOrder, removePoLine } from "@/server/services/purchasing";
import { listRequirements } from "@/server/services/requirements";
import {
  acceptRfq, addRfqPartLine, addRfqQuickLine, addRfqRequirements, askAnotherSupplier, compareRequest, createRfq, getRfq, listRfqs,
  removeRfqLine, rfqsForRequirements, setRfqStatus, updateRfq, updateRfqLine,
} from "@/server/services/rfqs";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** Two jobs needing 25 ft of ROD each (12 ft bars, none in stock); three suppliers. */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Robin" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const rod = await createPart(ctx, {
    type: "PURCHASED", partNumber: "ROD", description: "Rod", stockUnit: "ft", buyUnit: "bar", buyToStockFactor: "12", unitCost: "24",
  });
  const jobs = [];
  for (const due of ["2099-03-01", "2099-02-01"]) {
    const j = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "10", unitPrice: "5", dueDate: due });
    await addJobMaterial(ctx, j.id, { partId: rod.id, quantityPer: "2.5" });
    jobs.push(j);
  }
  const steel = await createSupplier(ctx, { name: `${name} Steel Co` });
  const metals = await createSupplier(ctx, { name: `${name} Metals Inc` });
  const tools = await createSupplier(ctx, { name: `${name} Tool Supply` });
  const reqs = (await listRequirements(ctx)).filter((r) => r.description.startsWith("ROD"));
  return { ctx, rod, jobs, steel, metals, tools, reqs };
}

describe("RFQs", () => {
  it("one supplier each, linked in a request; prices typed per line; compare; accept → draft PO with the jobs' portions, the others Not chosen", async () => {
    const { ctx, rod, steel, metals, tools, reqs } = await shop();
    await expect(createRfq(ctx, { supplierId: "" })).rejects.toThrow("Choose the supplier to ask");
    const rfq = await createRfq(ctx, { supplierId: steel.id, respondBy: "2099-01-10", notes: "Mill certs required" });
    await expect(setRfqStatus(ctx, rfq.id, "SENT")).rejects.toThrow("at least one line");

    // Both jobs' rod: one line, 50 ft → 5 bars.
    await addRfqRequirements(ctx, rfq.id, reqs.map((r) => r.id));
    await expect(addRfqRequirements(ctx, rfq.id, [reqs[0].id])).rejects.toThrow("already on order or on this RFQ");
    await addRfqQuickLine(ctx, rfq.id, { description: "Saw blade 14 in", quantity: "2" });
    await addRfqPartLine(ctx, rfq.id, { partId: rod.id, quantity: "1" }); // an extra bar for stock, its own line
    let view = await getRfq(ctx, rfq.id);
    expect(view.supplier?.name).toBe("A Steel Co");
    expect(view.lines.map((l) => [l.sequence, l.description, l.quantity, l.unit])).toEqual([
      [10, "ROD — Rod", "5", "bar"],
      [20, "Saw blade 14 in", "2", "ea"],
      [30, "ROD — Rod", "1", "bar"],
    ]);
    expect(view.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1001", "2.0833"], ["J-1002", "2.0833"]]);
    expect((await rfqsForRequirements(ctx)).get(reqs[0].id)).toEqual([{ id: rfq.id, label: "RFQ-1001" }]);
    await updateRfqLine(ctx, view.lines[2].id, { quantity: "2", note: "Cut to 6 ft" });
    expect((await getRfq(ctx, rfq.id)).lines[2]).toMatchObject({ quantity: "2", note: "Cut to 6 ft" });
    await removeRfqLine(ctx, view.lines[2].id);

    // Asking more suppliers: an RFQ each, same lines and jobs, linked as one request.
    const other = await askAnotherSupplier(ctx, rfq.id, metals.id);
    expect(other.label).toBe("RFQ-1002");
    await expect(askAnotherSupplier(ctx, rfq.id, metals.id)).rejects.toThrow("A Metals Inc is already asked on RFQ-1002");
    await expect(askAnotherSupplier(ctx, other.id, steel.id)).rejects.toThrow("already asked on RFQ-1001");
    const third = await askAnotherSupplier(ctx, other.id, tools.id);
    const metalsView = await getRfq(ctx, other.id);
    expect([metalsView.supplier?.name, metalsView.notes, metalsView.respondBy?.toISOString().slice(0, 10)]).toEqual(["A Metals Inc", "Mill certs required", "2099-01-10"]);
    expect(metalsView.lines.map((l) => [l.description, l.quantity, l.forJobs.length])).toEqual([["ROD — Rod", "5", 2], ["Saw blade 14 in", "2", 0]]);
    expect(metalsView.others.map((o) => o.label)).toEqual(["RFQ-1001", "RFQ-1003"]);
    expect((await rfqsForRequirements(ctx)).get(reqs[0].id)?.map((r) => r.label)).toEqual(["RFQ-1001", "RFQ-1002", "RFQ-1003"]);

    await setRfqStatus(ctx, rfq.id, "SENT");
    await expect(addRfqQuickLine(ctx, rfq.id, { description: "x", quantity: "1" })).rejects.toThrow("Only a draft");
    view = await getRfq(ctx, rfq.id);
    await expect(updateRfqLine(ctx, view.lines[0].id, { quantity: "9" })).rejects.toThrow("Only a draft");
    // Replies, typed per line (also on a draft: RFQ-1003 was never marked sent).
    const line = async (id: string, n: number) => (await getRfq(ctx, id)).lines[n].id;
    await updateRfqLine(ctx, await line(rfq.id, 0), { unitPrice: "26", leadDays: "5" });
    await updateRfqLine(ctx, await line(rfq.id, 1), { unitPrice: "60", leadDays: "3" });
    await updateRfqLine(ctx, await line(other.id, 0), { unitPrice: "23.50", leadDays: "10", replyNote: "Price good 30 days" });
    await expect(updateRfqLine(ctx, await line(third.id, 1), { unitPrice: "55", leadDays: "x" })).rejects.toThrow("whole days");
    await expect(updateRfqLine(ctx, await line(third.id, 1), { unitPrice: "-1" })).rejects.toThrow();
    await updateRfqLine(ctx, await line(third.id, 1), { unitPrice: "55", leadDays: "14" });
    view = await getRfq(ctx, rfq.id);
    expect([view.total, view.priced, view.longestLead]).toEqual(["250.00", 2, 5]);
    expect(view.lines[0]).toMatchObject({ unitPrice: "26", leadDays: "5", total: "130.00" });
    // Clearing a price.
    await updateRfqLine(ctx, await line(third.id, 1), { unitPrice: "" });
    expect((await getRfq(ctx, third.id)).lines[1].unitPrice).toBe("");
    await updateRfqLine(ctx, await line(third.id, 1), { unitPrice: "55" });

    // Side by side: lowest price and shortest lead per line.
    const cmp = await compareRequest(ctx, third.id);
    expect(cmp.columns.map((c) => [c.label, c.supplier, c.status, c.total, c.priced, c.longestLead, c.canAccept])).toEqual([
      ["RFQ-1001", "A Steel Co", "SENT", "250.00", 2, 5, true],
      ["RFQ-1002", "A Metals Inc", "DRAFT", "117.50", 1, 10, true],
      ["RFQ-1003", "A Tool Supply", "DRAFT", "110.00", 1, 14, true],
    ]);
    const cols = cmp.columns.map((c) => c.id);
    expect(cmp.rows.map((r) => [r.description, ...cols.map((c) => `${r.cells[c].unitPrice ?? "-"}${r.cells[c].lowest ? "*" : ""}${r.cells[c].fastest ? "!" : ""}`)])).toEqual([
      ["ROD — Rod", "26!", "23.5*", "-"],
      ["Saw blade 14 in", "60!", "-", "55*"],
    ]);
    expect(cmp.columns.some((c) => c.lowestTotal)).toBe(false); // only Steel priced every line

    // Accept Metals: a draft PO for its priced lines; the others are Not chosen.
    const accepted = await acceptRfq(ctx, other.id);
    expect(accepted.po?.label).toBe("PO-1001");
    expect(accepted.leftOut).toEqual(["Line 20 (Saw blade 14 in): no price"]);
    const po = await getPurchaseOrder(ctx, accepted.po!.id);
    expect([po.status, po.notes, po.supplier.name]).toEqual(["DRAFT", "From RFQ-1002", "A Metals Inc"]);
    expect(po.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice, l.forStock])).toEqual([["ROD — Rod", "5", "bar", "23.5", "0.8333"]]);
    expect(po.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1002", "2.0833"], ["J-1001", "2.0833"]]);
    expect((await listRequirements(ctx)).filter((r) => r.description.startsWith("ROD"))).toEqual([]);
    const statuses = async () => (await listRfqs(ctx)).map((r) => [r.label, r.status]);
    expect(await statuses()).toEqual([["RFQ-1003", "NOT_CHOSEN"], ["RFQ-1002", "ACCEPTED"], ["RFQ-1001", "NOT_CHOSEN"]]);
    view = await getRfq(ctx, other.id);
    expect([view.decidedByName, view.pos.map((p) => p.label), view.lines[0].po?.label]).toEqual(["Robin", ["PO-1001"], "PO-1001"]);
    await expect(acceptRfq(ctx, other.id)).rejects.toThrow("This RFQ is accepted");
    await expect(updateRfqLine(ctx, await line(rfq.id, 0), { unitPrice: "1" })).rejects.toThrow("not chosen");

    // Reopening: not while its lines are on a live PO.
    await expect(setRfqStatus(ctx, other.id, "SENT")).rejects.toThrow("Its lines are on PO-1001");
    await removePoLine(ctx, po.lines[0].id);
    await setRfqStatus(ctx, other.id, "SENT");
    expect([(await getRfq(ctx, other.id)).status, (await getRfq(ctx, other.id)).lines[0].po]).toEqual(["SENT", null]);
    await setRfqStatus(ctx, rfq.id, "SENT"); // a not-chosen one too
    expect((await listRfqs(ctx, { search: "saw" })).length).toBe(3);
    expect((await listRfqs(ctx, { supplierId: tools.id })).map((r) => [r.label, r.supplier, r.inRequest])).toEqual([["RFQ-1003", "A Tool Supply", 3]]);
  });

  it("supplier changed on a draft only; nothing to accept without prices; back to draft, close, cancel", async () => {
    const { ctx, steel, metals } = await shop();
    const rfq = await createRfq(ctx, { supplierId: steel.id });
    await addRfqQuickLine(ctx, rfq.id, { description: "Heat treat 20 pcs", quantity: "1", unit: "lot" });
    await expect(acceptRfq(ctx, rfq.id)).rejects.toThrow("No line has a price");
    await updateRfq(ctx, rfq.id, { supplierId: metals.id, notes: "Rush" });
    expect((await getRfq(ctx, rfq.id)).supplier?.name).toBe("A Metals Inc");
    await setRfqStatus(ctx, rfq.id, "SENT");
    await expect(updateRfq(ctx, rfq.id, { supplierId: steel.id })).rejects.toThrow("only be changed on a draft");
    await setRfqStatus(ctx, rfq.id, "DRAFT");
    await expect(setRfqStatus(ctx, rfq.id, "CLOSED")).rejects.toThrow("Only a sent RFQ");
    await setRfqStatus(ctx, rfq.id, "SENT");
    await setRfqStatus(ctx, rfq.id, "CLOSED");
    await setRfqStatus(ctx, rfq.id, "SENT"); // reopen
    await setRfqStatus(ctx, rfq.id, "CANCELLED");
    const id = (await getRfq(ctx, rfq.id)).lines[0].id;
    await expect(updateRfqLine(ctx, id, { unitPrice: "140" })).rejects.toThrow("This RFQ is cancelled");
    await expect(acceptRfq(ctx, rfq.id)).rejects.toThrow("cancelled");
    // A cancelled RFQ's supplier can be asked again in the request.
    const again = await askAnotherSupplier(ctx, rfq.id, metals.id);
    expect((await getRfq(ctx, again.id)).lines.map((l) => [l.description, l.unitPrice])).toEqual([["Heat treat 20 pcs", ""]]);
  });

  it("another company can't see or change a company's RFQs", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const rfq = await createRfq(a.ctx, { supplierId: a.steel.id });
    await addRfqQuickLine(a.ctx, rfq.id, { description: "Anodize", quantity: "20" });
    const lineId = (await getRfq(a.ctx, rfq.id)).lines[0].id;
    await expect(getRfq(b.ctx, rfq.id)).rejects.toThrow(UserFacingError);
    await expect(compareRequest(b.ctx, rfq.id)).rejects.toThrow("RFQ not found");
    await expect(acceptRfq(b.ctx, rfq.id)).rejects.toThrow("RFQ not found");
    await expect(askAnotherSupplier(b.ctx, rfq.id, b.metals.id)).rejects.toThrow("RFQ not found");
    await expect(updateRfqLine(b.ctx, lineId, { unitPrice: "1" })).rejects.toThrow("Line not found");
    await expect(addRfqQuickLine(b.ctx, rfq.id, { description: "x", quantity: "1" })).rejects.toThrow(UserFacingError);
    await expect(createRfq(a.ctx, { supplierId: b.steel.id })).rejects.toThrow("Supplier not found");
    await expect(askAnotherSupplier(a.ctx, rfq.id, b.metals.id)).rejects.toThrow("Supplier not found");
    await expect(updateRfq(a.ctx, rfq.id, { supplierId: b.metals.id })).rejects.toThrow("Supplier not found");
    const mine = await createRfq(b.ctx, { supplierId: b.steel.id });
    await expect(addRfqRequirements(b.ctx, mine.id, [a.reqs[0].id])).rejects.toThrow("no longer open");
    expect(await listRfqs(b.ctx)).toHaveLength(1);
    await expect(listRfqs({ ...a.ctx, role: "SHOP_FLOOR" })).rejects.toThrow();
  });
});
