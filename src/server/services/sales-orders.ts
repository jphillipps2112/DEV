import { z } from "zod";
import { orderQuantity } from "./job-finish";
import { PaymentTerms, Prisma, type JobStatus } from "@/generated/prisma/client";
import { itemOf } from "@/lib/items";
import { todayIn } from "@/lib/dates";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalDateField, optionalText } from "./validation";
import { priceQuantity } from "./quote-pricing";
import { quoteShipTo } from "./quotes";
import { assertUsableRevision, partFitsCustomer } from "./parts";
import { buildJobPlan, type JobPlan } from "./job-plan";
import {
  assemblyModeField, createJobsWithOps, jobNumberLabel, planToJob, quantityField, quotedMaterials, quotedSteps, stockQuantityField, type NewJob,
} from "./jobs";
import { createOrderRecord, discardOrderRecord, salesOrderLabel } from "./sales-order-core";
import { chargeViews, lineChargeUpdateSchema, resolveCharge, type lineChargeSchema } from "./misc-charges";

export { salesOrderLabel } from "./sales-order-core";

/**
 * Sales orders: the customer's PO, with entered / need-by / promise dates and lines (part or
 * quick item, quantity, price). Lines are released to jobs, one or more jobs per line. Admin + Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { timeZone?: string; userName?: string };
const CAN_USE = ["ADMIN", "OFFICE"] as const;

// ---------- reading ----------

const orderInclude = {
  customer: { select: { id: true, name: true } },
  quote: { select: { id: true, number: true } },
  lines: {
    orderBy: { lineNumber: "asc" as const },
    include: {
      part: { select: { id: true, partNumber: true, revision: true, description: true, active: true } },
      quoteLine: { select: { id: true } },
      charges: { orderBy: { createdAt: "asc" as const } },
      jobs: {
        orderBy: { number: "asc" as const },
        select: {
          id: true, number: true, subNumber: true, quantity: true, stockQuantity: true, status: true, dueDate: true,
          shipmentLines: { where: { shipment: { status: "SHIPPED" as const } }, select: { quantity: true } },
        },
      },
    },
  },
} satisfies Prisma.SalesOrderInclude;

type OrderRow = Prisma.SalesOrderGetPayload<{ include: typeof orderInclude }>;

const LIVE: JobStatus[] = ["OPEN", "IN_PROGRESS", "COMPLETE", "SHIPPED"];

export type LineProgress = "NOT_RELEASED" | "PARTLY_RELEASED" | "RELEASED" | "SHIPPED";
export const LINE_PROGRESS_LABELS: Record<LineProgress, string> = {
  NOT_RELEASED: "Not released",
  PARTLY_RELEASED: "Partly released",
  RELEASED: "Released",
  SHIPPED: "Shipped",
};

function lineView(o: OrderRow, l: OrderRow["lines"][number], today: Date) {
  const live = l.jobs.filter((j) => LIVE.includes(j.status));
  const released = live.reduce((s, j) => s + orderQuantity(j), 0);
  const shipped = l.jobs.reduce((s, j) => s + j.shipmentLines.reduce((a, x) => a + x.quantity, 0), 0);
  // Shipped = everything shipped, or every job on the line closed out as shipped.
  const allShipped = shipped >= l.quantity || (live.length > 0 && live.every((j) => j.status === "SHIPPED") && released >= l.quantity);
  const progress: LineProgress = allShipped
    ? "SHIPPED"
    : released === 0
      ? "NOT_RELEASED"
      : released < l.quantity
        ? "PARTLY_RELEASED"
        : "RELEASED";
  const promiseDate = l.promiseDate ?? o.promiseDate;
  return {
    id: l.id,
    lineNumber: l.lineNumber,
    item: itemOf(l),
    partId: l.partId,
    freeform: l.partId === null,
    fromQuote: l.quoteLineId !== null,
    quantity: l.quantity,
    unitPrice: l.unitPrice.toFixed(2),
    /** Parts only: quantity × unit price. */
    partsTotal: l.unitPrice.mul(l.quantity).toFixed(2),
    ...chargeViews(l.charges),
    /** Parts plus the line's charges. */
    total: l.unitPrice.mul(l.quantity).add(l.charges.reduce((t, c) => t.add(c.amount), new Prisma.Decimal(0))).toFixed(2),
    needBy: l.needBy ?? o.needBy,
    promiseDate,
    ownNeedBy: l.needBy,
    ownPromiseDate: l.promiseDate,
    notes: l.notes,
    released,
    shipped,
    toRelease: Math.max(l.quantity - released, 0),
    progress,
    late: o.status === "OPEN" && progress !== "SHIPPED" && promiseDate !== null && promiseDate < today,
    jobs: l.jobs.map((j) => ({
      id: j.id,
      label: jobNumberLabel(j.number, j.subNumber),
      quantity: orderQuantity(j),
      stockQuantity: j.stockQuantity,
      status: j.status,
      dueDate: j.dueDate,
    })),
  };
}

