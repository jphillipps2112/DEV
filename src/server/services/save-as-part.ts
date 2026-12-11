import { z } from "zod";
import { Prisma, type JobOperationKind } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox } from "./validation";
import { createPart } from "./parts";
import { getDraftLine } from "./quotes";

/**
 * Turns a freeform quote line or job into a real part record. The line's or job's steps become
 * the part's standard routing, and the line or job then points at the new part. A job's materials
 * that are parts become the bill of materials; otherwise the BOM is added on the part page.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

export const saveAsPartSchema = z.object({
  partNumber: z.string().trim().min(1, { error: "Part number is required." }).max(60),
  revision: z.string().trim().max(20).optional(),
  description: z.string().trim().min(1, { error: "Description is required." }).max(500),
  /** Ticked: a shop part with no customer, usable for any customer. */
  shopPart: checkbox,
});

type Step = {
  id?: string;
  kind: JobOperationKind;
  workCenterId: string | null;
  vendor: string | null;
  description: string | null;
  setupHours: Prisma.Decimal;
  runMinutesPerPiece: Prisma.Decimal;
  costPerPiece?: Prisma.Decimal;
  lotCharge?: Prisma.Decimal;
};

async function makePart(ctx: Ctx, customerId: string, input: z.input<typeof saveAsPartSchema>, steps: Step[]) {
  const data = saveAsPartSchema.parse(input);
  const part = await createPart(ctx, {
    type: "MANUFACTURED",
    customerId: data.shopPart ? undefined : customerId,
    partNumber: data.partNumber,
    revision: data.revision,
    description: data.description,
  });
  const db = tenantDb(ctx.companyId);
  /** Source step id → the new routing step's id. */
  const newStepFor = new Map<string, string>();
  for (const [i, st] of steps.entries()) {
    const created = await db.partOperation.create({
      data: {
        companyId: ctx.companyId,
        partId: part.id,
        sequence: (i + 1) * 10,
        kind: st.kind,
        workCenterId: st.kind === "WORK_CENTER" ? st.workCenterId : null,
        vendor: st.kind === "OUTSIDE" ? st.vendor : null,
        description: st.description,
        setupHours: st.kind === "WORK_CENTER" ? st.setupHours : 0,
        runMinutesPerPiece: st.kind === "WORK_CENTER" ? st.runMinutesPerPiece : 0,
        costPerPiece: st.costPerPiece ?? 0,
        lotCharge: st.lotCharge ?? 0,
      },
    });
    if (st.id) newStepFor.set(st.id, created.id);
  }
  return Object.assign(part, { newStepFor });
}

/** Freeform line on a draft quote → part record (customer = the quote's customer, unless a shop part). */
export async function saveQuoteLineAsPart(ctx: Ctx, lineId: string, input: z.input<typeof saveAsPartSchema>) {
  const line = await getDraftLine(ctx, lineId);
  if (line.partId) throw new UserFacingError("This line is already a part record.");
  const db = tenantDb(ctx.companyId);
  const [ops, outside] = await Promise.all([
    db.quoteOperation.findMany({ where: { quoteLineId: lineId } }),
    db.quoteOutsideService.findMany({ where: { quoteLineId: lineId } }),
  ]);
  const steps = [
    ...ops.map((o) => ({
      order: o.sequence,
      step: {
        kind: "WORK_CENTER" as const,
        workCenterId: o.workCenterId,
        vendor: null,
        description: o.description,
        setupHours: o.setupHours,
        runMinutesPerPiece: o.runMinutesPerPiece,
      },
    })),
    ...outside.map((o) => ({
      order: o.sequence,
      step: {
        kind: "OUTSIDE" as const,
        workCenterId: null,
        vendor: o.vendor,
        description: o.description,
        setupHours: new Prisma.Decimal(0),
        runMinutesPerPiece: new Prisma.Decimal(0),
        costPerPiece: o.costPerPiece,
        lotCharge: o.lotCharge,
      },
    })),
  ]
    .sort((a, b) => a.order - b.order)
    .map((x) => x.step);
  const part = await makePart(ctx, line.quote.customerId, input, steps);
  await db.quoteLine.update({
    where: { id: lineId },
    data: { partId: part.id, freeformNumber: null, freeformDescription: null },
  });
  return part;
}

/**
 * Freeform job → part record, so the next order can be a repeat of a real part. Its steps become
 * the routing and materials picked from parts become the bill of materials (typed-in materials
 * have no part record, so they are left off).
 */
export async function saveJobAsPart(ctx: Ctx, jobId: string, input: z.input<typeof saveAsPartSchema>) {
  requireRole(ctx, "ADMIN", "OFFICE");
  const db = tenantDb(ctx.companyId);
  const job = await db.job.findFirst({
    where: { id: jobId },
    include: { operations: { orderBy: { sequence: "asc" } }, materials: { orderBy: { sequence: "asc" } } },
  });
  if (!job) throw new UserFacingError("Job not found.");
  if (job.partId) throw new UserFacingError("This job is already for a part record.");
  if (!job.customerId) throw new UserFacingError("This job has no customer.");
  const part = await makePart(
    ctx,
    job.customerId,
    input,
    job.operations.map((o) => ({ ...o, costPerPiece: o.outsideCostPerPiece, lotCharge: o.outsideLotCharge })),
  );
  // One BOM row per component part; the same part listed twice is added together.
  // The step link follows (first listing wins when a part is listed twice).
  const perComponent = new Map<string, { quantityPer: Prisma.Decimal; operationId: string | null }>();
  for (const m of job.materials) {
    if (!m.partId) continue;
    const prev = perComponent.get(m.partId);
    perComponent.set(m.partId, {
      quantityPer: (prev?.quantityPer ?? new Prisma.Decimal(0)).add(m.quantityPer),
      operationId: prev ? prev.operationId : m.operationId ? (part.newStepFor.get(m.operationId) ?? null) : null,
    });
  }
  if (perComponent.size) {
    await db.bomLine.createMany({
      data: [...perComponent].map(([componentPartId, c], i) => ({
        companyId: ctx.companyId,
        parentPartId: part.id,
        componentPartId,
        sequence: (i + 1) * 10,
        quantityPer: c.quantityPer,
        operationId: c.operationId,
      })),
    });
  }
  await db.job.update({
    where: { id: jobId },
    data: { partId: part.id, freeformNumber: null, freeformDescription: null },
  });
  return part;
}
