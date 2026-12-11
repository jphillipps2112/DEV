import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";

/**
 * Scrap reasons (owner 2026-12-11): a company list in Company setup that operators pick from when they
 * report scrap. Starts as Setup piece, Machining error, Material defect, Other (Other asks for a note).
 * Admin keeps the list; reasons are switched off, never deleted; each time entry keeps the name it was saved with.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;

export const STARTING_REASONS = [
  { name: "Setup piece", needsNote: false },
  { name: "Machining error", needsNote: false },
  { name: "Material defect", needsNote: false },
  { name: "Other", needsNote: true },
];

export const scrapReasonSchema = z.object({
  name: z.string().trim().min(1, { error: "Name is required." }).max(60, { error: "Must be 60 characters or fewer." }),
  /** Left out = keep (new reasons: no). */
  needsNote: z.union([z.boolean(), z.literal("on"), z.literal("")]).optional().transform((v) => (v === undefined ? undefined : v === true || v === "on")),
});

export type ScrapReasonView = { id: string; name: string; needsNote: boolean; active: boolean };

/** Makes the starting list the first time a company needs it. */
async function ensureList(companyId: string) {
  const db = tenantDb(companyId);
  if (await db.scrapReasonCode.count()) return;
  await db.scrapReasonCode.createMany({
    data: STARTING_REASONS.map((r, i) => ({ companyId, ...r, sortOrder: (i + 1) * 10 })),
    skipDuplicates: true,
  });
}

export async function listScrapReasons(ctx: Ctx, opts: { includeInactive?: boolean } = {}): Promise<ScrapReasonView[]> {
  requireRole(ctx, ...CAN_WORK);
  await ensureList(ctx.companyId);
  const rows = await tenantDb(ctx.companyId).scrapReasonCode.findMany({
    where: opts.includeInactive ? {} : { active: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, needsNote: r.needsNote, active: r.active }));
}

/** The reason an operator picked (must be one of the company's reasons in use). */
export async function scrapReasonById(companyId: string, id: string) {
  await ensureList(companyId);
  const r = await tenantDb(companyId).scrapReasonCode.findFirst({ where: { id } });
  if (!r) throw new UserFacingError("Choose why the pieces were scrapped.");
  return r;
}

const DUPLICATE = "A scrap reason with that name already exists.";

async function assertUniqueName(ctx: Ctx, name: string, exceptId?: string) {
  const clash = await tenantDb(ctx.companyId).scrapReasonCode.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  if (clash) throw new UserFacingError(DUPLICATE);
}

const duplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function createScrapReason(ctx: Ctx, input: z.input<typeof scrapReasonSchema>) {
  requireRole(ctx, "ADMIN");
  const data = scrapReasonSchema.parse(input);
  await ensureList(ctx.companyId);
  await assertUniqueName(ctx, data.name);
  const db = tenantDb(ctx.companyId);
  const last = await db.scrapReasonCode.findFirst({ orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  try {
    return await db.scrapReasonCode.create({ data: { companyId: ctx.companyId, ...data, needsNote: data.needsNote ?? false, sortOrder: (last?.sortOrder ?? 0) + 10 } });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

/** Renaming changes the list only; time entries keep the name they were saved with. */
export async function updateScrapReason(ctx: Ctx, id: string, input: z.input<typeof scrapReasonSchema>) {
  requireRole(ctx, "ADMIN");
  const data = scrapReasonSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  if (!(await db.scrapReasonCode.findFirst({ where: { id } }))) throw new UserFacingError("Scrap reason not found.");
  await assertUniqueName(ctx, data.name, id);
  try {
    await db.scrapReasonCode.update({ where: { id }, data });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function setScrapReasonActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  const db = tenantDb(ctx.companyId);
  if (!(await db.scrapReasonCode.findFirst({ where: { id } }))) throw new UserFacingError("Scrap reason not found.");
  if (!active && (await db.scrapReasonCode.count({ where: { active: true, id: { not: id } } })) === 0)
    throw new UserFacingError("Keep at least one scrap reason in use.");
  await db.scrapReasonCode.update({ where: { id }, data: { active } });
}
