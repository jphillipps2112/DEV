import { z } from "zod";
import { JobOperationKind, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, optionalText } from "./validation";
import { explode, wouldCreateLoop, type BomPart } from "./bom-math";
import { readOnlyProblem, revisionProblem } from "./revision-rules";

/**
 * Standard routing (steps) and bill of materials (components) of manufactured parts.
 * Admin + Office, like parts.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_USE = ["ADMIN", "OFFICE"] as const;

const partSelect = {
  id: true,
  type: true,
  issueMethod: true,
  partNumber: true,
  revision: true,
  description: true,
  stockUnit: true,
  buyUnit: true,
  buyToStockFactor: true,
  unitCost: true,
  averageCost: true,
  active: true,
  customerId: true,
  revisionStatus: true,
} as const;

async function getManufacturedPart(ctx: Ctx, partId: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await tenantDb(ctx.companyId).part.findFirst({ where: { id: partId } });
  if (!part) throw new UserFacingError("Part not found.");
  if (part.type !== "MANUFACTURED") {
    throw new UserFacingError("Only manufactured parts have a routing and bill of materials.");
  }
  return part;
}

/** Routing and BOM changes: the part must exist and not be an inactive (read-only) revision. */
async function editablePart(ctx: Ctx, partId: string) {
  const part = await getManufacturedPart(ctx, partId);
  const problem = readOnlyProblem(part);
  if (problem) throw new UserFacingError(problem);
  return part;
}

// ---------- routing ----------

export const partOperationSchema = z
  .object({
    kind: z.enum(JobOperationKind),
    workCenterId: optionalText(100),
    vendor: optionalText(200),
    description: optionalText(200),
    setupHours: decimalField("setup hours", { places: 2, max: 9999, allowBlankAsZero: true }),
    runMinutesPerPiece: decimalField("run minutes per piece", { places: 2, max: 99_999, allowBlankAsZero: true }),
    costPerPiece: decimalField("cost per piece", { places: 4, max: 99_999_999, allowBlankAsZero: true }).optional(),
    lotCharge: decimalField("lot charge", { places: 2, max: 99_999_999, allowBlankAsZero: true }).optional(),
  })
  .superRefine((o, ctx) => {
    if (o.kind === "WORK_CENTER" && !o.workCenterId) {
      ctx.addIssue({ code: "custom", path: ["workCenterId"], message: "Choose a work center." });
    }
    if (o.kind === "OUTSIDE" && !o.description) {
      ctx.addIssue({ code: "custom", path: ["description"], message: "Describe the service, e.g. Anodize." });
    }
  })
  .transform((o) => {
    const outside = o.kind === "OUTSIDE";
    return {
      kind: o.kind,
      workCenterId: outside ? null : o.workCenterId,
      vendor: outside ? o.vendor : null,
      description: o.description,
      setupHours: outside ? "0" : o.setupHours,
      runMinutesPerPiece: outside ? "0" : o.runMinutesPerPiece,
      costPerPiece: outside ? (o.costPerPiece ?? "0") : "0",
      lotCharge: outside ? (o.lotCharge ?? "0") : "0",
    };
  });