function orderView(ctx: Ctx, o: OrderRow) {
  const today = todayIn(ctx.timeZone ?? "UTC");
  const lines = o.lines.map((l) => lineView(o, l, today));
  const total = o.lines.reduce(
    (s, l) => s.add(l.unitPrice.mul(l.quantity)).add(l.charges.reduce((t, c) => t.add(c.amount), new Prisma.Decimal(0))),
    new Prisma.Decimal(0),
  );
  const status =
    o.status === "CANCELLED"
      ? "Cancelled"
      : lines.length && lines.every((l) => l.progress === "SHIPPED")
        ? "Shipped"
        : lines.some((l) => l.released > 0)
          ? "In work"
          : "Open";
  return {
    id: o.id,
    number: o.number,
    label: salesOrderLabel(o.number),
    status: o.status,
    statusLabel: status,
    customer: o.customer,
    quote: o.quote,
    customerPo: o.customerPo,
    enteredAt: o.enteredAt,
    enteredByName: o.enteredByName,
    needBy: o.needBy,
    promiseDate: o.promiseDate,
    shipTo: {
      name: o.shipToName,
      line1: o.shipToLine1,
      line2: o.shipToLine2,
      city: o.shipToCity,
      state: o.shipToState,
      postal: o.shipToPostal,
      country: o.shipToCountry,
    },
    paymentTerms: o.paymentTerms,
    notes: o.notes,
    total: total.toFixed(2),
    late: lines.some((l) => l.late),
    lines,
    hasJobs: lines.some((l) => l.jobs.some((j) => j.status !== "CANCELLED")),
  };
}

export type SalesOrderView = ReturnType<typeof orderView>;

export async function listSalesOrders(
  ctx: Ctx,
  opts: { status?: "OPEN" | "CANCELLED" | "ALL" | "LATE"; search?: string; customerId?: string } = {},
) {
  requireRole(ctx, ...CAN_USE);
  const search = opts.search?.trim();
  const asNumber = search ? Number(search.replace(/^so-?/i, "")) : NaN;
  const rows = await tenantDb(ctx.companyId).salesOrder.findMany({
    where: {
      ...(opts.status === "OPEN" || opts.status === "LATE" ? { status: "OPEN" as const } : {}),
      ...(opts.status === "CANCELLED" ? { status: "CANCELLED" as const } : {}),
      ...(opts.customerId ? { customerId: opts.customerId } : {}),
      ...(search
        ? {
            OR: [
              { customer: { name: { contains: search, mode: "insensitive" as const } } },
              { customerPo: { contains: search, mode: "insensitive" as const } },
              { lines: { some: { part: { partNumber: { contains: search, mode: "insensitive" as const } } } } },
              { lines: { some: { freeformNumber: { contains: search, mode: "insensitive" as const } } } },
              ...(Number.isInteger(asNumber) ? [{ number: asNumber }] : []),
            ],
          }
        : {}),
    },
    include: orderInclude,
    orderBy: { number: "desc" },
    take: 500,
  });
  const views = rows.map((o) => orderView(ctx, o));
  if (opts.status === "OPEN") return views.filter((v) => v.statusLabel !== "Shipped");
  if (opts.status === "LATE") return views.filter((v) => v.late);
  return views;
}

