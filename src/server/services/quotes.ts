import { z } from "zod";
import { Prisma, QuoteStatus } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, optionalText } from "./validation";
import { priceQuantity, type QuantityPrice } from "./quote-pricing";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

const CAN_USE = ["ADMIN", "OFFICE"] as const;
const FIRST_QUOTE_NUMBER = 1001;

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  WON: "Won",
  LOST: "Lost",
};

/** Which status changes are allowed, and what the button says. */
export const STATUS_CHANGES: Record<QuoteStatus, { to: QuoteStatus; label: string }[]> = {
  DRAFT: [{ to: "SENT", label: "Mark as sent" }],
  SENT: [
    { to: "WON", label: "Mark won" },
    { to: "LOST", label: "Mark lost" },
    { to: "DRAFT", label: "Back to draft" },
  ],
  WON: [{ to: "SENT", label: "Reopen" }],
  LOST: [{ to: "SENT", label: "Reopen" }],
};

export const quoteNumberLabel = (n: number) => `Q-${n}`;

// ---------- reading ----------

const lineInclude = {
  part: { select: { id: true, partNumber: true, revision: true, description: true, material: true } },
  operations: {
    orderBy: { sequence: "asc" as const },
    include: { workCenter: { select: { id: true, name: true } } },
  },
  outside: { orderBy: { createdAt: "asc" as const } },
  quantities: { orderBy: { quantity: "asc" as const } },
} satisfies Prisma.QuoteLineInclude;

type LineRow = Prisma.QuoteLineGetPayload<{ include: typeof lineInclude }>;

function priceLine(line: LineRow): QuantityPrice[] {
  return line.quantities.map((q) => priceQuantity(line, q.quantity, q.unitPriceOverride));
}

/** Converts a line to plain strings (safe to send to the browser) with prices. */
function lineView(line: LineRow) {
  const prices = priceLine(line);
  return {
    id: line.id,
    part: line.part,
    materialCostPerPiece: line.materialCostPerPiece.toString(),
    markupPercent: line.markupPercent.toString(),
    operations: line.operations.map((o) => ({
      id: o.id,
      sequence: o.sequence,
      workCenter: o.workCenter,
      description: o.description,
      setupHours: o.setupHours.toString(),
      runMinutesPerPiece: o.runMinutesPerPiece.toString(),
      hourlyRate: o.hourlyRate.toFixed(2),
    })),
    outside: line.outside.map((o) => ({
      id: o.id,
      description: o.description,
      vendor: o.vendor,
      costPerPiece: o.costPerPiece.toString(),
      lotCharge: o.lotCharge.toFixed(2),
    })),
    quantities: line.quantities.map((q, i) => ({
      id: q.id,
      quantity: q.quantity,
      unitPriceOverride: q.unitPriceOverride?.toFixed(2) ?? null,
      price: prices[i],
    })),
  };
}

export type QuoteLineView = ReturnType<typeof lineView>;

export async function getQuote(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const q = await tenantDb(ctx.companyId).quote.findFirst({
    where: { id },
    include: {
      customer: true,
      lines: { orderBy: { sortOrder: "asc" }, include: lineInclude },
    },
  });
  if (!q) throw new UserFacingError("Quote not found.");
  const { lines, ...rest } = q;
  return { ...rest, lines: lines.map(lineView) };
}

export async function listQuotes(ctx: Ctx, opts: { status?: QuoteStatus; search?: string } = {}) {
  requireRole(ctx, ...CAN_USE);
  const search = opts.search?.trim();
  const asNumber = search ? Number(search.replace(/^q-?/i, "")) : NaN;
  const rows = await tenantDb(ctx.companyId).quote.findMany({
    where: {
      ...(opts.status ? { status: opts.status } : {}),
      ...(search
        ? {
            OR: [
              { customer: { name: { contains: search, mode: "insensitive" as const } } },
              ...(Number.isInteger(asNumber) ? [{ number: asNumber }] : []),
            ],
          }
        : {}),
    },
    include: {
      customer: { select: { id: true, name: true } },
      lines: { include: lineInclude },
    },
    orderBy: { number: "desc" },
    take: 300,
  });
  return rows.map((q) => {
    // "Value" = the total at each line's first (smallest) quantity.
    let value = new Prisma.Decimal(0);
    for (const line of q.lines) {
      const first = priceLine(line)[0];
      if (first) value = value.add(first.total);
    }
    return {
      id: q.id,
      number: q.number,
      status: q.status,
      customer: q.customer,
      createdAt: q.createdAt,
      lineCount: q.lines.length,
      value: value.toFixed(2),
    };
  });
}

// ---------- quote header ----------

