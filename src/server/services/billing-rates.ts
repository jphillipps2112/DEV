import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField } from "./validation";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
type Db = ReturnType<typeof tenantDb>;
type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];
const priceField = decimalField("a rate", { places: 2, max: 100000 });

// Office quotes with the rates, so it can see them; only Admins change them.
const CAN_VIEW = ["ADMIN", "OFFICE"] as const;
const STANDARD_NAME = "Standard";

export type BillingRateView = { id: string; name: string; isStandard: boolean; active: boolean };

export const billingRateSchema = z.object({
  name: z.string().trim().min(1, { error: "Name is required." }).max(50, { error: "Must be 50 characters or fewer." }),
});

function duplicate(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Makes sure the company has its Standard rate (set up the first time it's needed). */
async function ensureStandard(db: Db | Tx, companyId: string) {
  if ((await db.billingRate.count({ where: { companyId, isStandard: true } })) > 0) return;
  // Unique name per company: two first visits at once can't both create it.
  await db.billingRate.createMany({
    data: [{ companyId, name: STANDARD_NAME, isStandard: true, sortOrder: 0 }],
    skipDuplicates: true,
  });
  // A rate someone already called "Standard" becomes the standard one.
  if ((await db.billingRate.count({ where: { companyId, isStandard: true } })) === 0) {
    await db.billingRate.updateMany({ where: { companyId, name: STANDARD_NAME }, data: { isStandard: true } });
  }
}

const order = [{ isStandard: "desc" as const }, { sortOrder: "asc" as const }, { name: "asc" as const }];

/** The company's billing rate names, Standard first. */
export async function listBillingRates(ctx: Ctx, opts: { includeInactive?: boolean } = {}): Promise<BillingRateView[]> {
  requireRole(ctx, ...CAN_VIEW);
  const db = tenantDb(ctx.companyId);
  await ensureStandard(db, ctx.companyId);
  const rows = await db.billingRate.findMany({ where: opts.includeInactive ? {} : { active: true }, orderBy: order });
  return rows.map((r) => ({ id: r.id, name: r.name, isStandard: r.isStandard, active: r.active }));
}

/** Adds a rate; with `amount`, every active work center gets that price for it straight away. */
export async function createBillingRate(ctx: Ctx, input: z.input<typeof billingRateSchema> & { amount?: string }) {
  requireRole(ctx, "ADMIN");
  const data = billingRateSchema.parse(input);
  const amount = input.amount?.trim() ? parseAmount(input.amount) : null;
  const db = tenantDb(ctx.companyId);
  await ensureStandard(db, ctx.companyId);
  const last = await db.billingRate.aggregate({ _max: { sortOrder: true } });
  try {
    return await db.$transaction(async (tx) => {
      const rate = await tx.billingRate.create({
        data: { companyId: ctx.companyId, name: data.name, sortOrder: (last._max.sortOrder ?? 0) + 1 },
      });
      const count = amount ? await priceEverywhere(tx, ctx.companyId, rate.id, amount) : 0;
      return { id: rate.id, count };
    });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A billing rate with that name already exists.");
    throw e;
  }
}

function parseAmount(raw: string) {
  const parsed = priceField.safeParse(raw.trim());
  if (!parsed.success) throw new UserFacingError("Enter the rate as a dollar amount like 140 or 140.50.");
  return parsed.data;
}

async function priceEverywhere(tx: Tx, companyId: string, billingRateId: string, amount: string) {
  const centers = await tx.workCenter.findMany({ where: { companyId, active: true }, select: { id: true } });
  for (const w of centers) {
    await tx.workCenterRate.upsert({
      where: { companyId_workCenterId_billingRateId: { companyId, workCenterId: w.id, billingRateId } },
      create: { companyId, workCenterId: w.id, billingRateId, rate: amount },
      update: { rate: amount },
    });
  }
  return centers.length;
}

/**
 * Sets one price for a rate on every active work center (overwriting their prices for it); single machines can
 * be changed afterwards on their own pages. Not for the Standard rate: that is each machine's own hourly rate.
 */
export async function setRateOnAllWorkCenters(ctx: Ctx, id: string, amount: string) {
  requireRole(ctx, "ADMIN");
  const price = parseAmount(amount);
  const db = tenantDb(ctx.companyId);
  const r = await db.billingRate.findFirst({ where: { id } });
  if (!r) throw new UserFacingError("Billing rate not found.");
  if (r.isStandard) throw new UserFacingError(`${r.name} is each work center's own hourly rate; change it on each work center.`);
  return db.$transaction((tx) => priceEverywhere(tx, ctx.companyId, id, price));
}

export async function renameBillingRate(ctx: Ctx, id: string, input: z.input<typeof billingRateSchema>) {
  requireRole(ctx, "ADMIN");
  const data = billingRateSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  if (!(await db.billingRate.findFirst({ where: { id } }))) throw new UserFacingError("Billing rate not found.");
  try {
    await db.billingRate.update({ where: { id }, data: { name: data.name } });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError("A billing rate with that name already exists.");
    throw e;
  }
}

/** Rates that are no longer used can't be picked on quotes; quotes that already use one keep it. */
export async function setBillingRateActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, "ADMIN");
  const db = tenantDb(ctx.companyId);
  const r = await db.billingRate.findFirst({ where: { id } });
  if (!r) throw new UserFacingError("Billing rate not found.");
  if (!active && r.isStandard) throw new UserFacingError(`${r.name} is the standard rate; every work center has it, so it stays.`);
  await db.billingRate.update({ where: { id }, data: { active } });
}