export async function getSalesOrder(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const o = await tenantDb(ctx.companyId).salesOrder.findFirst({ where: { id }, include: orderInclude });
  if (!o) throw new UserFacingError("Sales order not found.");
  return orderView(ctx, o);
}

export async function salesOrdersForQuote(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).salesOrder.findMany({
    where: { quoteId },
    select: { id: true, number: true, customerPo: true, status: true },
    orderBy: { number: "asc" },
  });
  return rows.map((r) => ({ ...r, label: salesOrderLabel(r.number) }));
}

// ---------- header ----------

export const salesOrderSchema = z.object({
  customerId: z.string().min(1, { error: "Choose a customer." }),
  customerPo: optionalText(100),
  needBy: optionalDateField("need-by date"),
  promiseDate: optionalDateField("promise date"),
  notes: optionalText(4000),
});

/** A new, empty sales order for a customer (lines are added next). */
export async function createSalesOrder(ctx: Ctx, input: z.input<typeof salesOrderSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = salesOrderSchema.parse(input);
  const { order } = await createOrderRecord(ctx, data, []);
  return order;
}

export const salesOrderUpdateSchema = z.object({
  customerPo: optionalText(100),
  needBy: optionalDateField("need-by date"),
  promiseDate: optionalDateField("promise date"),
  notes: optionalText(4000),
  shipToName: z.string().trim().min(1, { error: "Enter who it ships to." }).max(200),
  shipToLine1: optionalText(),
  shipToLine2: optionalText(),
  shipToCity: optionalText(100),
  shipToState: optionalText(100),
  shipToPostal: optionalText(20),
  shipToCountry: optionalText(100),
  paymentTerms: z.enum(PaymentTerms, { error: "Choose payment terms." }),
});

async function getOpenOrder(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const o = await tenantDb(ctx.companyId).salesOrder.findFirst({ where: { id } });
  if (!o) throw new UserFacingError("Sales order not found.");
  if (o.status === "CANCELLED") throw new UserFacingError("This sales order is cancelled. Reopen it to change it.");
  return o;
}

/** Changes the header. A new customer PO is copied onto the order's jobs (and their sub-jobs). */
export async function updateSalesOrder(ctx: Ctx, id: string, input: z.input<typeof salesOrderUpdateSchema>) {
  const data = salesOrderUpdateSchema.parse(input);
  const o = await getOpenOrder(ctx, id);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.salesOrder.update({ where: { id, companyId: ctx.companyId }, data });
    if (data.customerPo !== o.customerPo) {
      const where = { companyId: ctx.companyId, salesOrderLine: { salesOrderId: id } };
      await tx.job.updateMany({ where, data: { customerPo: data.customerPo } });
      await tx.job.updateMany({ where: { companyId: ctx.companyId, parentJob: where }, data: { customerPo: data.customerPo } });
    }
  });
}

/** Only an order with no live jobs can be cancelled (cancel its jobs first). */
export async function cancelSalesOrder(ctx: Ctx, id: string) {
  await getOpenOrder(ctx, id);
  const t = tenantDb(ctx.companyId);
  const live = await t.job.count({ where: { salesOrderLine: { salesOrderId: id }, status: { not: "CANCELLED" } } });
  if (live) throw new UserFacingError("This order has jobs. Cancel its jobs first, then the order.");
  await t.salesOrder.update({ where: { id }, data: { status: "CANCELLED" } });
}

