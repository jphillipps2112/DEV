import { z } from "zod";
import { orderQuantity } from "./job-finish";
import { itemOf } from "@/lib/items";
import type { JobStatus } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox, dateField, optionalText } from "./validation";
import { withNextNumber } from "./numbering";
import { syncShippedStatus } from "./jobs";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role"> & { timeZone?: string };

const CAN_MANAGE = ["ADMIN", "OFFICE"] as const;
/** Everyone can look at shipments and print packing slips (they carry no prices). */
const CAN_VIEW = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const FIRST_SHIPMENT_NUMBER = 1001;
/** Jobs that can still ship. Cancelled and already-shipped jobs can't. */
const SHIPPABLE: JobStatus[] = ["OPEN", "IN_PROGRESS", "COMPLETE"];

export const shipmentNumberLabel = (n: number) => `S-${n}`;

/** Pieces shipped so far on a job, counting only shipments that weren't voided. */
async function shippedSoFar(ctx: Ctx, jobIds: string[]) {
  const rows = await tenantDb(ctx.companyId).shipmentLine.groupBy({
    by: ["jobId"],
    where: { jobId: { in: jobIds }, shipment: { status: "SHIPPED" } },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.jobId, r._sum.quantity ?? 0]));
}

// ---------- getting ready to ship ----------

