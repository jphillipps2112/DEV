import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, optionalText } from "./validation";
import { explodePart } from "./bom";
import { costPerStockUnit, type BomPart } from "./bom-math";
import { assertUsableRevision, partLabel } from "./parts";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
type Db = ReturnType<typeof tenantDb>;
type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

const CAN_USE = ["ADMIN", "OFFICE"] as const;

/**
 * A quote line's own materials list: bought-in material copied from the part's bill of materials at
 * every level (quantities multiplied down through sub-assemblies) or typed in, and changed on the quote
 * without touching the part. When the list has rows, the line's material cost per piece is its total.
 */
export type MaterialRow = {
  partId: string | null;
  description: string;
  quantityPer: Prisma.Decimal;
  unit: string;
  unitCost: Prisma.Decimal | null;
  level: number;
  forPart: string | null;
  issueMethod: "MANUAL" | "BACKFLUSH";
};

/**
 * What goes into one finished piece, at all levels: every purchased part, and every made part that has
 * nothing under it (no bill of materials of its own, e.g. bar stock entered as a manufactured part, or a
 * part taken from stock). Sub-assemblies with their own BOM are opened up instead of listed.
 */
export async function materialRowsFromPart(ctx: Ctx, partId: string): Promise<MaterialRow[]> {
  const { rows } = await explodePart(ctx, partId);
  // Rows are depth-first: a row's parent is the nearest row above it one level up; its children follow it.
  const parentLabel = (i: number) => {
    for (let j = i - 1; j >= 0; j--) if (rows[j].level === rows[i].level - 1) return partLabel(rows[j].part);
    return null;
  };
  const hasChildren = (i: number) => i + 1 < rows.length && rows[i + 1].level > rows[i].level;
  return rows
    .map((r, i) => ({ r, i }))
    .filter(({ r, i }) => r.part.type === "PURCHASED" || !hasChildren(i))
    .map(({ r, i }) => ({
      partId: r.partId,
      description: `${partLabel(r.part)} — ${r.part.description}`,
      quantityPer: r.quantityPerTop,
      unit: r.part.stockUnit,
      unitCost: unitCostOf(r.part),
      level: r.level,
      forPart: r.level > 1 ? parentLabel(i) : null,
      issueMethod: r.part.issueMethod,
    }));
}

/** Cost per stock unit: a purchased part's cost per buy unit ÷ conversion; a made part's average cost, if any. */
function unitCostOf(p: { type: string; unitCost: Prisma.Decimal | null; buyToStockFactor: Prisma.Decimal; averageCost: Prisma.Decimal }) {
  if (p.type === "PURCHASED") return costPerStockUnit(p as unknown as BomPart)?.toDecimalPlaces(4) ?? null;
  return p.averageCost.gt(0) ? p.averageCost.toDecimalPlaces(4) : null;
}

/** Total material cost for one piece (rows without a cost count as nothing), to 4 places. */
export function materialTotal(rows: { quantityPer: Prisma.Decimal | string; unitCost: Prisma.Decimal | string | null }[]) {
  let total = new Prisma.Decimal(0);
  for (const r of rows) if (r.unitCost !== null) total = total.add(new Prisma.Decimal(r.quantityPer).mul(r.unitCost));
  return total.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

export async function writeMaterialRows(tx: Tx, companyId: string, quoteLineId: string, rows: MaterialRow[], firstSequence = 10) {
  if (rows.length === 0) return;
  await tx.quoteMaterial.createMany({
    data: rows.map((r, i) => ({ ...r, companyId, quoteLineId, sequence: firstSequence + i * 10 })),
  });
}

/** Keeps the line's material cost per piece equal to its list's total (when the list has rows). */
async function refreshLineMaterialCost(tx: Tx, quoteLineId: string, emptyMeansZero: boolean) {
  const rows = await tx.quoteMaterial.findMany({ where: { quoteLineId }, select: { quantityPer: true, unitCost: true } });
  if (rows.length === 0 && !emptyMeansZero) return;
  await tx.quoteLine.update({
    where: { id: quoteLineId },
    data: { materialCostPerPiece: materialTotal(rows), materialsListed: true },
  });
}

async function draftLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).quoteLine.findFirst({ where: { id: lineId }, include: { quote: true } });
  if (!line) throw new UserFacingError("Quote line not found.");
  if (line.quote.status !== "DRAFT") throw new UserFacingError("Only draft quotes can be changed. Move it back to draft first.");
  return line;
}

