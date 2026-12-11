import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "../db/client";
import { tenantDb } from "../db/tenant";
import { hashPassword, verifyPassword } from "../auth/password";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox, decimalField, nameSchema, optionalText } from "./validation";

/**
 * Shop employees: the people who run the machines. Separate from logins (an employee may
 * have none), with a badge number and an optional PIN for the shop tablet, a base pay rate,
 * and the work centers they may run. Admin + Office see employees; only Admins see or change
 * pay, and only Admins change anything.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_VIEW = ["ADMIN", "OFFICE"] as const;

const duplicate = (e: unknown, field?: string) =>
  e instanceof Prisma.PrismaClientKnownRequestError &&
  e.code === "P2002" &&
  (!field || JSON.stringify(e.meta ?? {}).includes(field));

// ---------- Employees ----------

const pinField = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4,8}$/.test(v), { error: "A PIN is 4 to 8 digits." });

export const employeeSchema = z.object({
  number: z
    .string()
    .trim()
    .min(1, { error: "Enter a badge or employee number." })
    .max(30, { error: "Must be 30 characters or fewer." }),
  name: nameSchema,
  payRate: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v : undefined))
    .pipe(decimalField("a pay rate", { places: 2, max: 10000 }).optional())
    .transform((v) => v ?? null),
  membershipId: optionalText(100),
  workCenterIds: z.array(z.string()).default([]),
  /** New PIN; blank keeps the current one. */
  pin: pinField,
  clearPin: checkbox,
});

export type EmployeeInput = z.input<typeof employeeSchema>;

const employeeInclude = {
  workCenters: { include: { workCenter: { select: { id: true, name: true, active: true } } } },
  membership: { include: { user: { select: { name: true, email: true } } } },
} satisfies Prisma.EmployeeInclude;

type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>;

export type EmployeeView = {
  id: string;
  number: string;
  name: string;
  active: boolean;
  /** Only filled in for Admins; null otherwise or when not set. */
  payRate: string | null;
  hasPin: boolean;
  membershipId: string | null;
  login: string | null; // "Name (email)"
  workCenters: { id: string; name: string; active: boolean }[];
};

function toView(ctx: Ctx, e: EmployeeRow): EmployeeView {
  return {
    id: e.id,
    number: e.number,
    name: e.name,
    active: e.active,
    payRate: ctx.role === "ADMIN" && e.payRate ? e.payRate.toFixed(2) : null,
    hasPin: Boolean(e.pinHash),
    membershipId: e.membershipId,
    login: e.membership ? `${e.membership.user.name} (${e.membership.user.email})` : null,
    workCenters: e.workCenters
      .map((w) => w.workCenter)
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function listEmployees(ctx: Ctx, opts: { includeInactive?: boolean; workCenterId?: string } = {}) {
  requireRole(ctx, ...CAN_VIEW);
  const rows = await tenantDb(ctx.companyId).employee.findMany({
    where: {
      ...(opts.includeInactive ? {} : { active: true }),
      ...(opts.workCenterId ? { workCenters: { some: { workCenterId: opts.workCenterId } } } : {}),
    },
    include: employeeInclude,
    orderBy: [{ active: "desc" }, { name: "asc" }],
    take: 1000,
  });
  return rows.map((e) => toView(ctx, e));
}

export async function getEmployee(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_VIEW);
  const e = await tenantDb(ctx.companyId).employee.findFirst({ where: { id }, include: employeeInclude });
  if (!e) throw new UserFacingError("Employee not found.");
  return toView(ctx, e);
}

type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

async function checkLinks(tx: Tx, companyId: string, data: z.output<typeof employeeSchema>, employeeId?: string) {
  const ids = [...new Set(data.workCenterIds.filter(Boolean))];
  if (ids.length) {
    const found = await tx.workCenter.count({ where: { companyId, id: { in: ids } } });
    if (found !== ids.length) throw new UserFacingError("Choose work centers from the list.");
  }
  if (data.membershipId) {
    const m = await tx.membership.findFirst({ where: { companyId, id: data.membershipId } });
    if (!m) throw new UserFacingError("Choose a login from the list.");
    const taken = await tx.employee.findFirst({
      where: { companyId, membershipId: data.membershipId, ...(employeeId ? { id: { not: employeeId } } : {}) },
    });
    if (taken) throw new UserFacingError(`That login is already linked to ${taken.name}.`);
  }
  return ids;
}

function friendly(e: unknown): never {
  if (duplicate(e, "number")) throw new UserFacingError("Another employee already has that badge number.");
  if (duplicate(e, "membershipId")) throw new UserFacingError("That login is already linked to another employee.");
  throw e;
}

export async function createEmployee(ctx: Ctx, input: EmployeeInput) {
  requireRole(ctx, "ADMIN");
  const data = employeeSchema.parse(input);
  const pinHash = data.pin ? await hashPassword(data.pin) : null;
  const t = tenantDb(ctx.companyId);
  try {
    const id = await t.$transaction(async (tx) => {
      const wcIds = await checkLinks(tx, ctx.companyId, data);
      const e = await tx.employee.create({
        data: {
          companyId: ctx.companyId,
          number: data.number,
          name: data.name,
          payRate: data.payRate,
          membershipId: data.membershipId,
          pinHash,
        },
      });
      if (wcIds.length) {
        await tx.employeeWorkCenter.createMany({
          data: wcIds.map((workCenterId) => ({ companyId: ctx.companyId, employeeId: e.id, workCenterId })),
        });
      }
      return e.id;
    });
    return getEmployee(ctx, id);
  } catch (e) {
    friendly(e);
  }
}

export async function updateEmployee(ctx: Ctx, id: string, input: EmployeeInput) {
  requireRole(ctx, "ADMIN");
  const data = employeeSchema.parse(input);
  await getEmployee(ctx, id);
  const pinHash = data.pin ? await hashPassword(data.pin) : data.clearPin ? null : undefined;
  const t = tenantDb(ctx.companyId);
  try {
    await t.$transaction(async (tx) => {
      const wcIds = await checkLinks(tx, ctx.companyId, data, id);
      await tx.employee.update({
        where: { id, companyId: ctx.companyId },
        data: {
          number: data.number,
          name: data.name,
          payRate: data.payRate,
          membershipId: data.membershipId,
          ...(pinHash !== undefined ? { pinHash } : {}),
        },
      });
      await tx.employeeWorkCenter.deleteMany({ where: { companyId: ctx.companyId, employeeId: id } });
      if (wcIds.length) {
        await tx.employeeWorkCenter.createMany({
          data: wcIds.map((workCenterId) => ({ companyId: ctx.companyId, employeeId: id, workCenterId })),
        });
      }
    });
  } catch (e) {
    friendly(e);
  }
  return getEmployee(ctx, id);
}

export async function setEmployeeActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  await getEmployee(ctx, id);
  await tenantDb(ctx.companyId).employee.update({ where: { id }, data: { active } });
}

