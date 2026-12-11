import { z } from "zod";
import { itemOf } from "@/lib/items";
import { Prisma, QuoteStatus } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { addressForContact, type Address } from "./customer-locations";
import { UserFacingError } from "./errors";
import { decimalField, optionalDateField, optionalText } from "./validation";
import { MARKUP_KEYS, markupFromMargin, priceQuantity, worksheet, type QuantityPrice } from "./quote-pricing";
import { withNextNumber } from "./numbering";
import { laborBurdenPercent, markupField, quoteLineDefaults } from "./company";
import { assertUsableRevision, partFitsCustomer, partLabel } from "./parts";
import { materialRowsFromPart, materialTotal, writeMaterialRows } from "./quote-materials";
import { checkPickedRate, hourlyRateFor } from "./billing-rates";
import { chargeViews, lineChargeUpdateSchema, resolveCharge, type lineChargeSchema } from "./misc-charges";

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
  part: { select: { id: true, partNumber: true, revision: true, description: true, productClass: { select: { id: true, name: true } } } },
  operations: {
    orderBy: { sequence: "asc" as const },
    include: { workCenter: { select: { id: true, name: true } } },
  },
  outside: { orderBy: [{ sequence: "asc" as const }, { createdAt: "asc" as const }] },
  quantities: { orderBy: { quantity: "asc" as const } },
  billingRate: { select: { id: true, name: true, active: true } },
  charges: { orderBy: { createdAt: "asc" as const } },
  materials: { orderBy: { sequence: "asc" as const } },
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
    part: itemOf(line),
    freeform: line.partId === null,
    materialCostPerPiece: line.materialCostPerPiece.toString(),
    /** The line's own materials list; when it has rows, the material cost per piece is its total. */
    materials: line.materials.map((m) => ({
      id: m.id,
      partId: m.partId,
      description: m.description,
      quantityPer: m.quantityPer.toString(),
      unit: m.unit,
      unitCost: m.unitCost?.toString() ?? null,
      costPerPiece: m.unitCost === null ? null : m.quantityPer.mul(m.unitCost).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP).toString(),
      level: m.level,
      forPart: m.forPart,
    })),
    materialsListed: line.materialsListed,
    materialFromList: line.materials.length > 0,
    /** Pricing worksheet settings. */
    pricingMethod: line.pricingMethod,
    markups: Object.fromEntries(MARKUP_KEYS.map((k) => [k, line[k].toString()])) as Record<(typeof MARKUP_KEYS)[number], string>,
    /** This line's own billing rate; null = the quote's. */
    billingRate: line.billingRate,
    /** Flat charges (tooling, handling…), the same at every quantity. */
    ...chargeViews(line.charges),
    operations: line.operations.map((o) => ({
      id: o.id,
      sequence: o.sequence,
      workCenter: o.workCenter,
      description: o.description,
      setupHours: o.setupHours.toString(),
      runMinutesPerPiece: o.runMinutesPerPiece.toString(),
      hourlyRate: o.hourlyRate.toFixed(2),
    })),
    freeformNumber: line.freeformNumber ?? "",
    freeformDescription: line.freeformDescription ?? "",
    outside: line.outside.map((o) => ({
      id: o.id,
      sequence: o.sequence,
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
      customer: {
        include: {
          contacts: {
            orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
            select: { id: true, name: true, isPrimary: true, location: { select: { name: true } } },
          },
        },
      },
      billingRate: { select: { id: true, name: true, active: true } },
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
      sentAt: q.sentAt,
      validUntil: q.validUntil,
      lineCount: q.lines.length,
      /** The product classes of the quote's parts, e.g. "Brackets, Fittings" (for filtering and grouping). */
      productClasses: [...new Set(q.lines.map((l) => l.part?.productClass?.name).filter((n): n is string => !!n))].sort().join(", "),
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
  return withNextNumber(
    async () => (await db.quote.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
    FIRST_QUOTE_NUMBER,
    async (number) => {
      // Start with the primary contact (or the only one) and their location's address.
      const contacts = await db.contact.findMany({ where: { customerId }, orderBy: [{ isPrimary: "desc" }, { name: "asc" }], take: 2 });
      const contact = contacts[0]?.isPrimary || contacts.length === 1 ? contacts[0] : null;
      const address = await addressForContact(db, customerId, contact?.locationId ?? null);
      return db.quote.create({
        data: { companyId: ctx.companyId, customerId, number, contactId: contact?.id ?? null, contactName: contact?.name ?? null, ...quoteAddress(address) },
      });
    },
  );
}

function quoteAddress(a: Address) {
  return {
    addressName: a.name,
    addressLine1: a.line1,
    addressLine2: a.line2,
    addressCity: a.city,
    addressState: a.state,
    addressPostal: a.postalCode,
    addressCountry: a.country,
  };
}

/** The quote's address as a ship-to for its sales order; null when the quote has none. */
export function quoteShipTo(q: {
  addressName: string | null; addressLine1: string | null; addressLine2: string | null; addressCity: string | null;
  addressState: string | null; addressPostal: string | null; addressCountry: string | null;
}): Address | null {
  if (!q.addressLine1 && !q.addressCity) return null;
  return {
    name: q.addressName, line1: q.addressLine1, line2: q.addressLine2, city: q.addressCity,
    state: q.addressState, postalCode: q.addressPostal, country: q.addressCountry,
  };
}

/**
 * Picks the customer's contact for the quote (blank = none). Their name is copied onto the quote and
 * the address is replaced with their location's (the customer's default location if they have none).
 */
export async function setQuoteContact(ctx: Ctx, quoteId: string, contactId: string | null) {
  const q = await getDraftQuote(ctx, quoteId);
  const db = tenantDb(ctx.companyId);
  if (!contactId) {
    await db.quote.update({ where: { id: quoteId }, data: { contactId: null, contactName: null } });
    return;
  }
  const contact = await db.contact.findFirst({ where: { id: contactId, customerId: q.customerId } });
  if (!contact) throw new UserFacingError("That contact isn't one of this customer's.");
  const address = await addressForContact(db, q.customerId, contact.locationId);
  await db.quote.update({
    where: { id: quoteId },
    data: { contactId: contact.id, contactName: contact.name, ...quoteAddress(address) },
  });
}

export const quoteAddressSchema = z.object({
  addressName: optionalText(100),
  addressLine1: optionalText(),
  addressLine2: optionalText(),
  addressCity: optionalText(100),
  addressState: optionalText(100),
  addressPostal: optionalText(20),
  addressCountry: optionalText(100),
});

/** The address printed on the quote, typed over on this quote only (the customer's locations don't change). */
export async function updateQuoteAddress(ctx: Ctx, quoteId: string, input: z.input<typeof quoteAddressSchema>) {
  const data = quoteAddressSchema.parse(input);
  await getDraftQuote(ctx, quoteId);
  await tenantDb(ctx.companyId).quote.update({ where: { id: quoteId }, data });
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
  validUntil: optionalDateField("date"),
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
      throw new UserFacingError(`Add a quantity for ${partLabel(missing.part)} before sending.`);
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
export async function getDraftLine(ctx: Ctx, lineId: string) {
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

async function nextSortOrder(db: ReturnType<typeof tenantDb>, quoteId: string) {
  const last = await db.quoteLine.findFirst({
    where: { quoteId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  return (last?.sortOrder ?? 0) + 1;
}

/**
 * Adds a part to a draft quote. Unless `copyStructure` is false, the part's standard routing is
 * copied in (in-house steps at today's work-center rates; outside services at their usual cost)
 * and its bill of materials becomes the line's materials list (purchased parts, all levels, editable on the
 * quote); the material cost per piece is that list's total.
 */
/** Can this part go on a quote for this customer? Throws the reason if not. */
export async function assertQuotablePart(ctx: Ctx, partId: string, customerId: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await tenantDb(ctx.companyId).part.findFirst({ where: { id: partId } });
  if (!part) throw new UserFacingError("Part not found.");
  if (part.type !== "MANUFACTURED") throw new UserFacingError("Only manufactured parts can be quoted.");
  if (!partFitsCustomer(part, customerId)) throw new UserFacingError("That part belongs to a different customer.");
  if (!part.active) throw new UserFacingError("That part is archived.");
  await assertUsableRevision(ctx, part);
  return part;
}

export async function addLine(ctx: Ctx, quoteId: string, partId: string, opts: { copyStructure?: boolean } = {}) {
  const quote = await getDraftQuote(ctx, quoteId);
  const db = tenantDb(ctx.companyId);
  await assertQuotablePart(ctx, partId, quote.customerId);
  const copy = opts.copyStructure !== false;
  const routing = copy
    ? await db.partOperation.findMany({ where: { partId }, include: { workCenter: true }, orderBy: { sequence: "asc" } })
    : [];
  // Bought-in material at every level becomes the line's own materials list; its total is the material cost.
  const materials = copy ? await materialRowsFromPart(ctx, partId) : [];
  const material = materialTotal(materials);
  const sortOrder = await nextSortOrder(db, quoteId);
  const defaults = await quoteLineDefaults(ctx.companyId); // pricing method and markups from Company settings
  return db.$transaction(async (tx) => {
    const line = await tx.quoteLine.create({
      data: { companyId: ctx.companyId, quoteId, partId, sortOrder, ...defaults, materialCostPerPiece: material, materialsListed: true },
    });
    await writeMaterialRows(tx, ctx.companyId, line.id, materials);
    for (const [i, o] of routing.entries()) {
      const sequence = (i + 1) * 10;
      if (o.kind === "WORK_CENTER" && o.workCenter) {
        await tx.quoteOperation.create({
          data: {
            companyId: ctx.companyId,
            quoteLineId: line.id,
            workCenterId: o.workCenter.id,
            sequence,
            description: o.description,
            setupHours: o.setupHours,
            runMinutesPerPiece: o.runMinutesPerPiece,
            hourlyRate: await hourlyRateFor(tx, ctx.companyId, o.workCenter, quote.billingRateId), // today's price at the quote's rate
            ...costRatesOf(o.workCenter),
          },
        });
      } else if (o.kind === "OUTSIDE") {
        await tx.quoteOutsideService.create({
          data: {
            companyId: ctx.companyId,
            quoteLineId: line.id,
            sequence,
            description: o.description ?? "Outside service",
            vendor: o.vendor,
            costPerPiece: o.costPerPiece,
            lotCharge: o.lotCharge,
          },
        });
      }
    }
    return line;
  });
}

export const freeformSchema = z.object({
  freeformNumber: optionalText(60),
  freeformDescription: z
    .string({ error: "Describe what is being made." })
    .trim()
    .min(1, { error: "Describe what is being made." })
    .max(500, { error: "Description is too long." }),
});

/** A quick line with no part record: just a part number (optional) and a description. */
export async function addFreeformLine(ctx: Ctx, quoteId: string, input: z.input<typeof freeformSchema>) {
  const data = freeformSchema.parse(input);
  await getDraftQuote(ctx, quoteId);
  const db = tenantDb(ctx.companyId);
  return db.quoteLine.create({
    data: {
      companyId: ctx.companyId,
      quoteId,
      partId: null,
      freeformNumber: data.freeformNumber,
      freeformDescription: data.freeformDescription,
      sortOrder: await nextSortOrder(db, quoteId),
      ...(await quoteLineDefaults(ctx.companyId)),
      materialsListed: true,
    },
  });
}

/**
 * QUICK QUOTE: a freeform line and, when a quantity is given, its first quantity with the typed price, in one step.
 * Everything is checked before anything is saved.
 */
export const quickQuoteSchema = freeformSchema.extend({
  quantity: z.string().trim().optional().transform((v) => v || undefined),
  unitPriceOverride: z.string().trim().optional().transform((v) => v || undefined),
});

export async function addQuickQuoteLine(ctx: Ctx, quoteId: string, input: z.input<typeof quickQuoteSchema>) {
  const data = quickQuoteSchema.parse(input);
  if (data.unitPriceOverride && !data.quantity) {
    throw new z.ZodError([{ code: "custom", path: ["quantity"], message: "Enter the quantity this price is for.", input: undefined }]);
  }
  const qty = data.quantity ? quantitySchema.parse({ quantity: data.quantity, unitPriceOverride: data.unitPriceOverride }) : null;
  await getDraftQuote(ctx, quoteId);
  const db = tenantDb(ctx.companyId);
  const sortOrder = await nextSortOrder(db, quoteId);
  const defaults = await quoteLineDefaults(ctx.companyId);
  return db.$transaction(async (tx) => {
    const line = await tx.quoteLine.create({
      data: {
        companyId: ctx.companyId,
        quoteId,
        partId: null,
        freeformNumber: data.freeformNumber,
        freeformDescription: data.freeformDescription,
        sortOrder,
        ...defaults,
        materialsListed: true,
      },
    });
    if (qty) {
      await tx.quoteQuantity.create({
        data: { companyId: ctx.companyId, quoteLineId: line.id, quantity: qty.quantity, unitPriceOverride: qty.unitPriceOverride ?? null },
      });
    }
    return line;
  });
}

export async function updateFreeformLine(ctx: Ctx, lineId: string, input: z.input<typeof freeformSchema>) {
  const data = freeformSchema.parse(input);
  const line = await getDraftLine(ctx, lineId);
  if (line.partId) throw new UserFacingError("This line is a part record; change the part instead.");
  await tenantDb(ctx.companyId).quoteLine.update({ where: { id: lineId }, data });
}

/** Next step number on a line: in-house steps and outside services share one numbering. */
async function nextStepSequence(db: ReturnType<typeof tenantDb>, lineId: string) {
  const [op, out] = await Promise.all([
    db.quoteOperation.findFirst({ where: { quoteLineId: lineId }, orderBy: { sequence: "desc" }, select: { sequence: true } }),
    db.quoteOutsideService.findFirst({ where: { quoteLineId: lineId }, orderBy: { sequence: "desc" }, select: { sequence: true } }),
  ]);
  return Math.max(op?.sequence ?? 0, out?.sequence ?? 0) + 10;
}

export const lineCostsSchema = z
  .object({
    materialCostPerPiece: decimalField("material cost per piece", { places: 4, max: 99_999_999, allowBlankAsZero: true }),
    /** Shortcut: the same markup % on every worksheet row. */
    markupPercent: decimalField("markup %", { places: 2, max: 1000, allowBlankAsZero: true }).optional(),
  })
  .transform(({ markupPercent, ...rest }) =>
    markupPercent === undefined ? rest : { ...rest, ...Object.fromEntries(MARKUP_KEYS.map((k) => [k, markupPercent])) },
  );

export async function updateLineCosts(ctx: Ctx, lineId: string, input: z.input<typeof lineCostsSchema>) {
  const data = lineCostsSchema.parse(input);
  await getDraftLine(ctx, lineId);
  await tenantDb(ctx.companyId).quoteLine.update({ where: { id: lineId }, data: await keepListedMaterialCost(ctx, lineId, data) });
}

/** Cost rates copied onto a quote step from its work center (for the pricing worksheet). */
function costRatesOf(wc: { laborCostRate: Prisma.Decimal | null; machineRate: Prisma.Decimal | null }) {
  return { laborCostRate: wc.laborCostRate, machineCostRate: wc.machineRate };
}

// ---------- pricing worksheet ----------

export const worksheetSchema = z
  .object({
    pricingMethod: z.enum(["BILLING_RATE", "COST_PLUS"], { error: "Choose a pricing method." }),
    markupInHouse: markupField("in-house work"),
    markupLabor: markupField("labor"),
    markupBurden: markupField("burden"),
    markupMachine: markupField("machine and overhead"),
    markupMaterial: markupField("material"),
    markupOutside: markupField("outside services"),
  });

export type WorksheetInput = z.input<typeof worksheetSchema>;

/** The worksheet's settings as typed: a markup %, or a margin % (share of the price) turned into the markup that gives it. */
export function worksheetInputFromForm(get: (name: string) => string | undefined): WorksheetInput {
  const out: Record<string, string> = { pricingMethod: get("pricingMethod") ?? "" };
  for (const k of MARKUP_KEYS) {
    const margin = get(`${k}Margin`)?.trim();
    if (margin) {
      const m = margin.replace(/[%\s]/g, "");
      if (!/^\d+(\.\d+)?$/.test(m) || Number(m) >= 100) throw new UserFacingError("Enter a margin from 0 to just under 100%.");
      out[k] = markupFromMargin(m);
    } else out[k] = get(k) ?? "";
  }
  return out as WorksheetInput;
}

async function worksheetLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).quoteLine.findFirst({
    where: { id: lineId },
    include: { operations: true, outside: true, quantities: { orderBy: { quantity: "asc" } }, quote: { select: { status: true } } },
  });
  if (!line) throw new UserFacingError("Quote line not found.");
  return line;
}

/**
 * The pricing worksheet for a line, worked out with these settings (nothing is saved): one sheet per quantity break,
 * plus `extraQuantity` for a what-if quantity not on the quote.
 */
export async function previewLineWorksheet(ctx: Ctx, lineId: string, input: WorksheetInput, extraQuantity?: number) {
  const settings = worksheetSchema.parse(input);
  const line = await worksheetLine(ctx, lineId);
  const inputs = { ...line, ...settings };
  const quantities = line.quantities.map((q) => q.quantity);
  if (extraQuantity && !quantities.includes(extraQuantity)) quantities.push(extraQuantity);
  quantities.sort((a, b) => a - b);
  return {
    editable: line.quote.status === "DRAFT",
    burdenPercent: line.burdenPercent.toString(),
    sheets: quantities.map((q) => ({
      ...worksheet(inputs, q),
      onQuote: line.quantities.some((b) => b.quantity === q),
      typedPrice: line.quantities.find((b) => b.quantity === q)?.unitPriceOverride?.toFixed(2) ?? null,
    })),
  };
}

/** Saves the worksheet's settings onto the line; with clearTypedPrices, the quantity breaks' typed prices are removed. */
export async function saveLineWorksheet(ctx: Ctx, lineId: string, input: WorksheetInput, opts: { clearTypedPrices?: boolean } = {}) {
  const data = worksheetSchema.parse(input);
  await getDraftLine(ctx, lineId);
  const db = tenantDb(ctx.companyId);
  await db.$transaction(async (tx) => {
    await tx.quoteLine.update({ where: { companyId: ctx.companyId, id: lineId }, data });
    if (opts.clearTypedPrices) {
      await tx.quoteQuantity.updateMany({ where: { companyId: ctx.companyId, quoteLineId: lineId }, data: { unitPriceOverride: null } });
    }
  });
}

/** Copies today's labor cost and machine rates from the work centers onto the line's steps, and today's burden %. */
export async function refreshLineCostRates(ctx: Ctx, lineId: string) {
  await getDraftLine(ctx, lineId);
  const db = tenantDb(ctx.companyId);
  const ops = await db.quoteOperation.findMany({ where: { quoteLineId: lineId }, include: { workCenter: true } });
  const burdenPercent = await laborBurdenPercent(ctx.companyId);
  await db.$transaction(async (tx) => {
    for (const op of ops) {
      await tx.quoteOperation.update({ where: { companyId: ctx.companyId, id: op.id }, data: costRatesOf(op.workCenter) });
    }
    await tx.quoteLine.update({ where: { companyId: ctx.companyId, id: lineId }, data: { burdenPercent } });
  });
}

/** One save from the quote's line grid: the line's billing rate (re-prices its steps when changed) and its costs. */
export async function updateLineRow(
  ctx: Ctx,
  lineId: string,
  input: z.input<typeof lineCostsSchema> & { billingRateId?: string },
) {
  const line = await getDraftLine(ctx, lineId);
  const costs = lineCostsSchema.parse(input);
  if (input.billingRateId !== undefined && (input.billingRateId || null) !== line.billingRateId) {
    await setLineBillingRate(ctx, lineId, input.billingRateId || null);
  }
  await tenantDb(ctx.companyId).quoteLine.update({ where: { id: lineId }, data: await keepListedMaterialCost(ctx, lineId, costs) });
}

/** A line with a materials list takes its material cost from the list, so a typed cost is ignored. */
async function keepListedMaterialCost<T extends { materialCostPerPiece: string }>(ctx: Ctx, lineId: string, data: T) {
  const rows = await tenantDb(ctx.companyId).quoteMaterial.count({ where: { quoteLineId: lineId } });
  if (rows === 0) return data;
  const { materialCostPerPiece, ...rest } = data;
  void materialCostPerPiece;
  return rest;
}

export async function removeLine(ctx: Ctx, lineId: string) {
  await getDraftLine(ctx, lineId);
  await tenantDb(ctx.companyId).quoteLine.delete({ where: { id: lineId } });
}

// ---------- billing rates ----------

/**
 * Re-prices the in-house steps of these lines at today's work center prices for each line's rate (its own,
 * else the quote's). Used when a rate is chosen; steps keep their hours.
 */
async function repriceLines(tx: Tx, companyId: string, quoteRateId: string | null, lineIds: string[]) {
  const lines = await tx.quoteLine.findMany({
    where: { companyId, id: { in: lineIds } },
    select: { id: true, billingRateId: true, operations: { select: { id: true, workCenter: { select: { id: true, hourlyRate: true } } } } },
  });
  for (const line of lines) {
    for (const op of line.operations) {
      const hourlyRate = await hourlyRateFor(tx, companyId, op.workCenter, line.billingRateId ?? quoteRateId);
      await tx.quoteOperation.update({ where: { id: op.id }, data: { hourlyRate } });
    }
  }
}

type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

/** Picks the quote's billing rate (null = Standard); lines without their own rate are re-priced. */
export async function setQuoteBillingRate(ctx: Ctx, quoteId: string, billingRateId: string | null) {
  const quote = await getDraftQuote(ctx, quoteId);
  const db = tenantDb(ctx.companyId);
  const rateId = await checkPickedRate(db, billingRateId, quote.billingRateId);
  await db.$transaction(async (tx) => {
    await tx.quote.update({ where: { id: quoteId, companyId: ctx.companyId }, data: { billingRateId: rateId } });
    const lines = await tx.quoteLine.findMany({ where: { companyId: ctx.companyId, quoteId, billingRateId: null }, select: { id: true } });
    await repriceLines(tx, ctx.companyId, rateId, lines.map((l) => l.id));
  });
}

/** Gives one line its own billing rate (null = back to the quote's) and re-prices its steps. */
export async function setLineBillingRate(ctx: Ctx, lineId: string, billingRateId: string | null) {
  const line = await getDraftLine(ctx, lineId);
  const db = tenantDb(ctx.companyId);
  const rateId = await checkPickedRate(db, billingRateId, line.billingRateId);
  await db.$transaction(async (tx) => {
    await tx.quoteLine.update({ where: { id: lineId, companyId: ctx.companyId }, data: { billingRateId: rateId } });
    await repriceLines(tx, ctx.companyId, line.quote.billingRateId, [lineId]);
  });
}

// ---------- miscellaneous charges ----------

export async function addQuoteLineCharge(ctx: Ctx, lineId: string, input: z.input<typeof lineChargeSchema>) {
  await getDraftLine(ctx, lineId);
  const c = await resolveCharge(ctx, input);
  return tenantDb(ctx.companyId).quoteLineCharge.create({ data: { companyId: ctx.companyId, quoteLineId: lineId, ...c } });
}

async function getDraftCharge(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const c = await tenantDb(ctx.companyId).quoteLineCharge.findFirst({ where: { id } });
  if (!c) throw new UserFacingError("Charge not found.");
  await getDraftLine(ctx, c.quoteLineId);
  return c;
}

export async function updateQuoteLineCharge(ctx: Ctx, id: string, input: z.input<typeof lineChargeUpdateSchema>) {
  const data = lineChargeUpdateSchema.parse(input);
  await getDraftCharge(ctx, id);
  await tenantDb(ctx.companyId).quoteLineCharge.update({ where: { id }, data });
}

export async function removeQuoteLineCharge(ctx: Ctx, id: string) {
  await getDraftCharge(ctx, id);
  await tenantDb(ctx.companyId).quoteLineCharge.delete({ where: { id } });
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
  const line = await getDraftLine(ctx, lineId);
  const db = tenantDb(ctx.companyId);
  const wc = await db.workCenter.findFirst({ where: { id: data.workCenterId } });
  if (!wc) throw new UserFacingError("Work center not found.");
  if (!wc.active) throw new UserFacingError("That work center is inactive.");
  return db.quoteOperation.create({
    data: {
      ...data,
      companyId: ctx.companyId,
      quoteLineId: lineId,
      sequence: await nextStepSequence(db, lineId),
      hourlyRate: await hourlyRateFor(db, ctx.companyId, wc, line.billingRateId ?? line.quote.billingRateId), // snapshot
      ...costRatesOf(wc),
    },
  });
}

export const operationUpdateSchema = operationSchema.omit({ workCenterId: true });

/** Changes a step's description and hours in place (its work center and rate stay). */
export async function updateOperation(ctx: Ctx, operationId: string, input: z.input<typeof operationUpdateSchema>) {
  const data = operationUpdateSchema.parse(input);
  requireRole(ctx, ...CAN_USE);
  const op = await tenantDb(ctx.companyId).quoteOperation.findFirst({ where: { id: operationId } });
  if (!op) throw new UserFacingError("Step not found.");
  await getDraftLine(ctx, op.quoteLineId);
  await tenantDb(ctx.companyId).quoteOperation.update({ where: { id: operationId }, data });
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
  const db = tenantDb(ctx.companyId);
  return db.quoteOutsideService.create({
    data: { ...data, companyId: ctx.companyId, quoteLineId: lineId, sequence: await nextStepSequence(db, lineId) },
  });
}

export async function updateOutsideService(ctx: Ctx, id: string, input: z.input<typeof outsideSchema>) {
  const data = outsideSchema.parse(input);
  requireRole(ctx, ...CAN_USE);
  const o = await tenantDb(ctx.companyId).quoteOutsideService.findFirst({ where: { id } });
  if (!o) throw new UserFacingError("Outside service not found.");
  await getDraftLine(ctx, o.quoteLineId);
  await tenantDb(ctx.companyId).quoteOutsideService.update({ where: { id }, data });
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
