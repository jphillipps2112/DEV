import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { normalizeMoney } from "@/lib/money";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, nameSchema, optionalText } from "./validation";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

// Office staff need rates to quote, so they can see work centers; only Admins change them.
const CAN_VIEW = ["ADMIN", "OFFICE"] as const;

export const workCenterSchema = z.object({
  name: nameSchema,
  description: optionalText(500),
  hourlyRate: z
    .string({ error: "Enter an hourly rate." })
    .transform((v, ctx) => {
      const n = normalizeMoney(v);
      if (n === null) {
        ctx.addIssue({ code: "custom", message: "Enter a dollar amount like 95 or 95.50." });
        return z.NEVER;
      }
      return n;
    }),
  machineRate: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v : undefined))
    .pipe(decimalField("a machine and overhead rate", { places: 2, max: 100000 }).optional())
    .transform((v) => v ?? null),
  groupId: optionalText(100),
});

export type WorkCenterInput = z.input<typeof workCenterSchema>;

export type WorkCenterView = {
  id: string;
  name: string;
  description: string | null;
  hourlyRate: string; // exact decimal, e.g. "95.50"
  machineRate: string | null;
  groupId: string | null;
  groupName: string | null;
  active: boolean;
};

function toView(w: {
  id: string;
  name: string;
  description: string | null;
  hourlyRate: Prisma.Decimal;
  machineRate: Prisma.Decimal | null;
  groupId: string | null;
  group?: { name: string } | null;
  active: boolean;
}): WorkCenterView {
  return {
    id: w.id,
    name: w.name,
    description: w.description,
    hourlyRate: w.hourlyRate.toFixed(2),
    machineRate: w.machineRate ? w.machineRate.toFixed(2) : null,
    groupId: w.groupId,
    groupName: w.group?.name ?? null,
    active: w.active,
  };
}

async function checkGroup(ctx: Ctx, groupId: string | null) {
  if (groupId && !(await tenantDb(ctx.companyId).workCenterGroup.findFirst({ where: { id: groupId } }))) {
    throw new UserFacingError("Choose a group from the list.");
  }
}

function duplicateName(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function listWorkCenters(ctx: Ctx, opts: { includeInactive?: boolean } = {}) {
  requireRole(ctx, ...CAN_VIEW);
  const rows = await tenantDb(ctx.companyId).workCenter.findMany({
    where: opts.includeInactive ? {} : { active: true },
    include: { group: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  return rows.map(toView);
}

export async function getWorkCenter(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_VIEW);
  const w = await tenantDb(ctx.companyId).workCenter.findFirst({ where: { id }, include: { group: { select: { name: true } } } });
  if (!w) throw new UserFacingError("Work center not found.");
  return toView(w);
}

export async function createWorkCenter(ctx: Ctx, input: WorkCenterInput) {
  requireRole(ctx, "ADMIN");
  const data = workCenterSchema.parse(input);
  await checkGroup(ctx, data.groupId);
  try {
    return toView(await tenantDb(ctx.companyId).workCenter.create({ data: { ...data, companyId: ctx.companyId } }));
  } catch (e) {
    if (duplicateName(e)) throw new UserFacingError("A work center with that name already exists.");
    throw e;
  }
}

export async function updateWorkCenter(ctx: Ctx, id: string, input: WorkCenterInput) {
  requireRole(ctx, "ADMIN");
  const data = workCenterSchema.parse(input);
  await getWorkCenter(ctx, id);
  await checkGroup(ctx, data.groupId);
  try {
    return toView(await tenantDb(ctx.companyId).workCenter.update({ where: { id }, data }));
  } catch (e) {
    if (duplicateName(e)) throw new UserFacingError("A work center with that name already exists.");
    throw e;
  }
}

export async function setWorkCenterActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  await getWorkCenter(ctx, id);
  await tenantDb(ctx.companyId).workCenter.update({ where: { id }, data: { active } });
}