export async function reopenSalesOrder(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const t = tenantDb(ctx.companyId);
  const o = await t.salesOrder.findFirst({ where: { id } });
  if (!o) throw new UserFacingError("Sales order not found.");
  if (o.status !== "CANCELLED") throw new UserFacingError("Only cancelled orders can be reopened.");
  await t.salesOrder.update({ where: { id }, data: { status: "OPEN" } });
}

// ---------- lines ----------

const priceField = decimalField("a unit price", { places: 2, max: 99_999_999 });

export const salesOrderLineSchema = z
  .object({
    partId: optionalText(100),
    freeformNumber: optionalText(60),
    freeformDescription: optionalText(500),
    quantity: quantityField,
    unitPrice: priceField,
    needBy: optionalDateField("need-by date"),
    promiseDate: optionalDateField("promise date"),
    notes: optionalText(1000),
  })
  .superRefine((l, c) => {
    if (!l.partId && !l.freeformDescription) {
      c.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe what is being made." });
    }
  });

export async function addSalesOrderLine(ctx: Ctx, orderId: string, input: z.input<typeof salesOrderLineSchema>) {
  const data = salesOrderLineSchema.parse(input);
  const o = await getOpenOrder(ctx, orderId);
  const t = tenantDb(ctx.companyId);
  if (data.partId) {
    const part = await t.part.findFirst({ where: { id: data.partId } });
    if (!part || !partFitsCustomer(part, o.customerId))
      throw new UserFacingError("Choose a manufactured part of this customer's, or a shop part.");
    if (!part.active) throw new UserFacingError("That part is archived.");
    await assertUsableRevision(ctx, part);
  }
  const last = await t.salesOrderLine.findFirst({ where: { salesOrderId: orderId }, orderBy: { lineNumber: "desc" } });
  return t.salesOrderLine.create({
    data: {
      companyId: ctx.companyId,
      salesOrderId: orderId,
      lineNumber: (last?.lineNumber ?? 0) + 1,
      partId: data.partId,
      freeformNumber: data.partId ? null : data.freeformNumber,
      freeformDescription: data.partId ? null : data.freeformDescription,
      quantity: data.quantity,
      unitPrice: data.unitPrice,
      needBy: data.needBy,
      promiseDate: data.promiseDate,
      notes: data.notes,
    },
  });
}

export const salesOrderLineUpdateSchema = z.object({
  quantity: quantityField,
  unitPrice: priceField,
  needBy: optionalDateField("need-by date"),
  promiseDate: optionalDateField("promise date"),
  notes: optionalText(1000),
});

async function getLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).salesOrderLine.findFirst({
    where: { id: lineId },
    include: { salesOrder: true, quoteLine: { include: { operations: true, outside: true, materials: true } } },
  });
  if (!line) throw new UserFacingError("Order line not found.");
  if (line.salesOrder.status === "CANCELLED") throw new UserFacingError("This sales order is cancelled. Reopen it to change it.");
  return line;
}

/** Changes a line. Jobs already made keep their own quantity, price and due date. */
export async function updateSalesOrderLine(ctx: Ctx, lineId: string, input: z.input<typeof salesOrderLineUpdateSchema>) {
  const data = salesOrderLineUpdateSchema.parse(input);
  await getLine(ctx, lineId);
  await tenantDb(ctx.companyId).salesOrderLine.update({ where: { id: lineId }, data });
}

export async function removeSalesOrderLine(ctx: Ctx, lineId: string) {
  await getLine(ctx, lineId);
  const t = tenantDb(ctx.companyId);
  if (await t.job.count({ where: { salesOrderLineId: lineId } }))
    throw new UserFacingError("This line has jobs, so it stays on the order. Change its quantity instead.");
  await t.salesOrderLine.delete({ where: { id: lineId } });
}

// ---------- miscellaneous charges ----------

export async function addSalesOrderLineCharge(ctx: Ctx, lineId: string, input: z.input<typeof lineChargeSchema>) {
  await getLine(ctx, lineId);
  const c = await resolveCharge(ctx, input);
  return tenantDb(ctx.companyId).salesOrderLineCharge.create({ data: { companyId: ctx.companyId, salesOrderLineId: lineId, ...c } });
}