/**
 * Finds an active employee by badge number and checks their PIN (for the shop tablet).
 * Employees without a PIN are found by badge alone. Returns null when either is wrong,
 * without saying which.
 */
export async function identifyEmployee(companyId: string, number: string, pin: string | undefined) {
  const e = await tenantDb(companyId).employee.findFirst({ where: { number: number.trim(), active: true } });
  if (!e) return null;
  if (e.pinHash && !(pin && (await verifyPassword(e.pinHash, pin)))) return null;
  return { id: e.id, name: e.name, number: e.number };
}

/** May this employee record time on this work center? */
export async function isQualified(companyId: string, employeeId: string, workCenterId: string) {
  const row = await tenantDb(companyId).employeeWorkCenter.findFirst({ where: { employeeId, workCenterId } });
  return Boolean(row);
}

/** Logins not yet linked to an employee (plus the one linked to `employeeId`), for the link list. */
export async function linkableLogins(ctx: Ctx, employeeId?: string) {
  requireRole(ctx, "ADMIN");
  const rows = await tenantDb(ctx.companyId).membership.findMany({
    where: { OR: [{ employees: { none: {} } }, ...(employeeId ? [{ employees: { some: { id: employeeId } } }] : [])] },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((m) => ({ value: m.id, label: `${m.user.name} (${m.user.email})` }));
}

// ---------- Rate classes and burden ----------

const DEFAULT_CLASSES = [
  { name: "Regular", multiplier: "1", sortOrder: 1 },
  { name: "Overtime", multiplier: "1.5", sortOrder: 2 },
  { name: "Double time", multiplier: "2", sortOrder: 3 },
];

export const rateClassSchema = z.object({
  name: z.string().trim().min(1, { error: "Name is required." }).max(50, { error: "Must be 50 characters or fewer." }),
  multiplier: decimalField("a multiplier", { places: 4, max: 10 }).refine((v) => Number(v) > 0, {
    error: "The multiplier must be more than 0.",
  }),
});

/** The company's pay classes; Regular, Overtime and Double time are set up the first time. */
export async function listRateClasses(ctx: Ctx, opts: { includeInactive?: boolean } = {}) {
  requireRole(ctx, ...CAN_VIEW);
  const t = tenantDb(ctx.companyId);
  if ((await t.rateClass.count()) === 0) {
    await t.rateClass.createMany({
      data: DEFAULT_CLASSES.map((c) => ({ ...c, companyId: ctx.companyId })),
      skipDuplicates: true,
    });
  }
  const rows = await t.rateClass.findMany({
    where: opts.includeInactive ? {} : { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, multiplier: r.multiplier.toString(), active: r.active }));
}

export async function createRateClass(ctx: Ctx, input: z.input<typeof rateClassSchema>) {
  requireRole(ctx, "ADMIN");
  const data = rateClassSchema.parse(input);
  const t = tenantDb(ctx.companyId);
  const last = await t.rateClass.aggregate({ _max: { sortOrder: true } });
  try {
    await t.rateClass.create({
      data: { companyId: ctx.companyId, ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 },
    });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A pay class with that name already exists.");
    throw e;
  }
}

export async function updateRateClass(ctx: Ctx, id: string, input: z.input<typeof rateClassSchema>) {
  requireRole(ctx, "ADMIN");
  const data = rateClassSchema.parse(input);
  const t = tenantDb(ctx.companyId);
  if (!(await t.rateClass.findFirst({ where: { id } }))) throw new UserFacingError("Pay class not found.");
  try {
    await t.rateClass.update({ where: { id }, data });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A pay class with that name already exists.");
    throw e;
  }
}

export async function setRateClassActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  const t = tenantDb(ctx.companyId);
  if (!(await t.rateClass.findFirst({ where: { id } }))) throw new UserFacingError("Pay class not found.");
  if (!active && (await t.rateClass.count({ where: { active: true } })) <= 1) {
    throw new UserFacingError("Keep at least one pay class.");
  }
  await t.rateClass.update({ where: { id }, data: { active } });
}

export const burdenSchema = z.object({
  laborBurdenPercent: decimalField("a burden %", { places: 2, max: 500, allowBlankAsZero: true }),
});

// Burden lives on the Company row, so this uses the platform client, limited to the user's own company.
export async function getLaborBurden(ctx: Ctx) {
  requireRole(ctx, "ADMIN");
  const c = await db.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { laborBurdenPercent: true } });
  return c.laborBurdenPercent.toString();
}

