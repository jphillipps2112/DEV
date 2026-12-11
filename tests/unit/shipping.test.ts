import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addJobOperation, cancelJob, createJob, getJob } from "@/server/services/jobs";
import { completeStep, startStep } from "@/server/services/shop-floor";
import {
  createShipment, customersReadyToShip, getShipment, listShipments, shipmentsForJob, shippingCandidates, updateShipmentDetails, voidShipment,
} from "@/server/services/shipping";
import { db } from "@/server/db/client";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, {
    name: `${name} Hydraulics`, paymentTerms: "NET_30",
    shippingLine1: "100 Dock St", shippingCity: "Dayton", shippingState: "OH", shippingPostalCode: "45402",
  } as never);
  const other = await createCustomer(ctx, { name: `${name} Other`, paymentTerms: "NET_30" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  const part2 = await createPart(ctx, { customerId: customer.id, partNumber: "SH-2", description: "Shaft" });
  const otherPart = await createPart(ctx, { customerId: other.id, partNumber: "X-1", description: "Other" });
  const job = await createJob(ctx, { customerId: customer.id, partId: part.id, quantity: "100", unitPrice: "10", dueDate: "2099-01-01", customerPo: "PO-1" });
  const job2 = await createJob(ctx, { customerId: customer.id, partId: part2.id, quantity: "20", unitPrice: "5", dueDate: "2099-02-01" });
  const otherJob = await createJob(ctx, { customerId: other.id, partId: otherPart.id, quantity: "5", unitPrice: "5", dueDate: "2099-02-01" });
  return { ctx, customer, other, job, job2, otherJob };
}

const ship = (s: Awaited<ReturnType<typeof shop>>, lines: { jobId: string; quantity: string; finalShipment?: boolean }[], extra = {}) =>
  createShipment(s.ctx, { customerId: s.customer.id, shipDate: "2027-01-10", shipToName: s.customer.name, lines, ...extra });

const statusOf = async (s: Awaited<ReturnType<typeof shop>>, id: string) => (await getJob(s.ctx, id)).status;

describe("shipping jobs", () => {
  it("offers the customer's open jobs with what's left, and their shipping address", async () => {
    const s = await shop();
    const c = await shippingCandidates(s.ctx, s.customer.id);
    expect(c.jobs.map((j) => [j.number, j.remaining])).toEqual([[1001, 100], [1002, 20]]);
    expect(c.shipTo).toMatchObject({ shipToName: "A Hydraulics", shipToLine1: "100 Dock St", shipToCity: "Dayton", shipToPostal: "45402" });
    expect((await customersReadyToShip(s.ctx)).map((x) => x.name)).toEqual(["A Hydraulics", "A Other"]);
  });

  it("ships several jobs on one numbered packing slip, partially and in full", async () => {
    const s = await shop();
    const first = await ship(s, [{ jobId: s.job.id, quantity: "40" }, { jobId: s.job2.id, quantity: "20" }], { carrier: "UPS", trackingNumber: "1Z999" });
    expect(first.number).toBe(1001);
    expect(await statusOf(s, s.job.id)).toBe("OPEN"); // 40 of 100: still open
    expect(await statusOf(s, s.job2.id)).toBe("SHIPPED"); // 20 of 20

    const second = await ship(s, [{ jobId: s.job.id, quantity: "60" }]);
    expect(second.number).toBe(1002);
    expect(await statusOf(s, s.job.id)).toBe("SHIPPED");

    const slip = await getShipment(s.ctx, second.id);
    expect(slip.lines).toEqual([
      expect.objectContaining({ ordered: 100, shippedBefore: 40, quantity: 60, backordered: 0 }),
    ]);
    const firstSlip = await getShipment(s.ctx, first.id);
    expect(firstSlip.lines.map((l) => [l.job.number, l.quantity, l.backordered])).toEqual([[1001, 40, 60], [1002, 20, 0]]);
    expect(firstSlip.createdByName).toBe(s.ctx.userName);

    expect(await shipmentsForJob(s.ctx, s.job.id)).toMatchObject({ shipped: 100, shipments: [{ number: 1001, quantity: 40 }, { number: 1002, quantity: 60 }] });
    // Shipped jobs no longer offered
    expect((await shippingCandidates(s.ctx, s.customer.id)).jobs).toEqual([]);
  });

  it("a final shipment closes a job short; voiding it reopens the job with its step-based status", async () => {
    const s = await shop();
    const wc = await createWorkCenter(s.ctx, { name: "Mill", hourlyRate: "95" });
    const op = await addJobOperation(s.ctx, s.job.id, { kind: "WORK_CENTER", workCenterId: wc.id, setupHours: "", runMinutesPerPiece: "" });
    await startStep(s.ctx, op.id);
    const short = await ship(s, [{ jobId: s.job.id, quantity: "95", finalShipment: true }]);
    expect(await statusOf(s, s.job.id)).toBe("SHIPPED");
    expect((await getShipment(s.ctx, short.id)).lines[0].backordered).toBe(0);

    await voidShipment(s.ctx, short.id);
    expect(await statusOf(s, s.job.id)).toBe("IN_PROGRESS");
    expect(await shipmentsForJob(s.ctx, s.job.id)).toMatchObject({ shipped: 0 });
    await expect(voidShipment(s.ctx, short.id)).rejects.toThrow(/already void/);
    await expect(updateShipmentDetails(s.ctx, short.id, { trackingNumber: "1Z" })).rejects.toThrow(/void/);

    await completeStep(s.ctx, op.id, "100");
    expect(await statusOf(s, s.job.id)).toBe("COMPLETE");
  });

  it("over-shipping is allowed and ships the job", async () => {
    const s = await shop();
    await ship(s, [{ jobId: s.job2.id, quantity: "22" }]);
    expect(await statusOf(s, s.job2.id)).toBe("SHIPPED");
  });

  it("refuses jobs of another customer, shipped or cancelled jobs, duplicates and bad quantities", async () => {
    const s = await shop();
    await expect(ship(s, [{ jobId: s.otherJob.id, quantity: "1" }])).rejects.toThrow(/belong to this customer/);
    await expect(ship(s, [{ jobId: s.job.id, quantity: "1" }, { jobId: s.job.id, quantity: "2" }])).rejects.toThrow(/only appear once/);
    await expect(ship(s, [])).rejects.toThrow();
    for (const bad of ["0", "-3", "1.5", ""]) await expect(ship(s, [{ jobId: s.job.id, quantity: bad }])).rejects.toThrow();
    await ship(s, [{ jobId: s.job2.id, quantity: "20" }]);
    await expect(ship(s, [{ jobId: s.job2.id, quantity: "1" }])).rejects.toThrow(/already shipped/);
    await cancelJob(s.ctx, s.job.id);
    await expect(ship(s, [{ jobId: s.job.id, quantity: "1" }])).rejects.toThrow(/cancelled/);
    expect(await listShipments(s.ctx)).toHaveLength(1);
  });

  it("voiding a shipment doesn't revive a job cancelled since", async () => {
    const s = await shop();
    const sh = await ship(s, [{ jobId: s.job.id, quantity: "10" }]);
    await cancelJob(s.ctx, s.job.id);
    await voidShipment(s.ctx, sh.id);
    expect(await statusOf(s, s.job.id)).toBe("CANCELLED");
  });

  it("finds shipments by number, job, customer, PO, part or tracking number", async () => {
    const s = await shop();
    await ship(s, [{ jobId: s.job.id, quantity: "10" }], { trackingNumber: "1ZABC" });
    for (const q of ["S-1001", "1001", "J-1001", "hydraulics", "PO-1", "VB-1", "1zabc"]) {
      expect(await listShipments(s.ctx, { search: q }), q).toHaveLength(1);
    }
    expect(await listShipments(s.ctx, { search: "nothing" })).toHaveLength(0);
  });

  it("shop floor can view and print but not ship or void", async () => {
    const s = await shop();
    const sh = await ship(s, [{ jobId: s.job.id, quantity: "10" }]);
    const floor = { ...s.ctx, role: "SHOP_FLOOR" as const };
    expect(await listShipments(floor)).toHaveLength(1);
    expect((await getShipment(floor, sh.id)).number).toBe(1001);
    await expect(createShipment(floor, { customerId: s.customer.id, shipDate: "2027-01-10", shipToName: "x", lines: [{ jobId: s.job.id, quantity: "1" }] })).rejects.toThrow(ForbiddenError);
    await expect(voidShipment(floor, sh.id)).rejects.toThrow(ForbiddenError);
    await expect(updateShipmentDetails(floor, sh.id, { trackingNumber: "1Z" })).rejects.toThrow(ForbiddenError);
  });

  it("carrier, tracking number and notes can be filled in after shipping; quantities stay", async () => {
    const s = await shop();
    const sh = await ship(s, [{ jobId: s.job.id, quantity: "10" }]);
    await updateShipmentDetails(s.ctx, sh.id, { carrier: "UPS Ground", trackingNumber: " 1Z999 ", notes: "" });
    const got = await getShipment(s.ctx, sh.id);
    expect(got).toMatchObject({ carrier: "UPS Ground", trackingNumber: "1Z999", notes: null });
    expect(got.lines[0].quantity).toBe(10);
  });
});

describe("shipping is isolated between companies", () => {
  it("never shows, ships or voids another company's jobs and shipments", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const bShip = await ship(b, [{ jobId: b.job.id, quantity: "5" }]);
    expect(await listShipments(a.ctx)).toEqual([]);
    await expect(getShipment(a.ctx, bShip.id)).rejects.toThrow(/not found/);
    await expect(voidShipment(a.ctx, bShip.id)).rejects.toThrow(/not found/);
    await expect(updateShipmentDetails(a.ctx, bShip.id, { trackingNumber: "mine" })).rejects.toThrow(/not found/);
    await expect(shippingCandidates(a.ctx, b.customer.id)).rejects.toThrow(/not found/);
    expect(await shipmentsForJob(a.ctx, b.job.id)).toEqual({ shipped: 0, shipments: [] });
    // Company A shipping B's job under A's customer
    await expect(ship(a, [{ jobId: b.job.id, quantity: "1" }])).rejects.toThrow(/belong to this customer/);
    // Company A naming B's customer
    await expect(createShipment(a.ctx, { customerId: b.customer.id, shipDate: "2027-01-10", shipToName: "x", lines: [{ jobId: b.job.id, quantity: "1" }] })).rejects.toThrow();
    expect((await getShipment(b.ctx, bShip.id)).status).toBe("SHIPPED");
  });

  it("the database itself refuses a shipment line pointing at another company's job", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const aShip = await ship(a, [{ jobId: a.job.id, quantity: "5" }]);
    await expect(
      db.shipmentLine.create({ data: { companyId: a.ctx.companyId, shipmentId: aShip.id, jobId: b.job.id, quantity: 1 } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