async function getCharge(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const c = await tenantDb(ctx.companyId).salesOrderLineCharge.findFirst({ where: { id } });
  if (!c) throw new UserFacingError("Charge not found.");
  await getLine(ctx, c.salesOrderLineId);
  return c;
}

export async function updateSalesOrderLineCharge(ctx: Ctx, id: string, input: z.input<typeof lineChargeUpdateSchema>) {
  const data = lineChargeUpdateSchema.parse(input);
  await getCharge(ctx, id);
  await tenantDb(ctx.companyId).salesOrderLineCharge.update({ where: { id }, data });
}

export async function removeSalesOrderLineCharge(ctx: Ctx, id: string) {
  await getCharge(ctx, id);
  await tenantDb(ctx.companyId).salesOrderLineCharge.delete({ where: { id } });
}

export const releaseSchema = z.object({
  quantity: quantityField,
  /** Extra to make for stock on the same job (part records only). */
  stockQuantity: stockQuantityField,
  dueDate: dateField("due date"),
  assemblyMode: assemblyModeField,
});

type LineForJob = Awaited<ReturnType<typeof getLine>>;

/** What a job for this line looks like: quoted steps, or the part's routing and BOM. */
async function jobForLine(ctx: Ctx, line: LineForJob, quantity: number, dueDate: Date, mode?: "ONE_JOB" | "SUB_JOBS", stockQuantity = 0): Promise<NewJob> {
  if (stockQuantity > 0 && !line.partId) throw new UserFacingError("Only part records can be made for stock.");
  let plan: JobPlan = { steps: [], materials: [], subs: [] };
  if (line.quoteLine) {
    const q = line.quoteLine;
    const steps = quotedSteps(q);
    plan = line.partId ? await buildJobPlan(ctx, line.partId, mode ?? "ONE_JOB", steps) : { steps, materials: [], subs: [] };
    // Lines with their own materials list give the job its materials (older lines: the part's BOM).
    if (q.materialsListed) {
      const subJobs = plan.subs.length > 0;
      plan = {
        ...plan,
        materials: subJobs
          ? [
              ...plan.materials.filter((m) => m.madeOnSub !== null),
              // Parts made on a sub-job are already listed as "Made on J-…".
              ...quotedMaterials(q.materials, true).filter((m) => !plan.subs.some((sub) => sub.partId === m.partId)),
            ]
          : quotedMaterials(q.materials),
      };
    }
  } else if (line.partId) {
    const part = await tenantDb(ctx.companyId).part.findFirst({ where: { id: line.partId } });
    if (!part?.active) throw new UserFacingError("That part is archived.");
    plan = await buildJobPlan(ctx, line.partId, mode ?? "ONE_JOB");
  }
  return planToJob(plan, {
    customerId: line.salesOrder.customerId,
    partId: line.partId,
    freeformNumber: line.partId ? null : line.freeformNumber,
    freeformDescription: line.partId ? null : line.freeformDescription,
    quoteId: line.quoteLine ? line.salesOrder.quoteId : null,
    quantity: quantity + stockQuantity,
    stockQuantity,
    unitPrice: line.unitPrice,
    dueDate,
    customerPo: line.salesOrder.customerPo,
    salesOrderLineId: line.id,
  });
}

/** Makes a job for (part of) a line. Quantity defaults to what's not yet released. */
export async function releaseLine(ctx: Ctx, lineId: string, input: z.input<typeof releaseSchema>) {
  const data = releaseSchema.parse(input);
  const line = await getLine(ctx, lineId);
  const [job] = await createJobsWithOps(ctx, [await jobForLine(ctx, line, data.quantity, data.dueDate, data.assemblyMode, data.stockQuantity)]);
  return job;
}

/**
 * "Create jobs" on a sales order: a job for every line with something left to release, for what's left, due on the
 * line's promise date (or the order's). Assemblies get one job for everything; no extra for stock (use "Make job" on a
 * line for those choices). All the jobs are made, or none.
 */
