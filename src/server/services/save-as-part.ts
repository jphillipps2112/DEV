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
 * the part's standard routing, and the line or job then points at the new part. The part's bill
 * of materials is added afterwards on the part page.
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
  if (steps.length) {
    await db.partOperation.createMany({
      data: steps.map((st, i) => ({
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
      })),
    });
  }
  return part;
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

/** Freeform job → part record, so the next order can be a repeat of a real part. */
export async function saveJobAsPart(ctx: Ctx, jobId: string, input: z.input<typeof saveAsPartSchema>) {
  requireRole(ctx, "ADMIN", "OFFICE");
  const db = tenantDb(ctx.companyId);
  const job = await db.job.findFirst({ where: { id: jobId }, include: { operations: { orderBy: { sequence: "asc" } } } });
  if (!job) throw new UserFacingError("Job not found.");
  if (job.partId) throw new UserFacingError("This job is already for a part record.");
  const part = await makePart(ctx, job.customerId, input, job.operations);
  await db.job.update({
    where: { id: jobId },
    data: { partId: part.id, freeformNumber: null, freeformDescription: null },
  });
  return part;
}