async function draftMaterial(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const m = await tenantDb(ctx.companyId).quoteMaterial.findFirst({ where: { id } });
  if (!m) throw new UserFacingError("Material not found.");
  await draftLine(ctx, m.quoteLineId);
  return m;
}

const quantityPerField = decimalField("quantity per piece", { places: 6, max: 99_999_999 }).refine((v) => Number(v) > 0, {
  error: "Quantity per piece must be more than 0.",
});
const unitCostField = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v : null))
  .pipe(decimalField("unit cost", { places: 4, max: 99_999_999 }).nullable());

export const quoteMaterialSchema = z
  .object({
    partId: optionalText(100),
    description: optionalText(300),
    quantityPer: quantityPerField,
    unit: optionalText(20),
    unitCost: unitCostField,
  })
  .superRefine((m, ctx) => {
    if (!m.partId && !m.description) ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe the material." });
  });

/** Adds a material to a draft quote line: a part (unit and current cost filled in) or typed in. */
export async function addQuoteMaterial(ctx: Ctx, lineId: string, input: z.input<typeof quoteMaterialSchema>) {
  const data = quoteMaterialSchema.parse(input);
  await draftLine(ctx, lineId);
  const db = tenantDb(ctx.companyId);
  let row: MaterialRow;
  if (data.partId) {
    const part = await db.part.findFirst({ where: { id: data.partId } });
    if (!part) throw new UserFacingError("Part not found.");
    if (!part.active) throw new UserFacingError("That part is archived.");
    await assertUsableRevision(ctx, part);
    row = {
      partId: part.id,
      description: `${partLabel(part)} — ${part.description}`,
      quantityPer: new Prisma.Decimal(data.quantityPer),
      unit: part.stockUnit,
      // A cost typed here wins over the part's current cost.
      unitCost: data.unitCost !== null ? new Prisma.Decimal(data.unitCost) : unitCostOf(part),
      level: 1,
      forPart: null,
      issueMethod: part.issueMethod,
    };
  } else {
    row = {
      partId: null,
      description: data.description!,
      quantityPer: new Prisma.Decimal(data.quantityPer),
      unit: data.unit ?? "ea",
      unitCost: data.unitCost !== null ? new Prisma.Decimal(data.unitCost) : null,
      level: 1,
      forPart: null,
      issueMethod: "MANUAL",
    };
  }
  await db.$transaction(async (tx) => {
    const last = await tx.quoteMaterial.findFirst({ where: { quoteLineId: lineId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
    await writeMaterialRows(tx, ctx.companyId, lineId, [row], (last?.sequence ?? 0) + 10);
    await refreshLineMaterialCost(tx, lineId, true);
  });
}

export const quoteMaterialUpdateSchema = z.object({
  quantityPer: quantityPerField,
  unitCost: unitCostField,
  /** Typed-in materials only. */
  description: optionalText(300),
  unit: optionalText(20),
});

export async function updateQuoteMaterial(ctx: Ctx, id: string, input: z.input<typeof quoteMaterialUpdateSchema>) {
  const data = quoteMaterialUpdateSchema.parse(input);
  const m = await draftMaterial(ctx, id);
  const typed = m.partId === null;
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.quoteMaterial.update({
      where: { id },
      data: {
        quantityPer: data.quantityPer,
        unitCost: data.unitCost,
        ...(typed && data.description ? { description: data.description } : {}),
        ...(typed && data.unit ? { unit: data.unit } : {}),
      },
    });
    await refreshLineMaterialCost(tx, m.quoteLineId, true);
  });
}

export async function removeQuoteMaterial(ctx: Ctx, id: string) {
  const m = await draftMaterial(ctx, id);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.quoteMaterial.delete({ where: { id } });
    await refreshLineMaterialCost(tx, m.quoteLineId, true);
  });
}

/** Replaces the line's materials with the part's current bill of materials (all levels). */
export async function copyPartMaterials(ctx: Ctx, lineId: string) {
  const line = await draftLine(ctx, lineId);
  if (!line.partId) throw new UserFacingError("A quick line has no part to copy materials from.");
  const rows = await materialRowsFromPart(ctx, line.partId);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.quoteMaterial.deleteMany({ where: { quoteLineId: lineId } });
    await writeMaterialRows(tx, ctx.companyId, lineId, rows);
    await refreshLineMaterialCost(tx, lineId, true);
  });
  return rows.length;
}