export async function setLaborBurden(ctx: Ctx, input: z.input<typeof burdenSchema>) {
  requireRole(ctx, "ADMIN");
  const data = burdenSchema.parse(input);
  await db.company.update({ where: { id: ctx.companyId }, data });
}

// ---------- Work center groups (alternates) ----------

export const groupSchema = z.object({
  name: nameSchema,
  description: optionalText(300),
});

export async function listWorkCenterGroups(ctx: Ctx) {
  requireRole(ctx, ...CAN_VIEW);
  const rows = await tenantDb(ctx.companyId).workCenterGroup.findMany({
    include: { workCenters: { select: { id: true, name: true, active: true }, orderBy: { name: "asc" } } },
    orderBy: { name: "asc" },
  });
  return rows;
}

export async function createWorkCenterGroup(ctx: Ctx, input: z.input<typeof groupSchema>) {
  requireRole(ctx, "ADMIN");
  const data = groupSchema.parse(input);
  try {
    return await tenantDb(ctx.companyId).workCenterGroup.create({ data: { companyId: ctx.companyId, ...data } });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A group with that name already exists.");
    throw e;
  }
}

export async function updateWorkCenterGroup(ctx: Ctx, id: string, input: z.input<typeof groupSchema>) {
  requireRole(ctx, "ADMIN");
  const data = groupSchema.parse(input);
  const t = tenantDb(ctx.companyId);
  if (!(await t.workCenterGroup.findFirst({ where: { id } }))) throw new UserFacingError("Group not found.");
  try {
    await t.workCenterGroup.update({ where: { id }, data });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A group with that name already exists.");
    throw e;
  }
}

/** Deletes a group; its work centers simply stop being alternates. */
export async function deleteWorkCenterGroup(ctx: Ctx, id: string) {
  requireRole(ctx, "ADMIN");
  const t = tenantDb(ctx.companyId);
  if (!(await t.workCenterGroup.findFirst({ where: { id } }))) throw new UserFacingError("Group not found.");
  await t.$transaction(async (tx) => {
    await tx.workCenter.updateMany({ where: { companyId: ctx.companyId, groupId: id }, data: { groupId: null } });
    await tx.workCenterGroup.delete({ where: { id, companyId: ctx.companyId } });
  });
}

/** The other active work centers in the same group: where a job could move to. */
export async function alternatesFor(ctx: Ctx, workCenterId: string) {
  requireRole(ctx, ...CAN_VIEW);
  const t = tenantDb(ctx.companyId);
  const w = await t.workCenter.findFirst({ where: { id: workCenterId } });
  if (!w) throw new UserFacingError("Work center not found.");
  if (!w.groupId) return [];
  return t.workCenter.findMany({
    where: { groupId: w.groupId, active: true, id: { not: w.id } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