/** Customers that have something left to ship, for the "New shipment" picker. */
export async function customersReadyToShip(ctx: Ctx) {
  requireRole(ctx, ...CAN_MANAGE);
  return tenantDb(ctx.companyId).customer.findMany({
    where: { jobs: { some: { status: { in: SHIPPABLE } } } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/** A customer's open jobs with what's left to ship, and the address to default to. */
export async function shippingCandidates(ctx: Ctx, customerId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const customer = await db.customer.findFirst({ where: { id: customerId } });
  if (!customer) throw new UserFacingError("Customer not found.");
  const jobs = await db.job.findMany({
    where: { customerId, status: { in: SHIPPABLE }, parentJobId: null },
    include: {
      part: { select: { partNumber: true, revision: true, description: true } },
    },
    orderBy: [{ dueDate: "asc" }, { number: "asc" }],
  });
  const shipped = await shippedSoFar(
    ctx,
    jobs.map((j) => j.id),
  );
  // Use the shipping address; fall back to billing if no shipping address was entered.
  const useShipping = Boolean(customer.shippingLine1 || customer.shippingCity);
  return {
    customer: { id: customer.id, name: customer.name },
    shipTo: {
      shipToName: customer.name,
      shipToLine1:
        (useShipping ? customer.shippingLine1 : customer.billingLine1) ?? "",
      shipToLine2:
        (useShipping ? customer.shippingLine2 : customer.billingLine2) ?? "",
      shipToCity:
        (useShipping ? customer.shippingCity : customer.billingCity) ?? "",
      shipToState:
        (useShipping ? customer.shippingState : customer.billingState) ?? "",
      shipToPostal:
        (useShipping
          ? customer.shippingPostalCode
          : customer.billingPostalCode) ?? "",
      shipToCountry:
        (useShipping ? customer.shippingCountry : customer.billingCountry) ??
        "",
    },
    jobs: jobs.map((j) => {
      const done = shipped.get(j.id) ?? 0;
      return {
        id: j.id,
        number: j.number,
        status: j.status,
        part: itemOf(j),
        customerPo: j.customerPo,
        dueDate: j.dueDate,
        quantity: orderQuantity(j),
        shipped: done,
        remaining: Math.max(0, orderQuantity(j) - done),
      };
    }),
  };
}

// ---------- shipping ----------

const shipQuantity = z
  .string()
  .trim()
  .regex(/^\d+$/, { error: "Enter a whole number." })
  .transform(Number)
  .pipe(z.number().int().min(1, { error: "Ship at least 1." }).max(10_000_000));

export const shipmentSchema = z.object({
  customerId: z.string().min(1, { error: "Choose a customer." }),
  shipDate: dateField("ship date"),
  shipToName: z
    .string()
    .trim()
    .min(1, { error: "Enter who it's shipping to." })
    .max(200),
  shipToLine1: optionalText(200),
  shipToLine2: optionalText(200),
  shipToCity: optionalText(100),
  shipToState: optionalText(100),
  shipToPostal: optionalText(20),
  shipToCountry: optionalText(100),
  carrier: optionalText(100),
  trackingNumber: optionalText(100),
  notes: optionalText(2000),
  lines: z
    .array(
      z.object({
        jobId: z.string().min(1),
        quantity: shipQuantity,
        finalShipment: checkbox,
      }),
    )
    .min(1, { error: "Enter a quantity for at least one job." }),
});

/**
 * Ships one or more of a customer's jobs on one packing slip. Shipping more than ordered is
 * allowed (overruns the customer accepts). A job becomes Shipped when all of it has gone out,
 * or when its line is marked as the final shipment. All-or-nothing.
 */
export async function createShipment(
  ctx: Ctx,
  input: z.input<typeof shipmentSchema>,
) {
  requireRole(ctx, ...CAN_MANAGE);
  const { lines, ...data } = shipmentSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const jobIds = lines.map((l) => l.jobId);
  if (new Set(jobIds).size !== jobIds.length)
    throw new UserFacingError("A job can only appear once on a shipment.");
  const jobs = await db.job.findMany({ where: { id: { in: jobIds } } });
  for (const id of jobIds) {
    const job = jobs.find((j) => j.id === id);
    if (!job || job.customerId !== data.customerId)
      throw new UserFacingError("Every job must belong to this customer.");
    if (job.parentJobId)
      throw new UserFacingError("Sub-jobs aren't shipped; ship the main job.");
    if (!SHIPPABLE.includes(job.status)) {
      throw new UserFacingError(
        `J-${job.number} is ${job.status === "SHIPPED" ? "already shipped" : "cancelled"}.`,
      );
    }
  }
  return withNextNumber(
    async () =>
      (
        await db.shipment.findFirst({
          orderBy: { number: "desc" },
          select: { number: true },
        })
      )?.number,
    FIRST_SHIPMENT_NUMBER,
    (number) =>
      db.$transaction(async (tx) => {
        const shipment = await tx.shipment.create({
          data: {
            ...data,
            companyId: ctx.companyId,
            number,
            createdByName: ctx.userName,
          },
        });
        await tx.shipmentLine.createMany({
          data: lines.map((l) => ({
            ...l,
            companyId: ctx.companyId,
            shipmentId: shipment.id,
          })),
        });
        for (const id of jobIds) await syncShippedStatus(tx, ctx.companyId, id);
        return shipment;
      }),
  );
}

/** Undo a shipment made by mistake. Its quantities stop counting and its jobs reopen if needed. */
export async function voidShipment(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const shipment = await db.shipment.findFirst({
    where: { id },
    include: { lines: true },
  });
  if (!shipment) throw new UserFacingError("Shipment not found.");
  if (shipment.status === "VOIDED")
    throw new UserFacingError("This shipment is already void.");
  await db.$transaction(async (tx) => {
    const { count } = await tx.shipment.updateMany({
      where: { id, companyId: ctx.companyId, status: "SHIPPED" },
      data: { status: "VOIDED", voidedAt: new Date() },
    });
    if (count === 0)
      throw new UserFacingError("This shipment is already void.");
    for (const l of shipment.lines)
      await syncShippedStatus(tx, ctx.companyId, l.jobId);
  });
}

export const shipmentDetailsSchema = z.object({
  carrier: optionalText(100),
  trackingNumber: optionalText(100),
  notes: optionalText(2000),
});

/**
 * Carrier, tracking number and notes can be filled in after the packing slip is made (the tracking
 * number often comes later). Quantities and ship-to stay as shipped; void and re-ship to change them.
 */
export async function updateShipmentDetails(ctx: Ctx, id: string, input: z.input<typeof shipmentDetailsSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const data = shipmentDetailsSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const shipment = await db.shipment.findFirst({ where: { id } });
  if (!shipment) throw new UserFacingError("Shipment not found.");
  if (shipment.status === "VOIDED") throw new UserFacingError("This shipment is void and can't be changed.");
  await db.shipment.update({ where: { id, companyId: ctx.companyId }, data });
}

// ---------- reading ----------

export async function listShipments(ctx: Ctx, opts: { search?: string } = {}) {
  requireRole(ctx, ...CAN_VIEW);
  const search = opts.search?.trim();
  const asNumber = search ? Number(search.replace(/^[sj]-?/i, "")) : NaN;
  const isNumber = Number.isInteger(asNumber) && asNumber > 0;
  const rows = await tenantDb(ctx.companyId).shipment.findMany({
    where: search
      ? {
          OR: [
            {
              customer: {
                name: { contains: search, mode: "insensitive" as const },
              },
            },
            {
              trackingNumber: {
                contains: search,
                mode: "insensitive" as const,
              },
            },
            {
              lines: {
                some: {
                  job: {
                    customerPo: {
                      contains: search,
                      mode: "insensitive" as const,
                    },
                  },
                },
              },
            },
            {
              lines: {
                some: {
                  job: {
                    part: {
                      partNumber: {
                        contains: search,
                        mode: "insensitive" as const,
                      },
                    },
                  },
                },
              },
            },
            ...(isNumber
              ? [
                  { number: asNumber },
                  { lines: { some: { job: { number: asNumber } } } },
                ]
              : []),
          ],
        }
      : {},
    include: {
      customer: { select: { id: true, name: true } },
      lines: { include: { job: { select: { number: true } } } },
    },
    orderBy: [{ shipDate: "desc" }, { number: "desc" }],
    take: 300,
  });
  return rows.map((s) => ({
    id: s.id,
    number: s.number,
    shipDate: s.shipDate,
    status: s.status,
    customer: s.customer,
    carrier: s.carrier,
    trackingNumber: s.trackingNumber,
    jobs: s.lines.map((l) => l.job.number).sort((a, b) => a - b),
    pieces: s.lines.reduce((n, l) => n + l.quantity, 0),
  }));
}

/**
 * A shipment with, for each job, what was ordered, shipped earlier, shipped now, and what's
 * still owed (backordered) — the numbers a packing slip needs.
 */
export async function getShipment(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_VIEW);
  const db = tenantDb(ctx.companyId);
  const s = await db.shipment.findFirst({
    where: { id },
    include: {
      customer: { select: { id: true, name: true } },
      lines: {
        include: {
          job: {
            include: {
              part: {
                select: { partNumber: true, revision: true, description: true },
              },
            },
          },
        },
      },
    },
  });
  if (!s) throw new UserFacingError("Shipment not found.");
  // Earlier = other non-void shipments with a lower number.
  const earlier = await db.shipmentLine.groupBy({
    by: ["jobId"],
    where: {
      jobId: { in: s.lines.map((l) => l.jobId) },
      shipment: { status: "SHIPPED", number: { lt: s.number } },
    },
    _sum: { quantity: true },
  });
  const before = new Map(earlier.map((r) => [r.jobId, r._sum.quantity ?? 0]));
  const lines = s.lines
    .sort((a, b) => a.job.number - b.job.number)
    .map((l) => {
      const prev = before.get(l.jobId) ?? 0;
      return {
        id: l.id,
        job: {
          id: l.job.id,
          number: l.job.number,
          customerPo: l.job.customerPo,
          part: itemOf(l.job),
        },
        ordered: orderQuantity(l.job),
        shippedBefore: prev,
        quantity: l.quantity,
        finalShipment: l.finalShipment,
        backordered: l.finalShipment
          ? 0
          : Math.max(0, l.job.quantity - prev - l.quantity),
      };
    });
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    shipDate: s.shipDate,
    customer: s.customer,
    shipTo: [
      s.shipToName,
      s.shipToLine1,
      s.shipToLine2,
      [s.shipToCity, s.shipToState, s.shipToPostal].filter(Boolean).join(", "),
      s.shipToCountry,
    ].filter((x): x is string => Boolean(x)),
    carrier: s.carrier,
    trackingNumber: s.trackingNumber,
    notes: s.notes,
    createdByName: s.createdByName,
    voidedAt: s.voidedAt,
    lines,
  };
}

/** Shipments that include a job, for the job page. */
export async function shipmentsForJob(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_VIEW);
  const rows = await tenantDb(ctx.companyId).shipmentLine.findMany({
    where: { jobId },
    include: {
      shipment: {
        select: { id: true, number: true, shipDate: true, status: true },
      },
    },
    orderBy: { shipment: { number: "asc" } },
  });
  return {
    shipped: rows
      .filter((r) => r.shipment.status === "SHIPPED")
      .reduce((n, r) => n + r.quantity, 0),
    shipments: rows.map((r) => ({
      ...r.shipment,
      quantity: r.quantity,
      finalShipment: r.finalShipment,
    })),
  };
}
