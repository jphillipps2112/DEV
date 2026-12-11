import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { optionalText } from "./validation";

/**
 * Product classes: a company list (Setup → Product classes) such as "Hydraulic fittings", "Brackets" or "Bar stock".
 * Each part may pick one; the parts list, quotes and jobs filter and group by it. Admin + Office keep the list
 * (it is a sales/engineering list, not a money setting). Classes are switched off, never deleted, so parts that have
 * one keep it.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_USE = ["ADMIN", "OFFICE"] as const;

export const productClassSchema = z.object({
  name: z.string().trim().min(1, { error: "Name is required." }).max(60, { error: "Must be 60 characters or fewer." }),
  description: optionalText(200),
});

export type ProductClassView = { id: string; name: string; description: string | null; active: boolean; partCount: number };

function duplicate(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

const DUPLICATE = "A product class with that name already exists.";

/** Names compared ignoring upper/lower case, so "Brackets" and "brackets" can't both exist. */
async function assertUniqueName(ctx: Ctx, name: string, exceptId?: string) {
  const clash = await tenantDb(ctx.companyId).productClass.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  if (clash) throw new UserFacingError(DUPLICATE);
}

export async function listProductClasses(ctx: Ctx, opts: { includeInactive?: boolean } = {}): Promise<ProductClassView[]> {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).productClass.findMany({
    where: opts.includeInactive ? {} : { active: true },
    include: { _count: { select: { parts: true } } },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, active: r.active, partCount: r._count.parts }));
}

export async function createProductClass(ctx: Ctx, input: z.input<typeof productClassSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = productClassSchema.parse(input);
  await assertUniqueName(ctx, data.name);
  try {
    return await tenantDb(ctx.companyId).productClass.create({ data: { companyId: ctx.companyId, ...data } });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

/** Renaming changes the name everywhere it shows (parts keep the class, not a copy of its name). */
export async function updateProductClass(ctx: Ctx, id: string, input: z.input<typeof productClassSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = productClassSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  if (!(await db.productClass.findFirst({ where: { id } }))) throw new UserFacingError("Product class not found.");
  await assertUniqueName(ctx, data.name, id);
  try {
    await db.productClass.update({ where: { id }, data });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

/** A class no longer used isn't offered for parts; parts that have it keep it. */
export async function setProductClassActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  if (!(await db.productClass.findFirst({ where: { id } }))) throw new UserFacingError("Product class not found.");
  await db.productClass.update({ where: { id }, data: { active } });
}
