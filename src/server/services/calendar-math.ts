/**
 * Hours available on a day, worked out without the database (hand-checked tests in
 * tests/unit/calendar.test.ts). Dates are calendar days stored as midnight UTC, like due dates.
 *
 * Which hours win, most specific first:
 *   1. the machine's own date (maintenance, an extra Saturday)
 *   2. the shop's date (holiday, shutdown, short day)
 *   3. the machine's own weekly hours
 *   4. the shop's weekly hours
 */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_LABELS: Record<Weekday, string> = {
  sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday",
};

/** Hours per weekday as exact decimal strings ("8", "7.5"). */
export type Week = Record<Weekday, string>;
export type DayChange = { hours: string; note: string | null };

export const DEFAULT_WEEK: Week = { sun: "0", mon: "8", tue: "8", wed: "8", thu: "8", fri: "8", sat: "0" };

export type HoursSource = "MACHINE_DAY" | "SHOP_DAY" | "MACHINE_WEEK" | "SHOP_WEEK";
export const SOURCE_LABELS: Record<HoursSource, string> = {
  MACHINE_DAY: "This machine's date",
  SHOP_DAY: "Shop holiday / special day",
  MACHINE_WEEK: "This machine's week",
  SHOP_WEEK: "Shop week",
};

/** "2026-12-25" for a date stored as midnight UTC. */
export const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function weekdayOf(d: Date): Weekday {
  return WEEKDAYS[d.getUTCDay()];
}

/** Every date from `from` to `to`, both included. */
export function datesBetween(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += 86_400_000) out.push(new Date(t));
  return out;
}

export function hoursOn(
  date: Date,
  cal: {
    shopWeek: Week;
    shopDays: Map<string, DayChange>;
    machineWeek?: Week | null;
    machineDays?: Map<string, DayChange>;
  },
): { hours: string; source: HoursSource; note: string | null } {
  const key = ymd(date);
  const machineDay = cal.machineDays?.get(key);
  if (machineDay) return { hours: machineDay.hours, source: "MACHINE_DAY", note: machineDay.note };
  const shopDay = cal.shopDays.get(key);
  if (shopDay) return { hours: shopDay.hours, source: "SHOP_DAY", note: shopDay.note };
  const wd = weekdayOf(date);
  if (cal.machineWeek) return { hours: cal.machineWeek[wd], source: "MACHINE_WEEK", note: null };
  return { hours: cal.shopWeek[wd], source: "SHOP_WEEK", note: null };
}
