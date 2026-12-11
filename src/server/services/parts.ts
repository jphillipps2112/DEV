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

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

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
    material: optionalText(200),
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
    includeArchived?: boolean;
  } = {},
) {
  requireRole(ctx, ...CAN_USE);
  const q = opts.search?.trim();
  return tenantDb(ctx.companyId).part.findMany({
    where: {
      ...(opts.includeArchived ? {} : { active: true }),
      ...(opts.type ? { type: opts.type } : {}),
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
    include: { customer: { select: { id: true, name: true } }, _count: { select: { operations: true, bomLines: true } } },
    orderBy: [{ partNumber: "asc" }, { revision: "asc" }],
    take: 500,
  });
}

export async function getPart(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await tenantDb(ctx.companyId).part.findFirst({
    where: { id },
    include: { customer: { select: { id: true, name: true } } },
  });
  if (!part) throw new UserFacingError("Part not found.");
  const otherRevisions = await tenantDb(ctx.companyId).part.findMany({
    where: { customerId: part.customerId, partNumber: part.partNumber, id: { not: part.id } },
    select: { id: true, revision: true, active: true },
    orderBy: { revision: "asc" },
  });
  return { ...part, otherRevisions };
}

export async function createPart(ctx: Ctx, input: PartInput) {
  requireRole(ctx, ...CAN_USE);
  const data = partSchema.parse(input);
  const customer = await assertCustomer(ctx, data.customerId);
  if (customer && !customer.active) throw new UserFacingError("That customer is archived. Restore it first.");
  await assertUnique(ctx, data);
  try {
    return await tenantDb(ctx.companyId).part.create({ data: { ...data, companyId: ctx.companyId } });
  } catch (e) {
    if (isDuplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function updatePart(ctx: Ctx, id: string, input: PartInput) {
  requireRole(ctx, ...CAN_USE);
  const data = partSchema.parse(input);
  const before = await getPart(ctx, id);
  if (before.type === "MANUFACTURED" && data.type === "PURCHASED") {
    const db = tenantDb(ctx.companyId);
    const [ops, lines] = await Promise.all([db.partOperation.count({ where: { partId: id } }), db.bomLine.count({ where: { parentPartId: id } })]);
    if (ops || lines) throw new UserFacingError("Remove its routing steps and components before making it a purchased part.");
  }
  await assertCustomer(ctx, data.customerId);
  await assertUnique(ctx, data, id);
  try {
    return await tenantDb(ctx.companyId).part.update({ where: { id }, data });
  } catch (e) {
    if (isDuplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

/**
 * Starts a new revision: copies the part's details under a new revision letter.
 * The old revision stays as it was (archive it if it should no longer be quoted).
 */
export async function createRevision(ctx: Ctx, id: string, revision: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await getPart(ctx, id);
  const s = (v: { toString(): string } | null) => (v === null ? undefined : v.toString());
  const created = await createPart(ctx, {
    type: part.type,
    customerId: part.customerId ?? undefined,
    partNumber: part.partNumber,
    revision,
    description: part.description,
    material: part.material ?? undefined,
    notes: part.notes ?? undefined,
    stockUnit: part.stockUnit,
    buyUnit: part.buyUnit ?? undefined,
    buyToStockFactor: s(part.buyToStockFactor),
    minOrderQty: s(part.minOrderQty),
    makeLotQty: s(part.makeLotQty),
    reorderPoint: s(part.reorderPoint),
    unitCost: s(part.unitCost),
    issueMethod: part.issueMethod,
  });
  await copyStructure(ctx, part.id, created.id);
  await copyPartImage(ctx, part.id, created.id);
  return created;
}

export async function setPartActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, ...CAN_USE);
  await getPart(ctx, id);
  await tenantDb(ctx.companyId).part.update({ where: { id }, data: { active } });
}