export async function createQuote(ctx: Ctx, customerId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const customer = await db.customer.findFirst({ where: { id: customerId } });
  if (!customer) throw new UserFacingError("Customer not found.");
  if (!customer.active) throw new UserFacingError("That customer is archived. Restore it first.");
  // Next number = highest + 1. Two people creating quotes at the same instant could
  // collide; the unique index catches that and we simply try again.
  for (let attempt = 0; attempt < 5; attempt++) {
    const last = await db.quote.findFirst({ orderBy: { number: "desc" }, select: { number: true } });
    const number = last ? last.number + 1 : FIRST_QUOTE_NUMBER;
    try {
      return await db.quote.create({ data: { companyId: ctx.companyId, customerId, number } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
  }
  throw new Error("Could not allocate a quote number");
}

async function getDraftQuote(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_USE);
  const q = await tenantDb(ctx.companyId).quote.findFirst({ where: { id: quoteId } });
  if (!q) throw new UserFacingError("Quote not found.");
  if (q.status !== "DRAFT") {
    throw new UserFacingError("Only draft quotes can be changed. Move it back to draft first.");
  }
  return q;
}

export const quoteHeaderSchema = z.object({
  validUntil: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const d = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: "custom", message: "Enter a valid date." });
        return z.NEVER;
      }
      return d;
    }),
  notes: optionalText(4000),
  internalNotes: optionalText(4000),
});

export async function updateQuoteHeader(ctx: Ctx, quoteId: string, input: z.input<typeof quoteHeaderSchema>) {
  const data = quoteHeaderSchema.parse(input);
  await getDraftQuote(ctx, quoteId);
  await tenantDb(ctx.companyId).quote.update({ where: { id: quoteId }, data });
}

export async function setQuoteStatus(ctx: Ctx, quoteId: string, to: QuoteStatus) {
  requireRole(ctx, ...CAN_USE);
  const quote = await getQuote(ctx, quoteId);
  if (!STATUS_CHANGES[quote.status].some((c) => c.to === to)) {
    throw new UserFacingError(
      `A ${QUOTE_STATUS_LABELS[quote.status].toLowerCase()} quote can't be marked ${QUOTE_STATUS_LABELS[to].toLowerCase()}.`,
    );
  }
  if (to === "SENT" && quote.status === "DRAFT") {
    if (quote.lines.length === 0) throw new UserFacingError("Add at least one part before sending.");
    const missing = quote.lines.find((l) => l.quantities.length === 0);
    if (missing) {
      throw new UserFacingError(`Add a quantity for ${missing.part.partNumber} before sending.`);
    }
  }
  const now = new Date();
  await tenantDb(ctx.companyId).quote.update({
    where: { id: quoteId },
    data: {
      status: to,
      ...(to === "SENT" && quote.status === "DRAFT" ? { sentAt: now } : {}),
      ...(to === "WON" || to === "LOST" ? { decidedAt: now } : {}),
      ...(to === "DRAFT" ? { sentAt: null } : {}),
      ...(to === "SENT" && quote.status !== "DRAFT" ? { decidedAt: null } : {}),
    },
  });
}

// ---------- lines ----------

/** Loads a line and checks its quote is a draft in this company. */
async function getDraftLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).quoteLine.findFirst({
    where: { id: lineId },
    include: { quote: true },
  });
  if (!line) throw new UserFacingError("Quote line not found.");
  if (line.quote.status !== "DRAFT") {
    throw new UserFacingError("Only draft quotes can be changed. Move it back to draft first.");
  }
  return line;
}

