import { z } from "zod";
import { copyPartImage } from "./images";
import { PartType, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, optionalText } from "./validation";
import { UNIT_CODES } from "@/lib/units";
import { copyStructure } from "./bom";
import { readOnlyProblem, revisionProblem } from "./revision-rules";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

const CAN_USE = ["ADMIN", "OFFICE"] as const;

const unitField = (what: string) =>
  z.string({ error: `Choose the ${what}.` }).refine((u) => UNIT_CODES.includes(u), { error: `Choose the ${what}.` });

const optionalQty = (what: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(decimalField(what, { places: 4, max: 99_999_999 }).optional())
    .transform((v) => v ?? null);

export const partSchema = z
  .object({
    type: z.enum(PartType, { error: "Choose purchased or manufactured." }).default("MANUFACTURED"),
    customerId: optionalText(100),
    partNumber: z
      .string()
      .trim()
      .min(1, { error: "Part number is required." })
      .max(60, { error: "Part number is too long." }),
    revision: z
      .string()
      .trim()
      .max(20, { error: "Revision is too long." })
      .optional()
      .transform((v) => v ?? ""),
    description: z
      .string()
      .trim()
      .min(1, { error: "Description is required." })
      .max(500, { error: "Description is too long." }),
    /** A class from the company's list (Setup → Product classes); replaces the old free-text Material. */
    productClassId: optionalText(100),
    notes: optionalText(2000),
    stockUnit: unitField("stock unit").default("ea"),
    buyUnit: optionalText(20),
    buyToStockFactor: optionalQty("conversion"),
    minOrderQty: optionalQty("minimum order quantity"),
    makeLotQty: optionalQty("standard make quantity"),
    reorderPoint: optionalQty("reorder point"),
    unitCost: optionalQty("cost"),
    issueMethod: z.enum(["MANUAL", "BACKFLUSH"]).default("MANUAL"),
  })
  .superRefine((p, ctx) => {
    if (p.type === "PURCHASED") {
      if (p.customerId) ctx.addIssue({ code: "custom", path: ["customerId"], message: "Purchased parts don't belong to a customer." });
      if (p.buyUnit && !UNIT_CODES.includes(p.buyUnit)) ctx.addIssue({ code: "custom", path: ["buyUnit"], message: "Choose the buy unit." });
      if (p.buyToStockFactor !== null && Number(p.buyToStockFactor) <= 0) {
        ctx.addIssue({ code: "custom", path: ["buyToStockFactor"], message: "Must be more than 0." });
      }
    }
    if (p.makeLotQty !== null && Number(p.makeLotQty) <= 0) {
      ctx.addIssue({ code: "custom", path: ["makeLotQty"], message: "Must be more than 0." });
    }
  })
  .transform((p) => {
    const purchased = p.type === "PURCHASED";
    const buyUnit = purchased && p.buyUnit && p.buyUnit !== p.stockUnit ? p.buyUnit : null;
    return {
      ...p,
      customerId: purchased ? null : p.customerId,
      // Fields that only make sense for one type are cleared for the other.
      buyUnit,
      buyToStockFactor: buyUnit ? (p.buyToStockFactor ?? "1") : "1",
      minOrderQty: purchased ? p.minOrderQty : null,
      unitCost: purchased ? p.unitCost : null,
      makeLotQty: purchased ? null : p.makeLotQty,
    };
  });

export const ISSUE_METHOD_LABELS = { MANUAL: "Issue by hand", BACKFLUSH: "Backflush (use up when its step is done)" } as const;

export const PART_TYPE_LABELS: Record<PartType, string> = { MANUFACTURED: "Manufactured", PURCHASED: "Purchased" };

export type PartInput = z.input<typeof partSchema>;

/** "123-45" + "B" -> "123-45 Rev B"; blank revision shows just the number. */
export function partLabel(p: { partNumber: string; revision: string }) {
  if (!p.partNumber) return "No part no.";
  return p.revision ? `${p.partNumber} Rev ${p.revision}` : p.partNumber;
}

const DUPLICATE = "That part number and revision already exists.";

/** The class must be the company's; a switched-off class may stay on a part that already has it. */
async function assertProductClass(ctx: Ctx, productClassId: string | null, currentId?: string | null) {
  if (!productClassId) return;
  const c = await tenantDb(ctx.companyId).productClass.findFirst({ where: { id: productClassId } });
  if (!c) throw new UserFacingError("Product class not found.");
  if (!c.active && c.id !== currentId) throw new UserFacingError(`${c.name} is no longer in use. Choose another product class.`);
}

async function assertCustomer(ctx: Ctx, customerId: string | null) {
  if (!customerId) return null;
  const c = await tenantDb(ctx.companyId).customer.findFirst({ where: { id: customerId } });
  if (!c) throw new UserFacingError("Customer not found.");
  return c;
}

/**
 * Whether a part can go on a quote or job for this customer: it must be manufactured and either
 * be the customer's own part or a shop part with no customer.
 */
export function partFitsCustomer(part: { type: PartType; customerId: string | null }, customerId: string) {
  return part.type === "MANUFACTURED" && (part.customerId === null || part.customerId === customerId);
}

/** Part numbers are compared ignoring upper/lower case, so "ab-1" and "AB-1" are the same part. */
async function assertUnique(ctx: Ctx, data: z.output<typeof partSchema>, exceptId?: string) {
  // Shop parts (no customer) share one list; each customer has its own list.
  const clash = await tenantDb(ctx.companyId).part.findFirst({
    where: {
      customerId: data.customerId,
      partNumber: { equals: data.partNumber, mode: "insensitive" },
      revision: { equals: data.revision, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
  if (clash) throw new UserFacingError(DUPLICATE);
}

function isDuplicate(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function listParts(
  ctx: Ctx,
  opts: {
    search?: string;
    customerId?: string;
    /** With customerId: also include shop parts that have no customer. */
    includeShopParts?: boolean;
    type?: PartType;
    productClassId?: string;
    includeArchived?: boolean;
    /** Only active revisions: the ones that can go on new quotes, orders, jobs, BOMs and POs. */
    usableOnly?: boolean;
  } = {},
) {
  requireRole(ctx, ...CAN_USE);
  const q = opts.search?.trim();
  return tenantDb(ctx.companyId).part.findMany({
    where: {
      ...(opts.includeArchived ? {} : { active: true }),
      ...(opts.usableOnly ? { revisionStatus: "ACTIVE" as const } : {}),
      ...(opts.type ? { type: opts.type } : {}),
      ...(opts.productClassId ? { productClassId: opts.productClassId } : {}),
      ...(opts.customerId
        ? opts.includeShopParts
          ? { OR: [{ customerId: opts.customerId }, { customerId: null }] }
          : { customerId: opts.customerId }
        : {}),
      ...(q
        ? {
            OR: [
              { partNumber: { contains: q, mode: "insensitive" as const } },
              { description: { contains: q, mode: "insensitive" as const } },
              { customer: { name: { contains: q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    },
    include: {
      customer: { select: { id: true, name: true } },
      productClass: { select: { id: true, name: true } },
      _count: { select: { operations: true, bomLines: true } },
    },
    orderBy: [{ partNumber: "asc" }, { revision: "asc" }],
    take: 500,
  });
}

export async function getPart(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await tenantDb(ctx.companyId).part.findFirst({
    where: { id },
    include: { customer: { select: { id: true, name: true } }, productClass: { select: { id: true, name: true } } },
  });
  if (!part) throw new UserFacingError("Part not found.");
  const revisions = await tenantDb(ctx.companyId).part.findMany({
    where: family(part),
    select: {
      id: true,
      revision: true,
      active: true,
      revisionStatus: true,
      revisionNote: true,
      createdAt: true,
      activatedAt: true,
      activatedByName: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const otherRevisions = revisions.filter((r) => r.id !== part.id);
  const activeRevision = revisions.find((r) => r.revisionStatus === "ACTIVE") ?? null;
  return { ...part, revisions, otherRevisions, activeRevision };
}

// ---------- revisions ----------

/** All revisions of one part number: same customer (or shop part), number compared ignoring case. */
function family(p: { customerId: string | null; partNumber: string }) {
  return { customerId: p.customerId, partNumber: { equals: p.partNumber, mode: "insensitive" as const } };
}

/**
 * Holds a lock on one part number until the transaction ends, so two people can't make two
 * revisions active (or add the first revision twice) at the same moment.
 */
async function lockPartNumber(tx: Tx, companyId: string, p: { customerId: string | null; partNumber: string }) {
  const key = `part-number|${companyId}|${p.customerId ?? ""}|${p.partNumber.toLowerCase()}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** Throws a clear message unless this part is the active revision (for new quotes, orders, jobs, BOMs, POs). */
export async function assertUsableRevision(
  ctx: Ctx,
  part: { customerId: string | null; partNumber: string; revision: string; revisionStatus: "DRAFT" | "ACTIVE" | "INACTIVE" },
) {
  if (part.revisionStatus === "ACTIVE") return;
  const active = await tenantDb(ctx.companyId).part.findFirst({ where: { ...family(part), revisionStatus: "ACTIVE" } });
  throw new UserFacingError(revisionProblem(part, active)!);
}

/** Throws when the part is an inactive (read-only) revision. */
export function assertEditableRevision(part: { partNumber: string; revision: string; revisionStatus: "DRAFT" | "ACTIVE" | "INACTIVE" }) {
  const problem = readOnlyProblem(part);
  if (problem) throw new UserFacingError(problem);
}

/**
 * For parts on existing quotes, orders, jobs and BOMs: when one isn't the active revision any more,
 * which revision is (part id → the active revision). Parts that are active, or whose number has no
 * active revision, are left out.
 */
export async function newerRevisions(ctx: Pick<Ctx, "companyId">, partIds: (string | null | undefined)[]) {
  const db = tenantDb(ctx.companyId);
  const ids = [...new Set(partIds.filter((x): x is string => !!x))];
  const result = new Map<string, { id: string; partNumber: string; revision: string; label: string }>();
  if (ids.length === 0) return result;
  const parts = await db.part.findMany({
    where: { id: { in: ids }, revisionStatus: { not: "ACTIVE" } },
    select: { id: true, customerId: true, partNumber: true },
  });
  for (const p of parts) {
    const active = await db.part.findFirst({
      where: { ...family(p), revisionStatus: "ACTIVE" },
      select: { id: true, partNumber: true, revision: true },
    });
    if (active) result.set(p.id, { ...active, label: partLabel(active) });
  }
  return result;
}

export type ActivationResult = {
  previous: { id: string; label: string } | null;
  /** Things to look at now that the old revision is inactive (never blocks the change). */
  warnings: string[];
};

/**
 * Makes a draft (or an old inactive) revision the active one; the revision that was active becomes
 * inactive. Existing quotes, orders and jobs keep the revision they were made with.
 */
export async function activateRevision(ctx: Ctx, id: string): Promise<ActivationResult> {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id } });
  if (!part) throw new UserFacingError("Part not found.");
  if (!part.active) throw new UserFacingError("This part is archived. Restore it first.");
  const previous = await db.$transaction(async (tx) => {
    await lockPartNumber(tx, ctx.companyId, part);
    const now = await tx.part.findFirst({ where: { id, companyId: ctx.companyId }, select: { revisionStatus: true } });
    if (now?.revisionStatus === "ACTIVE") throw new UserFacingError(`${partLabel(part)} is already the active revision.`);
    const old = await tx.part.findMany({
      where: { companyId: ctx.companyId, ...family(part), revisionStatus: "ACTIVE", id: { not: id } },
      select: { id: true, partNumber: true, revision: true, onHand: true, stockUnit: true },
    });
    await tx.part.updateMany({
      where: { companyId: ctx.companyId, id: { in: old.map((o) => o.id) } },
      data: { revisionStatus: "INACTIVE" },
    });
    await tx.part.update({
      where: { id, companyId: ctx.companyId },
      data: { revisionStatus: "ACTIVE", activatedAt: new Date(), activatedByName: ctx.userName ?? null },
    });
    return old[0] ?? null;
  });
  if (!previous) return { previous: null, warnings: [] };
  return { previous: { id: previous.id, label: partLabel(previous) }, warnings: await activationWarnings(ctx, previous, partLabel(part)) };
}

async function activationWarnings(
  ctx: Ctx,
  old: { id: string; partNumber: string; revision: string; onHand: Prisma.Decimal; stockUnit: string },
  newLabel: string,
) {
  const db = tenantDb(ctx.companyId);
  const oldLabel = partLabel(old);
  const [assemblies, quoteLines, orderLines, jobs] = await Promise.all([
    db.bomLine.findMany({
      where: { componentPartId: old.id, parent: { revisionStatus: { not: "INACTIVE" } } },
      select: { parent: { select: { partNumber: true, revision: true } } },
    }),
    db.quoteLine.count({ where: { partId: old.id, quote: { status: { in: ["DRAFT", "SENT"] } } } }),
    db.salesOrderLine.count({ where: { partId: old.id, salesOrder: { status: "OPEN" } } }),
    db.job.count({ where: { partId: old.id, status: { in: ["OPEN", "IN_PROGRESS"] } } }),
  ]);
  const warnings: string[] = [];
  if (old.onHand.gt(0)) warnings.push(`${old.onHand.toString()} ${old.stockUnit} of ${oldLabel} still in stock.`);
  if (assemblies.length) {
    const names = assemblies.map((a) => partLabel(a.parent)).join(", ");
    warnings.push(`${oldLabel} is used in ${assemblies.length === 1 ? "an assembly" : `${assemblies.length} assemblies`} (${names}): switch to ${newLabel} on each assembly's page.`);
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (quoteLines) warnings.push(`${plural(quoteLines, "open quote line uses", "open quote lines use")} ${oldLabel}.`);
  if (orderLines) warnings.push(`${plural(orderLines, "open sales order line uses", "open sales order lines use")} ${oldLabel}.`);
  if (jobs) warnings.push(`${plural(jobs, "open job is", "open jobs are")} for ${oldLabel}; they keep it.`);
  return warnings;
}

/**
 * Adds a part. A new part number starts as the active revision; another revision of a number that
 * already exists starts as a draft, to be made active when it's ready.
 */
export async function createPart(
  ctx: Ctx,
  input: PartInput,
  opts: { revisionNote?: string | null; /** old free-text material, carried onto a new revision */ material?: string | null;
    /** a new revision may keep its source's product class even if that class is switched off */ keepClassId?: string | null } = {},
) {
  requireRole(ctx, ...CAN_USE);
  const data = partSchema.parse(input);
  await assertProductClass(ctx, data.productClassId, opts.keepClassId);
  const customer = await assertCustomer(ctx, data.customerId);
  if (customer && !customer.active) throw new UserFacingError("That customer is archived. Restore it first.");
  await assertUnique(ctx, data);
  try {
    return await tenantDb(ctx.companyId).$transaction(async (tx) => {
      await lockPartNumber(tx, ctx.companyId, data);
      const existing = await tx.part.count({ where: { companyId: ctx.companyId, ...family(data) } });
      const first = existing === 0;
      return tx.part.create({
        data: {
          ...data,
          material: opts.material ?? null,
          companyId: ctx.companyId,
          revisionStatus: first ? "ACTIVE" : "DRAFT",
          revisionNote: opts.revisionNote?.trim() || null,
          activatedAt: first ? new Date() : null,
          activatedByName: first ? (ctx.userName ?? null) : null,
        },
      });
    });
  } catch (e) {
    if (isDuplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function updatePart(ctx: Ctx, id: string, input: PartInput) {
  requireRole(ctx, ...CAN_USE);
  const data = partSchema.parse(input);
  const before = await getPart(ctx, id);
  assertEditableRevision(before);
  const sameFamily = before.customerId === data.customerId && before.partNumber.toLowerCase() === data.partNumber.toLowerCase();
  if (!sameFamily) {
    const db = tenantDb(ctx.companyId);
    const [siblings, target] = await Promise.all([
      db.part.count({ where: { ...family(before), id: { not: id } } }),
      db.part.count({ where: { ...family(data), id: { not: id } } }),
    ]);
    if (siblings || target) {
      throw new UserFacingError("This part number has other revisions, so its number and customer can't be changed here.");
    }
  }
  await assertCustomer(ctx, data.customerId);
  await assertProductClass(ctx, data.productClassId, before.productClassId);
  await assertUnique(ctx, data, id);
  try {
    return await tenantDb(ctx.companyId).part.update({ where: { id }, data });
  } catch (e) {
    if (isDuplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

/**
 * Starts a new revision as a draft: copies the part's details, routing, BOM and picture under a new
 * revision letter. The active revision stays in use until the draft is made active.
 */
export async function createRevision(ctx: Ctx, id: string, revision: string, note?: string | null) {
  requireRole(ctx, ...CAN_USE);
  const part = await getPart(ctx, id);
  const s = (v: { toString(): string } | null) => (v === null ? undefined : v.toString());
  const created = await createPart(ctx, {
    type: part.type,
    customerId: part.customerId ?? undefined,
    partNumber: part.partNumber,
    revision,
    description: part.description,
    productClassId: part.productClassId ?? undefined,
    notes: part.notes ?? undefined,
    stockUnit: part.stockUnit,
    buyUnit: part.buyUnit ?? undefined,
    buyToStockFactor: s(part.buyToStockFactor),
    minOrderQty: s(part.minOrderQty),
    makeLotQty: s(part.makeLotQty),
    reorderPoint: s(part.reorderPoint),
    unitCost: s(part.unitCost),
    issueMethod: part.issueMethod,
  }, { revisionNote: note, material: part.material, keepClassId: part.productClassId });
  await copyStructure(ctx, part.id, created.id);
  await copyPartImage(ctx, part.id, created.id);
  return created;
}

export async function setPartActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, ...CAN_USE);
  await getPart(ctx, id);
  await tenantDb(ctx.companyId).part.update({ where: { id }, data: { active } });
}

// ---------- part search (quotes' PART SEARCH window; reusable for orders and jobs) ----------

export const PART_SEARCH_LIMIT = 50;

export type PartSearchScope = "ALL" | "CUSTOMER" | "SHOP";

export type PartSearchRow = {
  id: string;
  partNumber: string;
  revision: string;
  label: string;
  description: string;
  type: PartType;
  customerName: string | null;
  productClass: string | null;
  stockUnit: string;
  /** Purchased parts: cost per buy unit and the buy unit (for PO lines). */
  unitCost: string | null;
  buyUnit: string;
  onHand: string;
  steps: number;
  components: number;
};

/**
 * What the search is for:
 * - SELL: a customer's quote, sales order or job: manufactured parts, the customer's own or shop parts (`scope`).
 * - MAKE: a stock job: manufactured parts, and purchased parts that have a routing (sometimes made).
 * - ANY: material, BOM components, purchase orders: every part (optionally one `type`).
 */
export type PartSearchPurpose = "SELL" | "MAKE" | "ANY";

/**
 * Finds parts for one of the purposes above, always active and the active revision. Every word typed must appear in
 * the part number, description, customer name or product class, in any order ("brk 6061" finds "BRK-100, 6061
 * bracket"). Part numbers starting with what was typed come first. At most PART_SEARCH_LIMIT rows; `more` says there
 * were others.
 */
export async function searchParts(
  ctx: Ctx,
  opts: {
    purpose?: PartSearchPurpose; customerId?: string; q?: string; scope?: PartSearchScope; productClassId?: string;
    type?: PartType | "";
  },
): Promise<{ rows: PartSearchRow[]; more: boolean }> {
  requireRole(ctx, ...CAN_USE);
  const purpose = opts.purpose ?? "SELL";
  const words = (opts.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const scope = opts.scope ?? "ALL";
  const contains = (w: string) => ({ contains: w, mode: "insensitive" as const });
  const owner =
    purpose !== "SELL" ? (scope === "SHOP" ? { customerId: null } : {})
    : !opts.customerId ? { customerId: null }
    : scope === "CUSTOMER" ? { customerId: opts.customerId }
    : scope === "SHOP" ? { customerId: null }
    : { OR: [{ customerId: opts.customerId }, { customerId: null }] };
  const kind =
    purpose === "SELL" ? { type: "MANUFACTURED" as const }
    : purpose === "MAKE" ? { OR: [{ type: "MANUFACTURED" as const }, { operations: { some: {} } }] }
    : opts.type ? { type: opts.type }
    : {};
  const found = await tenantDb(ctx.companyId).part.findMany({
    where: {
      active: true,
      revisionStatus: "ACTIVE",
      ...(opts.productClassId ? { productClassId: opts.productClassId } : {}),
      AND: [
        owner,
        kind,
        ...words.map((w) => ({
          OR: [
            { partNumber: contains(w) },
            { description: contains(w) },
            { customer: { name: contains(w) } },
            { productClass: { name: contains(w) } },
          ],
        })),
      ],
    },
    include: {
      customer: { select: { name: true } },
      productClass: { select: { name: true } },
      _count: { select: { operations: true, bomLines: true } },
    },
    orderBy: [{ partNumber: "asc" }, { revision: "asc" }],
    take: 500,
  });
  const first = words[0]?.toLowerCase();
  const ranked = first
    ? [...found].sort((a, b) => Number(!a.partNumber.toLowerCase().startsWith(first)) - Number(!b.partNumber.toLowerCase().startsWith(first)))
    : found;
  return {
    more: ranked.length > PART_SEARCH_LIMIT,
    rows: ranked.slice(0, PART_SEARCH_LIMIT).map((p) => ({
      id: p.id,
      partNumber: p.partNumber,
      revision: p.revision,
      label: partLabel(p),
      description: p.description,
      type: p.type,
      customerName: p.customer?.name ?? null,
      productClass: p.productClass?.name ?? null,
      stockUnit: p.stockUnit,
      unitCost: p.unitCost === null ? null : p.unitCost.toString(),
      buyUnit: p.buyUnit ?? p.stockUnit,
      onHand: p.onHand.toString(),
      steps: p._count.operations,
      components: p._count.bomLines,
    })),
  };
}