export async function releaseAllLines(ctx: Ctx, orderId: string) {
  const order = await getSalesOrder(ctx, orderId);
  if (order.status === "CANCELLED") throw new UserFacingError("This order is cancelled. Reopen it first.");
  const open = order.lines.filter((l) => l.toRelease > 0 && l.progress !== "SHIPPED");
  if (open.length === 0) throw new UserFacingError("Every line already has its jobs.");
  const missing = open.find((l) => !l.promiseDate);
  if (missing) throw new UserFacingError(`Give line ${missing.lineNumber} (or the order) a promise date first: it becomes the job's due date.`);
  const jobs: NewJob[] = [];
  for (const l of open) jobs.push(await jobForLine(ctx, await getLine(ctx, l.id), l.toRelease, l.promiseDate!, "ONE_JOB"));
  return createJobsWithOps(ctx, jobs);
}

/**
 * For New job → "From a sales order": open order lines with something left to release, newest order first. The search
 * matches the order number, customer, customer PO or part number.
 */
export async function linesToRelease(ctx: Ctx, opts: { q?: string } = {}) {
  const q = opts.q?.trim().toLowerCase() ?? "";
  const orders = await listSalesOrders(ctx, { status: "OPEN", search: q });
  const has = (v: string | null | undefined) => !!v && v.toLowerCase().includes(q);
  return orders
    .flatMap((o) => {
      // An order found by its number, customer or PO shows every line; one found by a part shows only those lines.
      const wholeOrder = !q || has(o.label) || has(o.customer.name) || has(o.customerPo);
      return o.lines
        .filter((l) => wholeOrder || has(l.item.partNumber) || has(l.item.description))
        .filter((l) => l.toRelease > 0 && l.progress !== "SHIPPED")
        .map((l) => ({ orderId: o.id, orderLabel: o.label, customer: o.customer, customerPo: o.customerPo, line: l }));
    })
    .slice(0, 100);
}

// ---------- from a won quote ----------

export const convertQuoteSchema = z.object({
  customerPo: optionalText(100),
  needBy: optionalDateField("need-by date"),
  /** Make every line's job straight away (default) or leave the lines to release later. */
  makeJobs: z.boolean().default(true),
  lines: z
    .array(
      z.object({
        lineId: z.string().min(1),
        quantity: quantityField,
        /** The promise date for the line, and the due date of its job. */
        dueDate: dateField("promise date"),
        /** For assemblies: one job for everything (default), or a main job plus sub-jobs. */
        assemblyMode: assemblyModeField,
      }),
    )
    .min(1, { error: "Choose at least one part the customer ordered." }),
});

/**
 * Turns a won quote into a sales order: one line per chosen quote line, at the quoted price for
 * that quantity (or worked out fresh for another quantity). With makeJobs, each line's job is
 * made too, with the quote's steps and outside services at the quoted rates and costs.
 */