export async function addLine(ctx: Ctx, quoteId: string, partId: string) {
  const quote = await getDraftQuote(ctx, quoteId);
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id: partId } });
  if (!part) throw new UserFacingError("Part not found.");
  if (part.customerId !== quote.customerId) throw new UserFacingError("That part belongs to a different customer.");
  if (!part.active) throw new UserFacingError("That part is archived.");
  const last = await db.quoteLine.findFirst({
    where: { quoteId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  return db.quoteLine.create({
    data: { companyId: ctx.companyId, quoteId, partId, sortOrder: (last?.sortOrder ?? 0) + 1 },
  });
}

export const lineCostsSchema = z.object({
  materialCostPerPiece: decimalField("material cost per piece", { places: 4, max: 99_999_999, allowBlankAsZero: true }),
  markupPercent: decimalField("markup %", { places: 2, max: 1000, allowBlankAsZero: true }),
});

export async function updateLineCosts(ctx: Ctx, lineId: string, input: z.input<typeof lineCostsSchema>) {
  const data = lineCostsSchema.parse(input);
  await getDraftLine(ctx, lineId);
  await tenantDb(ctx.companyId).quoteLine.update({ where: { id: lineId }, data });
}

export async function removeLine(ctx: Ctx, lineId: string) {
  await getDraftLine(ctx, lineId);
  await tenantDb(ctx.companyId).quoteLine.delete({ where: { id: lineId } });
}

// ---------- operations ----------

export const operationSchema = z.object({
  workCenterId: z.string().min(1, { error: "Choose a work center." }),
  description: optionalText(200),
  setupHours: decimalField("setup hours", { places: 2, max: 9999, allowBlankAsZero: true }),
  runMinutesPerPiece: decimalField("run minutes per piece", { places: 2, max: 99_999, allowBlankAsZero: true }),
});

export async function addOperation(ctx: Ctx, lineId: string, input: z.input<typeof operationSchema>) {
  const data = operationSchema.parse(input);
  await getDraftLine(ctx, lineId);
  const db = tenantDb(ctx.companyId);
  const wc = await db.workCenter.findFirst({ where: { id: data.workCenterId } });
  if (!wc) throw new UserFacingError("Work center not found.");
  if (!wc.active) throw new UserFacingError("That work center is inactive.");
  const last = await db.quoteOperation.findFirst({
    where: { quoteLineId: lineId },
    orderBy: { sequence: "desc" },
    select: { sequence: true },
  });
  return db.quoteOperation.create({
    data: {
      ...data,
      companyId: ctx.companyId,
      quoteLineId: lineId,
      sequence: (last?.sequence ?? 0) + 10,
      hourlyRate: wc.hourlyRate, // snapshot
    },
  });
}

export async function removeOperation(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...CAN_USE);
  const op = await tenantDb(ctx.companyId).quoteOperation.findFirst({ where: { id: operationId } });
  if (!op) throw new UserFacingError("Step not found.");
  await getDraftLine(ctx, op.quoteLineId);
  await tenantDb(ctx.companyId).quoteOperation.delete({ where: { id: operationId } });
}

// ---------- outside services ----------

export const outsideSchema = z.object({
  description: z.string().trim().min(1, { error: "Describe the service." }).max(200),
  vendor: optionalText(200),
  costPerPiece: decimalField("cost per piece", { places: 4, max: 9_999_999, allowBlankAsZero: true }),
  lotCharge: decimalField("lot charge", { places: 2, max: 9_999_999, allowBlankAsZero: true }),
});

export async function addOutsideService(ctx: Ctx, lineId: string, input: z.input<typeof outsideSchema>) {
  const data = outsideSchema.parse(input);
  await getDraftLine(ctx, lineId);
  return tenantDb(ctx.companyId).quoteOutsideService.create({
    data: { ...data, companyId: ctx.companyId, quoteLineId: lineId },
  });
}

export async function removeOutsideService(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const o = await tenantDb(ctx.companyId).quoteOutsideService.findFirst({ where: { id } });
  if (!o) throw new UserFacingError("Outside service not found.");
  await getDraftLine(ctx, o.quoteLineId);
  await tenantDb(ctx.companyId).quoteOutsideService.delete({ where: { id } });
}

// ---------- quantities ----------

export const quantitySchema = z.object({
  quantity: z
    .string()
    .trim()
    .regex(/^\d+$/, { error: "Enter a whole number." })
    .transform(Number)
    .pipe(z.number().int().min(1, { error: "Quantity must be at least 1." }).max(10_000_000)),
  unitPriceOverride: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v : undefined))
    .pipe(decimalField("unit price", { places: 2, max: 99_999_999 }).optional()),
});

export async function addQuantity(ctx: Ctx, lineId: string, input: z.input<typeof quantitySchema>) {
  const data = quantitySchema.parse(input);
  await getDraftLine(ctx, lineId);
  try {
    return await tenantDb(ctx.companyId).quoteQuantity.create({
      data: {
        companyId: ctx.companyId,
        quoteLineId: lineId,
        quantity: data.quantity,
        unitPriceOverride: data.unitPriceOverride ?? null,
      },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new UserFacingError(`Quantity ${data.quantity} is already on this line.`);
    }
    throw e;
  }
}

export async function setQuantityOverride(ctx: Ctx, id: string, unitPriceOverride: string) {
  requireRole(ctx, ...CAN_USE);
  const q = await tenantDb(ctx.companyId).quoteQuantity.findFirst({ where: { id } });
  if (!q) throw new UserFacingError("Quantity not found.");
  await getDraftLine(ctx, q.quoteLineId);
  const value = unitPriceOverride.trim()
    ? decimalField("unit price", { places: 2, max: 99_999_999 }).parse(unitPriceOverride)
    : null;
  await tenantDb(ctx.companyId).quoteQuantity.update({ where: { id }, data: { unitPriceOverride: value } });
}

export async function removeQuantity(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const q = await tenantDb(ctx.companyId).quoteQuantity.findFirst({ where: { id } });
  if (!q) throw new UserFacingError("Quantity not found.");
  await getDraftLine(ctx, q.quoteLineId);
  await tenantDb(ctx.companyId).quoteQuantity.delete({ where: { id } });
}
