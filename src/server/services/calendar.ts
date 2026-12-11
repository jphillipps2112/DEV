import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { sumDecimalStrings } from "@/lib/decimal-string";
import { dateField, decimalField, optionalDateField, optionalText } from "./validation";
import {
  DEFAULT_WEEK, WEEKDAYS, datesBetween, hoursOn, ymd, type DayChange, type HoursSource, type Week,
} from "./calendar-math";

/**
 * When the shop and each work center are available: the shop calendar (usual hours per weekday,
 * holidays and special days) and, per work center, its own weekly hours and dates when they differ.
 * Admin changes; Office views. The scheduler will read `availability`.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_VIEW = ["ADMIN", "OFFICE"] as const;

const hoursField = (day: string) => decimalField(`${day} hours`, { places: 2, max: 24, allowBlankAsZero: true });

export const weekSchema = z.object(
  Object.fromEntries(WEEKDAYS.map((d) => [d, hoursField(d)])) as Record<(typeof WEEKDAYS)[number], ReturnType<typeof hoursField>>,
);

const MAX_RANGE_DAYS = 62;

export const dayChangeSchema = z
  .object({
    from: dateField("date"),
    to: optionalDateField("end date"),
    hours: decimalField("hours", { places: 2, max: 24, allowBlankAsZero: true }),
    note: optionalText(200),
  })
  .superRefine((d, ctx) => {
    if (d.to && d.to < d.from) ctx.addIssue({ code: "custom", path: ["to"], message: "The end date is before the start date." });
    if (d.to && (d.to.getTime() - d.from.getTime()) / 86_400_000 + 1 > MAX_RANGE_DAYS) {
      ctx.addIssue({ code: "custom", path: ["to"], message: `Enter at most ${MAX_RANGE_DAYS} days at a time.` });
    }
  });

const weekOf = (row: Record<(typeof WEEKDAYS)[number], Prisma.Decimal>): Week =>
  Object.fromEntries(WEEKDAYS.map((d) => [d, row[d].toString()])) as Week;

const totalOf = (w: Week) => sumDecimalStrings(WEEKDAYS.map((d) => w[d]));

async function shopWeek(ctx: Ctx): Promise<Week> {
  const row = await tenantDb(ctx.companyId).shopCalendar.findFirst();
  return row ? weekOf(row) : DEFAULT_WEEK;
}

async function getWorkCenterOrThrow(ctx: Ctx, workCenterId: string) {
  const w = await tenantDb(ctx.companyId).workCenter.findFirst({ where: { id: workCenterId } });
  if (!w) throw new UserFacingError("Work center not found.");
  return w;
}

// ---------- the shop calendar ----------

/** The shop's usual week and its holidays / special days from `from` on. */
export async function getShopCalendar(ctx: Ctx, from: Date) {
  requireRole(ctx, ...CAN_VIEW);
  const [week, days] = await Promise.all([
    shopWeek(ctx),
    tenantDb(ctx.companyId).shopDay.findMany({ where: { date: { gte: from } }, orderBy: { date: "asc" } }),
  ]);
  return {
    week,
    weeklyHours: totalOf(week),
    days: days.map((d) => ({ id: d.id, date: d.date, hours: d.hours.toString(), note: d.note })),
  };
}

export async function setShopWeek(ctx: Ctx, input: z.input<typeof weekSchema>) {
  requireRole(ctx, "ADMIN");
  const data = weekSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  await db.$transaction(async (tx) => {
    const existing = await tx.shopCalendar.findFirst({ where: { companyId: ctx.companyId } });
    if (existing) await tx.shopCalendar.update({ where: { id: existing.id, companyId: ctx.companyId }, data });
    else await tx.shopCalendar.create({ data: { ...data, companyId: ctx.companyId } });
  });
}

/** Adds (or changes) one date or a range: holiday, shutdown, short day. Returns how many dates were set. */
export async function setShopDays(ctx: Ctx, input: z.input<typeof dayChangeSchema>) {
  requireRole(ctx, "ADMIN");
  const d = dayChangeSchema.parse(input);
  const dates = datesBetween(d.from, d.to ?? d.from);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    for (const date of dates) {
      const existing = await tx.shopDay.findFirst({ where: { companyId: ctx.companyId, date } });
      const data = { hours: d.hours, note: d.note };
      if (existing) await tx.shopDay.update({ where: { id: existing.id, companyId: ctx.companyId }, data });
      else await tx.shopDay.create({ data: { ...data, companyId: ctx.companyId, date } });
    }
  });
  return dates.length;
}

export async function removeShopDay(ctx: Ctx, id: string) {
  requireRole(ctx, "ADMIN");
  const db = tenantDb(ctx.companyId);
  if (!(await db.shopDay.findFirst({ where: { id } }))) throw new UserFacingError("That date is not on the calendar.");
  await db.shopDay.delete({ where: { id, companyId: ctx.companyId } });
}