export async function createSalesOrderFromQuote(ctx: Ctx, quoteId: string, input: z.input<typeof convertQuoteSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = convertQuoteSchema.parse(input);
  const t = tenantDb(ctx.companyId);
  const quote = await t.quote.findFirst({
    where: { id: quoteId },
    include: { lines: { include: { quantities: true, operations: true, outside: true, charges: { orderBy: { createdAt: "asc" } } } } },
  });
  if (!quote) throw new UserFacingError("Quote not found.");
  // A sent quote the customer has just ordered from is marked won once its order is made.
  if (quote.status !== "WON" && quote.status !== "SENT") throw new UserFacingError("Only sent or won quotes can become sales orders.");

  const lines = data.lines.map((chosen) => {
    const line = quote.lines.find((l) => l.id === chosen.lineId);
    if (!line) throw new UserFacingError("That part is not on this quote.");
    const brk = line.quantities.find((q) => q.quantity === chosen.quantity);
    return {
      partId: line.partId,
      freeformNumber: line.freeformNumber,
      freeformDescription: line.freeformDescription,
      quoteLineId: line.id,
      quantity: chosen.quantity,
      unitPrice: priceQuantity(line, chosen.quantity, brk?.unitPriceOverride ?? null).unitPrice,
      promiseDate: chosen.dueDate,
      charges: line.charges.map((c) => ({ miscChargeId: c.miscChargeId, description: c.description, amount: c.amount.toFixed(2) })),
    };
  });
  const { order, lines: created } = await createOrderRecord(
    ctx,
    { customerId: quote.customerId, quoteId: quote.id, customerPo: data.customerPo, needBy: data.needBy, shipTo: quoteShipTo(quote) },
    lines,
  );
  const markWon = async () => {
    if (quote.status === "SENT") await t.quote.update({ where: { id: quote.id }, data: { status: "WON", decidedAt: new Date() } });
  };
  if (!data.makeJobs) {
    await markWon();
    return { order, jobs: [] };
  }
  try {
    const jobs: NewJob[] = [];
    for (const [i, chosen] of data.lines.entries()) {
      const line = await getLine(ctx, created[i].id);
      jobs.push(await jobForLine(ctx, line, chosen.quantity, chosen.dueDate, chosen.assemblyMode));
    }
    const made = await createJobsWithOps(ctx, jobs);
    await markWon();
    return { order, jobs: made };
  } catch (e) {
    await discardOrderRecord(ctx, order.id);
    throw e;
  }
}

export type QuoteToOrder = {
  id: string;
  number: number;
  status: "SENT" | "WON";
  customerName: string;
  sentAt: Date | null;
  validUntil: Date | null;
  lines: string[];
};

/**
 * For New sales order → "From a quote": sent and won quotes that aren't on a live sales order yet, newest first.
 * Every word typed must appear in the quote number, customer name, or a line's part number or description.
 */
export async function quotesToOrder(ctx: Ctx, opts: { q?: string; customerId?: string } = {}): Promise<QuoteToOrder[]> {
  requireRole(ctx, ...CAN_USE);
  const words = (opts.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const contains = (w: string) => ({ contains: w, mode: "insensitive" as const });
  const rows = await tenantDb(ctx.companyId).quote.findMany({
    where: {
      status: { in: ["SENT", "WON"] },
      salesOrders: { none: { status: { not: "CANCELLED" } } },
      ...(opts.customerId ? { customerId: opts.customerId } : {}),
      AND: words.map((w) => {
        const n = Number(w.replace(/^q-?/i, ""));
        return {
          OR: [
            ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : []),
            { customer: { name: contains(w) } },
            { lines: { some: { part: { partNumber: contains(w) } } } },
            { lines: { some: { part: { description: contains(w) } } } },
            { lines: { some: { freeformNumber: contains(w) } } },
            { lines: { some: { freeformDescription: contains(w) } } },
          ],
        };
      }),
    },
    include: {
      customer: { select: { name: true } },
      lines: { orderBy: { sortOrder: "asc" }, include: { part: { select: { partNumber: true, revision: true, description: true } } } },
    },
    orderBy: { number: "desc" },
    take: 50,
  });
  return rows.map((q) => ({
    id: q.id,
    number: q.number,
    status: q.status as "SENT" | "WON",
    customerName: q.customer.name,
    sentAt: q.sentAt,
    validUntil: q.validUntil,
    lines: q.lines.map((l) => {
      const item = itemOf(l);
      return item.partNumber ? `${item.partNumber}${item.revision ? ` Rev ${item.revision}` : ""}` : item.description;
    }),
  }));
}

/** A won quote straight to jobs (through a sales order). Returns the jobs. */
export async function createJobsFromQuote(ctx: Ctx, quoteId: string, input: z.input<typeof convertQuoteSchema>) {
  return (await createSalesOrderFromQuote(ctx, quoteId, { ...input, makeJobs: true })).jobs;
}
