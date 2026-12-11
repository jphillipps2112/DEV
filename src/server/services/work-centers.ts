import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { normalizeMoney } from "@/lib/money";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, nameSchema, optionalText } from "./validation";
import { parseWorkCenterRates, saveWorkCenterRates } from "./billing-rates";
import { codeFromName } from "@/lib/barcodes";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

// Office staff need rates to quote, so they can see work centers; only Admins change them.
const CAN_VIEW = ["ADMIN", "OFFICE"] as const;

export const workCenterSchema = z.object({
  name: nameSchema,
  /** Short code for barcodes, e.g. VF2. Blank = made from the name. Left out = keep. */
  code: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v.trim().toUpperCase()))
    .pipe(
      z
        .string()
        .regex(/^[A-Z0-9-]{0,12}$/, { error: "Use up to 12 letters, digits or dashes (e.g. VF2)." })
        .optional(),
    ),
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
  /** Standard labor cost per hour (an operator's pay on this machine, before burden), for estimating. Left out = keep. */
  laborCostRate: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v.trim() ? v : ""))
    .pipe(z.union([z.literal(""), decimalField("a standard labor cost per hour", { places: 2, max: 100000 })]).optional())
    .transform((v) => (v === undefined ? undefined : v === "" ? null : v)),
  reassignMode: z.enum(["MANUAL", "AUTOMATIC"]).default("MANUAL"),
  scheduling: z.enum(["FINITE", "INFINITE"]).default("FINITE"),
  /** Machines that can take this one's work. Left out = keep the current list. */
  alternateIds: z.array(z.string().min(1).max(100)).max(200).optional(),
  /** Price per billing rate id (not Standard); blank = use the standard price. Left out = keep. */
  rates: z.record(z.string().max(100), z.string().max(40)).optional(),
});

export type WorkCenterInput = z.input<typeof workCenterSchema>;

export type WorkCenterView = {
  id: string;
  name: string;
  /** Short code printed in barcodes. */
  code: string;
  description: string | null;
  hourlyRate: string; // exact decimal, e.g. "95.50"
  machineRate: string | null;
  laborCostRate: string | null;
  reassignMode: "MANUAL" | "AUTOMATIC";
  scheduling: "FINITE" | "INFINITE";
  /** Machines that can take this one's work (one direction), by name. */
  alternates: { id: string; name: string; active: boolean }[];
  active: boolean;
};

function toView(w: {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  hourlyRate: Prisma.Decimal;
  machineRate: Prisma.Decimal | null;
  laborCostRate: Prisma.Decimal | null;
  reassignMode: "MANUAL" | "AUTOMATIC";
  scheduling: "FINITE" | "INFINITE";
  alternates?: { alternate: { id: string; name: string; active: boolean } }[];
  active: boolean;
}): WorkCenterView {
  return {
    id: w.id,
    name: w.name,
    code: w.code ?? codeFromName(w.name),
    description: w.description,
    hourlyRate: w.hourlyRate.toFixed(2),
    machineRate: w.machineRate ? w.machineRate.toFixed(2) : null,
    laborCostRate: w.laborCostRate ? w.laborCostRate.toFixed(2) : null,
    reassignMode: w.reassignMode,
    scheduling: w.scheduling,
    alternates: (w.alternates ?? []).map((a) => a.alternate).sort((x, y) => x.name.localeCompare(y.name)),
    active: w.active,
  };
}

export const SCHEDULING_LABELS = {
  FINITE: "Finite: only the hours on its calendar",
  INFINITE: "Infinite: no limit (e.g. a department or bench)",
} as const;

export const REASSIGN_LABELS = {
  MANUAL: "By hand: someone moves the work",
  AUTOMATIC: "Automatically: the scheduler may move the work",
} as const;

const withAlternates = { alternates: { select: { alternate: { select: { id: true, name: true, active: true } } } } } as const;

/** The alternates must be this company's other work centers; only active ones can be added. */
async function checkAlternates(ctx: Ctx, selfId: string | null, ids: string[] | undefined) {
  if (ids === undefined) return undefined;
  const unique = [...new Set(ids)];
  if (selfId && unique.includes(selfId)) throw new UserFacingError("A work center can't be its own alternate.");
  const db = tenantDb(ctx.companyId);
  const found = await db.workCenter.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, active: true } });
  if (found.length !== unique.length) throw new UserFacingError("Choose alternates from the list.");
  const current = selfId
    ? new Set((await db.workCenterAlternate.findMany({ where: { workCenterId: selfId } })).map((a) => a.alternateId))
    : new Set<string>();
  const newInactive = found.find((w) => !w.active && !current.has(w.id));
  if (newInactive) throw new UserFacingError(`${newInactive.name} is inactive, so it can't be an alternate.`);
  return unique;
}

type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

async function saveAlternates(tx: Tx, companyId: string, workCenterId: string, ids: string[]) {
  await tx.workCenterAlternate.deleteMany({ where: { companyId, workCenterId, alternateId: { notIn: ids } } });
  await tx.workCenterAlternate.createMany({
    data: ids.map((alternateId) => ({ companyId, workCenterId, alternateId })),
    skipDuplicates: true,
  });
}

/**
 * Where a job step on this work center may move: its active alternates (one direction: "Lathe 2 is an
 * alternate for Lathe 1" doesn't make Lathe 1 one for Lathe 2).
 */