/** Every active work center's price for every rate (blank = falls back to the standard price). */
export async function billingRateGrid(ctx: Ctx) {
  const rates = await listBillingRates(ctx);
  const db = tenantDb(ctx.companyId);
  const [centers, prices] = await Promise.all([
    db.workCenter.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, hourlyRate: true } }),
    db.workCenterRate.findMany({ select: { workCenterId: true, billingRateId: true, rate: true } }),
  ]);
  const byKey = new Map(prices.map((p) => [`${p.workCenterId}|${p.billingRateId}`, p.rate.toFixed(2)]));
  return {
    rates,
    rows: centers.map((w) => ({
      id: w.id,
      name: w.name,
      prices: rates.map((r) => (r.isStandard ? w.hourlyRate.toFixed(2) : byKey.get(`${w.id}|${r.id}`) ?? null)),
    })),
  };
}

// ---------- prices on one work center ----------

/** One work center's price for each rate; `rate` null = uses the standard price. */
export async function workCenterRates(ctx: Ctx, workCenterId: string) {
  const rates = await listBillingRates(ctx, { includeInactive: true });
  const prices = await tenantDb(ctx.companyId).workCenterRate.findMany({ where: { workCenterId } });
  const byRate = new Map(prices.map((p) => [p.billingRateId, p.rate.toFixed(2)]));
  return rates
    .filter((r) => !r.isStandard && (r.active || byRate.has(r.id)))
    .map((r) => ({ ...r, rate: byRate.get(r.id) ?? null }));
}


/** Checks a work center's prices per rate id; blank = use the standard price. */
export async function parseWorkCenterRates(ctx: Ctx, input: Record<string, string>) {
  const db = tenantDb(ctx.companyId);
  const ids = Object.keys(input);
  const found = ids.length ? await db.billingRate.findMany({ where: { id: { in: ids } } }) : [];
  const byId = new Map(found.map((r) => [r.id, r]));
  const out: { billingRateId: string; rate: string | null }[] = [];
  for (const [id, raw] of Object.entries(input)) {
    const r = byId.get(id);
    if (!r) throw new UserFacingError("That billing rate no longer exists. Reload the page.");
    if (r.isStandard) continue; // the standard price is the work center's hourly rate
    const v = raw.trim();
    if (!v) {
      out.push({ billingRateId: id, rate: null });
      continue;
    }
    const parsed = priceField.safeParse(v);
    if (!parsed.success) throw new UserFacingError(`${r.name}: enter a dollar amount like 95 or 95.50.`);
    out.push({ billingRateId: id, rate: parsed.data });
  }
  return out;
}

export async function saveWorkCenterRates(tx: Tx, companyId: string, workCenterId: string, rates: { billingRateId: string; rate: string | null }[]) {
  for (const r of rates) {
    if (r.rate === null) {
      await tx.workCenterRate.deleteMany({ where: { companyId, workCenterId, billingRateId: r.billingRateId } });
    } else {
      await tx.workCenterRate.upsert({
        where: { companyId_workCenterId_billingRateId: { companyId, workCenterId, billingRateId: r.billingRateId } },
        create: { companyId, workCenterId, billingRateId: r.billingRateId, rate: r.rate },
        update: { rate: r.rate },
      });
    }
  }
}

// ---------- used by quoting ----------

/**
 * The price per hour of a work center at a billing rate: its own price for that rate, else its standard
 * price (the work center's hourly rate). `billingRateId` null = the standard rate.
 */
export async function hourlyRateFor(db: Db | Tx, companyId: string, workCenter: { id: string; hourlyRate: Prisma.Decimal }, billingRateId: string | null) {
  if (!billingRateId) return workCenter.hourlyRate;
  const p = await db.workCenterRate.findFirst({ where: { companyId, workCenterId: workCenter.id, billingRateId } });
  return p?.rate ?? workCenter.hourlyRate;
}

/** A rate chosen on a quote or line: must be this company's; a rate no longer used only if it's already there. */
export async function checkPickedRate(db: Db | Tx, id: string | null, current: string | null) {
  if (!id) return null;
  const r = await db.billingRate.findFirst({ where: { id } });
  if (!r) throw new UserFacingError("Choose a billing rate from the list.");
  if (!r.active && id !== current) throw new UserFacingError(`${r.name} is no longer used. Choose another rate.`);
  return r.id;
}
