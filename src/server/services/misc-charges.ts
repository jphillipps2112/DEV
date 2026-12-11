import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField } from "./validation";

/**
 * Miscellaneous charges: a company list (Setup → Miscellaneous charges) of flat charges such as One-time tooling
 * or Handling fee, and the charges put on quote lines and sales order lines. A charge is a flat amount per line,
 * whatever the quantity. Its name and amount are copied onto the line, so later changes to the list never alter a
 * quote or order. Admin changes the list; Admin + Office put charges on lines.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_USE = ["ADMIN", "OFFICE"] as const;

const amountField = (what: string) => decimalField(what, { places: 2, max: 99_999_999, allowBlankAsZero: true });

export const miscChargeSchema = z.object({
  name: z.string().trim().min(1, { error: "Name is required." }).max(60, { error: "Must be 60 characters or fewer." }),
  defaultAmount: amountField("an amount"),
});

export type MiscChargeView = { id: string; name: string; defaultAmount: string; active: boolean };

function duplicate(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

// ---------- the company list ----------

export async function listMiscCharges(ctx: Ctx, opts: { includeInactive?: boolean } = {}): Promise<MiscChargeView[]> {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).miscCharge.findMany({
    where: opts.includeInactive ? {} : { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, defaultAmount: r.defaultAmount.toFixed(2), active: r.active }));
}

export async function createMiscCharge(ctx: Ctx, input: z.input<typeof miscChargeSchema>) {
  requireRole(ctx, "ADMIN");
  const data = miscChargeSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const last = await db.miscCharge.aggregate({ _max: { sortOrder: true } });
  try {
    return await db.miscCharge.create({ data: { companyId: ctx.companyId, ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A charge with that name already exists.");
    throw e;
  }
}

export async function updateMiscCharge(ctx: Ctx, id: string, input: z.input<typeof miscChargeSchema>) {
  requireRole(ctx, "ADMIN");
  const data = miscChargeSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  if (!(await db.miscCharge.findFirst({ where: { id } }))) throw new UserFacingError("Charge not found.");
  try {
    await db.miscCharge.update({ where: { id }, data });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A charge with that name already exists.");
    throw e;
  }
}

/** A charge no longer used isn't offered on new lines; lines that have it keep it. */
export async function setMiscChargeActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  const db = tenantDb(ctx.companyId);
  if (!(await db.miscCharge.findFirst({ where: { id } }))) throw new UserFacingError("Charge not found.");
  await db.miscCharge.update({ where: { id }, data: { active } });
}

// ---------- charges on a line ----------

/**
 * Adding a charge: pick one from the list (its name and usual amount fill in unless typed) or type a description
 * and amount for a one-off.
 */
export const lineChargeSchema = z.object({
  miscChargeId: z.string().max(100).optional().transform((v) => v?.trim() || null),
  description: z.string().max(200, { error: "Must be 200 characters or fewer." }).optional().transform((v) => v?.trim() || null),
  amount: z.string().max(40).optional().transform((v) => v?.trim() || null),
});

export const lineChargeUpdateSchema = z.object({
  description: z.string().trim().min(1, { error: "Describe the charge." }).max(200, { error: "Must be 200 characters or fewer." }),
  amount: amountField("an amount"),
});

/** Works out the description and amount for a new line charge. */
export async function resolveCharge(ctx: Ctx, input: z.input<typeof lineChargeSchema>) {
  const data = lineChargeSchema.parse(input);
  let description = data.description;
  let amount = data.amount;
  let miscChargeId: string | null = null;
  if (data.miscChargeId) {
    const c = await tenantDb(ctx.companyId).miscCharge.findFirst({ where: { id: data.miscChargeId } });
    if (!c) throw new UserFacingError("Choose a charge from the list.");
    if (!c.active) throw new UserFacingError(`${c.name} is no longer used. Choose another charge.`);
    miscChargeId = c.id;
    description ??= c.name;
    amount ??= c.defaultAmount.toFixed(2);
  }
  if (!description) throw new UserFacingError("Choose a charge or describe one.");
  const parsed = amountField("an amount").safeParse(amount ?? "");
  if (!parsed.success) throw new UserFacingError("Enter the charge as a dollar amount like 250 or 35.50.");
  return { miscChargeId, description, amount: parsed.data };
}

export type LineCharge = { id: string; description: string; amount: string };

export function chargeViews(rows: { id: string; description: string; amount: Prisma.Decimal }[]) {
  const charges: LineCharge[] = rows.map((c) => ({ id: c.id, description: c.description, amount: c.amount.toFixed(2) }));
  const total = rows.reduce((t, c) => t.add(c.amount), new Prisma.Decimal(0));
  return { charges, chargesTotal: total.toFixed(2) };
}

/**
 * The order line's charges that belong to this job. An order line can be made on several jobs; its charges count
 * once, on the first job made for it that isn't cancelled (sub-jobs never carry them).
 */
export async function chargesForJob(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const job = await db.job.findFirst({ where: { id: jobId }, select: { id: true, salesOrderLineId: true, parentJobId: true } });
  if (!job?.salesOrderLineId || job.parentJobId) return chargeViews([]);
  const first = await db.job.findFirst({
    where: { salesOrderLineId: job.salesOrderLineId, parentJobId: null, status: { not: "CANCELLED" } },
    orderBy: [{ number: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  if (first?.id !== job.id) return chargeViews([]);
  const rows = await db.salesOrderLineCharge.findMany({ where: { salesOrderLineId: job.salesOrderLineId }, orderBy: { createdAt: "asc" } });
  return chargeViews(rows);
}