export async function alternatesFor(ctx: Ctx, workCenterId: string) {
  requireRole(ctx, ...CAN_VIEW);
  const db = tenantDb(ctx.companyId);
  if (!(await db.workCenter.findFirst({ where: { id: workCenterId }, select: { id: true } }))) {
    throw new UserFacingError("Work center not found.");
  }
  const rows = await db.workCenterAlternate.findMany({
    where: { workCenterId, alternate: { active: true } },
    select: { alternate: { select: { id: true, name: true } } },
  });
  return rows.map((r) => r.alternate).sort((a, b) => a.name.localeCompare(b.name));
}

function duplicateName(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

const duplicateMessage = (e: unknown) =>
  JSON.stringify((e as Prisma.PrismaClientKnownRequestError).meta ?? {}).includes("code")
    ? "Another work center already has that barcode code."
    : "A work center with that name already exists.";

/** A free code made from the name (VF2, then VF2-2, VF2-3, ...). */
async function freeCode(tx: { workCenter: { findMany: (a: object) => Promise<{ code: string | null }[]> } }, companyId: string, name: string, exceptId?: string) {
  const base = codeFromName(name);
  const taken = new Set(
    (await tx.workCenter.findMany({ where: { companyId, code: { startsWith: base }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { code: true } })).map((w) => w.code),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export async function listWorkCenters(ctx: Ctx, opts: { includeInactive?: boolean } = {}) {
  requireRole(ctx, ...CAN_VIEW);
  const rows = await tenantDb(ctx.companyId).workCenter.findMany({
    where: opts.includeInactive ? {} : { active: true },
    include: withAlternates,
    orderBy: { name: "asc" },
  });
  return rows.map(toView);
}

export async function getWorkCenter(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_VIEW);
  const w = await tenantDb(ctx.companyId).workCenter.findFirst({ where: { id }, include: withAlternates });
  if (!w) throw new UserFacingError("Work center not found.");
  return toView(w);
}

export async function createWorkCenter(ctx: Ctx, input: WorkCenterInput) {
  requireRole(ctx, "ADMIN");
  const { alternateIds, rates: rateInput, ...data } = workCenterSchema.parse(input);
  const alternates = await checkAlternates(ctx, null, alternateIds);
  const rates = rateInput ? await parseWorkCenterRates(ctx, rateInput) : [];
  try {
    const id = await tenantDb(ctx.companyId).$transaction(async (tx) => {
      const code = data.code || (await freeCode(tx, ctx.companyId, data.name));
      const w = await tx.workCenter.create({ data: { ...data, code, companyId: ctx.companyId } });
      if (alternates?.length) await saveAlternates(tx, ctx.companyId, w.id, alternates);
      await saveWorkCenterRates(tx, ctx.companyId, w.id, rates);
      return w.id;
    });
    return await getWorkCenter(ctx, id);
  } catch (e) {
    if (duplicateName(e)) throw new UserFacingError(duplicateMessage(e));
    throw e;
  }
}

export async function updateWorkCenter(ctx: Ctx, id: string, input: WorkCenterInput) {
  requireRole(ctx, "ADMIN");
  const { alternateIds, rates: rateInput, ...data } = workCenterSchema.parse(input);
  await getWorkCenter(ctx, id);
  const alternates = await checkAlternates(ctx, id, alternateIds);
  const rates = rateInput ? await parseWorkCenterRates(ctx, rateInput) : [];
  try {
    await tenantDb(ctx.companyId).$transaction(async (tx) => {
      // Blank code = make one from the name; left out = keep.
      const code = data.code === "" ? await freeCode(tx, ctx.companyId, data.name, id) : data.code;
      await tx.workCenter.update({ where: { id, companyId: ctx.companyId }, data: { ...data, code } });
      if (alternates) await saveAlternates(tx, ctx.companyId, id, alternates);
      await saveWorkCenterRates(tx, ctx.companyId, id, rates);
    });
    return await getWorkCenter(ctx, id);
  } catch (e) {
    if (duplicateName(e)) throw new UserFacingError(duplicateMessage(e));
    throw e;
  }
}

export async function setWorkCenterActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  await getWorkCenter(ctx, id);
  await tenantDb(ctx.companyId).workCenter.update({ where: { id }, data: { active } });
}

/** One billing rate's price on this work center ("" = charge the Standard price). */
export async function setWorkCenterRate(ctx: Ctx, workCenterId: string, billingRateId: string, rate: string) {
  requireRole(ctx, "ADMIN");
  await getWorkCenter(ctx, workCenterId);
  const rates = await parseWorkCenterRates(ctx, { [billingRateId]: rate });
  await tenantDb(ctx.companyId).$transaction((tx) => saveWorkCenterRates(tx, ctx.companyId, workCenterId, rates));
}

/** Lets this work center's work move to another machine (one direction). */
export async function addWorkCenterAlternate(ctx: Ctx, workCenterId: string, alternateId: string) {
  requireRole(ctx, "ADMIN");
  await getWorkCenter(ctx, workCenterId);
  if (!alternateId) throw new UserFacingError("Choose a machine.");
  const [checked] = (await checkAlternates(ctx, workCenterId, [alternateId])) ?? [];
  await tenantDb(ctx.companyId).workCenterAlternate.createMany({
    data: [{ companyId: ctx.companyId, workCenterId, alternateId: checked }],
    skipDuplicates: true,
  });
}

export async function removeWorkCenterAlternate(ctx: Ctx, workCenterId: string, alternateId: string) {
  requireRole(ctx, "ADMIN");
  await getWorkCenter(ctx, workCenterId);
  await tenantDb(ctx.companyId).workCenterAlternate.deleteMany({ where: { workCenterId, alternateId } });
}