// ---------- a work center's own hours ----------

/** A work center's own week (null = uses the shop's) and its own dates from `from` on. */
export async function getWorkCenterCalendar(ctx: Ctx, workCenterId: string, from: Date) {
  requireRole(ctx, ...CAN_VIEW);
  await getWorkCenterOrThrow(ctx, workCenterId);
  const db = tenantDb(ctx.companyId);
  const [own, days, shop] = await Promise.all([
    db.workCenterWeek.findFirst({ where: { workCenterId } }),
    db.workCenterDay.findMany({ where: { workCenterId, date: { gte: from } }, orderBy: { date: "asc" } }),
    shopWeek(ctx),
  ]);
  return {
    ownWeek: own ? weekOf(own) : null,
    shopWeek: shop,
    days: days.map((d) => ({ id: d.id, date: d.date, hours: d.hours.toString(), note: d.note })),
  };
}

/** Gives the work center its own weekly hours, or (null) puts it back on the shop calendar's. */
export async function setWorkCenterWeek(ctx: Ctx, workCenterId: string, input: z.input<typeof weekSchema> | null) {
  requireRole(ctx, "ADMIN");
  await getWorkCenterOrThrow(ctx, workCenterId);
  const data = input ? weekSchema.parse(input) : null;
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    const existing = await tx.workCenterWeek.findFirst({ where: { companyId: ctx.companyId, workCenterId } });
    if (!data) {
      if (existing) await tx.workCenterWeek.delete({ where: { id: existing.id, companyId: ctx.companyId } });
    } else if (existing) {
      await tx.workCenterWeek.update({ where: { id: existing.id, companyId: ctx.companyId }, data });
    } else {
      await tx.workCenterWeek.create({ data: { ...data, companyId: ctx.companyId, workCenterId } });
    }
  });
}

export async function setWorkCenterDays(ctx: Ctx, workCenterId: string, input: z.input<typeof dayChangeSchema>) {
  requireRole(ctx, "ADMIN");
  await getWorkCenterOrThrow(ctx, workCenterId);
  const d = dayChangeSchema.parse(input);
  const dates = datesBetween(d.from, d.to ?? d.from);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    for (const date of dates) {
      const existing = await tx.workCenterDay.findFirst({ where: { companyId: ctx.companyId, workCenterId, date } });
      const data = { hours: d.hours, note: d.note };
      if (existing) await tx.workCenterDay.update({ where: { id: existing.id, companyId: ctx.companyId }, data });
      else await tx.workCenterDay.create({ data: { ...data, companyId: ctx.companyId, workCenterId, date } });
    }
  });
  return dates.length;
}

export async function removeWorkCenterDay(ctx: Ctx, id: string) {
  requireRole(ctx, "ADMIN");
  const db = tenantDb(ctx.companyId);
  const row = await db.workCenterDay.findFirst({ where: { id } });
  if (!row) throw new UserFacingError("That date is not on this work center's calendar.");
  await db.workCenterDay.delete({ where: { id, companyId: ctx.companyId } });
  return row.workCenterId;
}

// ---------- availability ----------

export type AvailabilityDay = { date: Date; hours: string; source: HoursSource; note: string | null };

/**
 * Hours available on each date from `from` for `days` days: for the shop (no work center) or for one
 * work center, following the order in calendar-math.ts.
 */
export async function availability(ctx: Ctx, opts: { from: Date; days: number; workCenterId?: string }): Promise<AvailabilityDay[]> {
  requireRole(ctx, ...CAN_VIEW);
  if (opts.days < 1 || opts.days > 366) throw new UserFacingError("Choose between 1 and 366 days.");
  const to = new Date(opts.from.getTime() + (opts.days - 1) * 86_400_000);
  const db = tenantDb(ctx.companyId);
  const range = { gte: opts.from, lte: to };
  const toMap = (rows: { date: Date; hours: Prisma.Decimal; note: string | null }[]) =>
    new Map<string, DayChange>(rows.map((r) => [ymd(r.date), { hours: r.hours.toString(), note: r.note }]));
  const [week, shopDays] = await Promise.all([shopWeek(ctx), db.shopDay.findMany({ where: { date: range } })]);
  let machineWeek: Week | null = null;
  let machineDays = new Map<string, DayChange>();
  if (opts.workCenterId) {
    await getWorkCenterOrThrow(ctx, opts.workCenterId);
    const [own, days] = await Promise.all([
      db.workCenterWeek.findFirst({ where: { workCenterId: opts.workCenterId } }),
      db.workCenterDay.findMany({ where: { workCenterId: opts.workCenterId, date: range } }),
    ]);
    machineWeek = own ? weekOf(own) : null;
    machineDays = toMap(days);
  }
  const cal = { shopWeek: week, shopDays: toMap(shopDays), machineWeek, machineDays };
  return datesBetween(opts.from, to).map((date) => ({ date, ...hoursOn(date, cal) }));
}