export async function addPartOperation(ctx: Ctx, partId: string, input: z.input<typeof partOperationSchema>) {
  const data = partOperationSchema.parse(input);
  await editablePart(ctx, partId);
  const db = tenantDb(ctx.companyId);
  if (data.workCenterId) {
    const wc = await db.workCenter.findFirst({ where: { id: data.workCenterId } });
    if (!wc) throw new UserFacingError("Work center not found.");
    if (!wc.active) throw new UserFacingError("That work center is inactive.");
  }
  const last = await db.partOperation.findFirst({ where: { partId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  return db.partOperation.create({
    data: { ...data, companyId: ctx.companyId, partId, sequence: (last?.sequence ?? 0) + 10 },
  });
}

const opDec = (label: string, places: number, max: number) => decimalField(label, { places, max, allowBlankAsZero: true }).optional();

export const partOperationUpdateSchema = z.object({
  description: optionalText(200),
  vendor: optionalText(200),
  setupHours: opDec("setup hours", 2, 9999),
  runMinutesPerPiece: opDec("run minutes per piece", 2, 99_999),
  costPerPiece: opDec("cost per piece", 4, 99_999_999),
  lotCharge: opDec("lot charge", 2, 99_999_999),
});

/**
 * Edits a routing step in place. Only the fields sent change, and only those of the step's kind
 * (in-house: description, setup hours, run minutes; outside: service, vendor, cost per piece, lot charge).
 */
export async function updatePartOperation(ctx: Ctx, operationId: string, input: z.input<typeof partOperationUpdateSchema>) {
  requireRole(ctx, ...CAN_USE);
  const parsed = partOperationUpdateSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const op = await db.partOperation.findFirst({ where: { id: operationId } });
  if (!op) throw new UserFacingError("Step not found.");
  await editablePart(ctx, op.partId);
  const allowed =
    op.kind === "OUTSIDE"
      ? (["description", "vendor", "costPerPiece", "lotCharge"] as const)
      : (["description", "setupHours", "runMinutesPerPiece"] as const);
  const data: Record<string, unknown> = {};
  for (const k of allowed) if (k in input) data[k] = parsed[k];
  if (op.kind === "OUTSIDE" && "description" in data && !data.description) {
    throw new UserFacingError("Describe the service, e.g. Anodize.");
  }
  await db.partOperation.update({ where: { id: operationId, companyId: ctx.companyId }, data });
  return op.partId;
}

export async function removePartOperation(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const op = await db.partOperation.findFirst({ where: { id: operationId } });
  if (!op) throw new UserFacingError("Step not found.");
  await editablePart(ctx, op.partId);
  await db.$transaction(async (tx) => {
    // Materials used at this step go back to "first step".
    await tx.bomLine.updateMany({ where: { companyId: ctx.companyId, operationId }, data: { operationId: null } });
    await tx.partOperation.delete({ where: { id: operationId, companyId: ctx.companyId } });
  });
  return op.partId;
}

/** Moves a step one place earlier or later by swapping step numbers with its neighbour. */
export async function movePartOperation(ctx: Ctx, operationId: string, direction: "up" | "down") {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const op = await db.partOperation.findFirst({ where: { id: operationId } });
  if (!op) throw new UserFacingError("Step not found.");
  await editablePart(ctx, op.partId);
  const neighbour = await db.partOperation.findFirst({
    where: { partId: op.partId, sequence: direction === "up" ? { lt: op.sequence } : { gt: op.sequence } },
    orderBy: { sequence: direction === "up" ? "desc" : "asc" },
  });
  if (neighbour) {
    await db.$transaction(async (tx) => {
      await tx.partOperation.update({ where: { id: op.id, companyId: ctx.companyId }, data: { sequence: neighbour.sequence } });
      await tx.partOperation.update({ where: { id: neighbour.id, companyId: ctx.companyId }, data: { sequence: op.sequence } });
    });
  }
  return op.partId;
}

// ---------- bill of materials ----------

const quantityPerField = decimalField("quantity per", { places: 6, max: 99_999_999 }).refine((v) => Number(v) > 0, {
  error: "Quantity per must be more than 0.",
});

export const bomLineSchema = z.object({
  componentPartId: z.string({ error: "Choose a component." }).min(1, { error: "Choose a component." }),
  quantityPer: quantityPerField,
  notes: optionalText(200),
  operationId: optionalText(100),
});

export const bomLineUpdateSchema = z.object({ quantityPer: quantityPerField, notes: optionalText(200), operationId: optionalText(100) });

/** The step must be one of the parent part's own routing steps. */
async function checkStep(ctx: Ctx, parentPartId: string, operationId: string | null | undefined) {
  if (!operationId) return null;
  const op = await tenantDb(ctx.companyId).partOperation.findFirst({ where: { id: operationId, partId: parentPartId } });
  if (!op) throw new UserFacingError("Choose one of this part's routing steps.");
  return op.id;
}

const LOOP = "That would make the part contain itself (a loop in the bill of materials).";

function isRetryableConflict(e: unknown) {
  // P2034: two people changed bills of materials at the same instant; one is asked to try again.
  return e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2034" || e.code === "P2002");
}

export async function addBomLine(ctx: Ctx, parentPartId: string, input: z.input<typeof bomLineSchema>) {
  const data = bomLineSchema.parse(input);
  await editablePart(ctx, parentPartId);
  const db = tenantDb(ctx.companyId);
  const component = await db.part.findFirst({ where: { id: data.componentPartId } });
  if (!component) throw new UserFacingError("Component not found.");
  if (!component.active) throw new UserFacingError("That component is archived.");
  if (component.revisionStatus !== "ACTIVE") {
    const active = await db.part.findFirst({
      where: { customerId: component.customerId, partNumber: { equals: component.partNumber, mode: "insensitive" }, revisionStatus: "ACTIVE" },
    });
    throw new UserFacingError(revisionProblem(component, active)!);
  }
  if (component.id === parentPartId) throw new UserFacingError(LOOP);
  const operationId = await checkStep(ctx, parentPartId, data.operationId);
  try {
    // Serializable: two people can't each add half of a loop at the same moment.
    return await db.$transaction(
      async (tx) => {
        const existing = await tx.bomLine.findFirst({ where: { parentPartId, componentPartId: component.id } });
        if (existing) throw new UserFacingError("That component is already on the list. Change its quantity instead.");
        const edges = await tx.bomLine.findMany({ select: { parentPartId: true, componentPartId: true, quantityPer: true } });
        if (wouldCreateLoop(parentPartId, component.id, edges)) throw new UserFacingError(LOOP);
        const last = await tx.bomLine.findFirst({ where: { parentPartId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
        return tx.bomLine.create({
          data: {
            companyId: ctx.companyId,
            parentPartId,
            componentPartId: component.id,
            quantityPer: data.quantityPer,
            notes: data.notes,
            operationId,
            sequence: (last?.sequence ?? 0) + 10,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    if (isRetryableConflict(e)) throw new UserFacingError("Someone changed this at the same moment. Please try again.");
    throw e;
  }
}

export async function updateBomLine(ctx: Ctx, lineId: string, input: z.input<typeof bomLineUpdateSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = bomLineUpdateSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const line = await db.bomLine.findFirst({ where: { id: lineId } });
  if (!line) throw new UserFacingError("Component line not found.");
  await editablePart(ctx, line.parentPartId);
  const operationId = await checkStep(ctx, line.parentPartId, data.operationId);
  await db.bomLine.update({ where: { id: lineId, companyId: ctx.companyId }, data: { ...data, operationId } });
  return line.parentPartId;
}

export async function removeBomLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const line = await db.bomLine.findFirst({ where: { id: lineId } });
  if (!line) throw new UserFacingError("Component line not found.");
  await editablePart(ctx, line.parentPartId);
  await db.bomLine.delete({ where: { id: lineId, companyId: ctx.companyId } });
  return line.parentPartId;
}

/**
 * Points a BOM line at its component's active revision (when the component on it is a draft or an
 * old inactive revision). Quantity, note and step stay as they were.
 */
export async function switchBomLineToActive(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const line = await db.bomLine.findFirst({ where: { id: lineId }, include: { component: true } });
  if (!line) throw new UserFacingError("Component line not found.");
  await editablePart(ctx, line.parentPartId);
  const c = line.component;
  if (c.revisionStatus === "ACTIVE") throw new UserFacingError("That component is already the active revision.");
  const active = await db.part.findFirst({
    where: { customerId: c.customerId, partNumber: { equals: c.partNumber, mode: "insensitive" }, revisionStatus: "ACTIVE" },
  });
  if (!active) throw new UserFacingError(`${c.partNumber} has no active revision to switch to.`);
  if (active.id === line.parentPartId) throw new UserFacingError(LOOP);
  try {
    await db.$transaction(
      async (tx) => {
        const clash = await tx.bomLine.findFirst({ where: { parentPartId: line.parentPartId, componentPartId: active.id } });
        if (clash) throw new UserFacingError("The active revision is already on this list. Remove this line instead.");
        const edges = await tx.bomLine.findMany({
          where: { id: { not: line.id } },
          select: { parentPartId: true, componentPartId: true, quantityPer: true },
        });
        if (wouldCreateLoop(line.parentPartId, active.id, edges)) throw new UserFacingError(LOOP);
        await tx.bomLine.update({ where: { id: line.id, companyId: ctx.companyId }, data: { componentPartId: active.id } });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    if (isRetryableConflict(e)) throw new UserFacingError("Someone changed this at the same moment. Please try again.");
    throw e;
  }
  return line.parentPartId;
}

// ---------- reading ----------

/** Routing, one-level BOM and "used in" for the part page. */
export async function getPartStructure(ctx: Ctx, partId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const [operations, bomLines, usedIn] = await Promise.all([
    db.partOperation.findMany({
      where: { partId },
      include: { workCenter: { select: { id: true, name: true, active: true } } },
      orderBy: { sequence: "asc" },
    }),
    db.bomLine.findMany({
      where: { parentPartId: partId },
      include: { component: { select: partSelect } },
      orderBy: { sequence: "asc" },
    }),
    db.bomLine.findMany({
      where: { componentPartId: partId },
      include: { parent: { select: partSelect } },
      orderBy: { parent: { partNumber: "asc" } },
    }),
  ]);
  return { operations, bomLines, usedIn };
}

/**
 * Every component at every level, with quantities per one top part and the purchased
 * material cost for one top part (exact; null costs are counted in `missingCost`).
 */
export async function explodePart(ctx: Ctx, partId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const top = await db.part.findFirst({ where: { id: partId }, select: { id: true } });
  if (!top) throw new UserFacingError("Part not found.");
  // Walk level by level, loading only the lines below parts already reached.
  const edges: { parentPartId: string; componentPartId: string; quantityPer: Prisma.Decimal; operationId: string | null }[] = [];
  const seen = new Set<string>([partId]);
  let frontier = [partId];
  for (let depth = 0; frontier.length && depth < 30; depth++) {
    const lines = await db.bomLine.findMany({
      where: { parentPartId: { in: frontier } },
      select: { parentPartId: true, componentPartId: true, quantityPer: true, operationId: true },
      orderBy: { sequence: "asc" },
    });
    edges.push(...lines);
    frontier = [...new Set(lines.map((l) => l.componentPartId))].filter((id) => !seen.has(id));
    frontier.forEach((id) => seen.add(id));
  }
  const parts = await db.part.findMany({ where: { id: { in: [...seen] } }, select: partSelect });
  const byId = new Map(parts.map((p) => [p.id, p]));
  const result = explode(partId, edges, byId as Map<string, BomPart>);
  return {
    rows: result.rows.map((r) => ({ ...r, part: byId.get(r.partId)! })),
    materialCost: result.materialCost,
    missingCost: result.missingCost,
  };
}

/** Copies routing and BOM from one part to another (used when starting a new revision). */
export async function copyStructure(ctx: Ctx, fromPartId: string, toPartId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const { operations, bomLines } = await getPartStructure(ctx, fromPartId);
  await db.$transaction(async (tx) => {
    const newOpId = new Map<string, string>();
    for (const o of operations) {
      const created = await tx.partOperation.create({
        data: {
          companyId: ctx.companyId,
          partId: toPartId,
          sequence: o.sequence,
          kind: o.kind,
          workCenterId: o.workCenterId,
          vendor: o.vendor,
          description: o.description,
          setupHours: o.setupHours,
          runMinutesPerPiece: o.runMinutesPerPiece,
          costPerPiece: o.costPerPiece,
          lotCharge: o.lotCharge,
        },
      });
      newOpId.set(o.id, created.id);
    }
    for (const l of bomLines) {
      await tx.bomLine.create({
        data: {
          companyId: ctx.companyId,
          parentPartId: toPartId,
          componentPartId: l.componentPartId,
          sequence: l.sequence,
          quantityPer: l.quantityPer,
          notes: l.notes,
          operationId: l.operationId ? (newOpId.get(l.operationId) ?? null) : null,
        },
      });
    }
  });
}
