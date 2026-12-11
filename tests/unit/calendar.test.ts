import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createWorkCenter, getWorkCenter, updateWorkCenter } from "@/server/services/work-centers";
import {
  availability, getShopCalendar, getWorkCenterCalendar, removeShopDay, removeWorkCenterDay, setShopDays, setShopWeek,
  setWorkCenterDays, setWorkCenterWeek,
} from "@/server/services/calendar";
import { DEFAULT_WEEK, datesBetween, hoursOn, ymd, type DayChange } from "@/server/services/calendar-math";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const week = { sun: "0", mon: "10", tue: "10", wed: "10", thu: "10", fri: "0", sat: "0" }; // four tens
const fullWeek = (h: string) => ({ sun: h, mon: h, tue: h, wed: h, thu: h, fri: h, sat: h });

describe("which hours win (no database, hand-checked)", () => {
  // 2026-12-21 is a Monday; 2026-12-25 a Friday; 2026-12-26 a Saturday.
  const shopDays = new Map<string, DayChange>([["2026-12-25", { hours: "0", note: "Christmas" }]]);
  const machineDays = new Map<string, DayChange>([["2026-12-26", { hours: "6", note: "Catch-up Saturday" }]]);

  it("uses the shop week, then the machine's week, then shop dates, then machine dates", () => {
    expect(hoursOn(d("2026-12-21"), { shopWeek: DEFAULT_WEEK, shopDays })).toEqual({ hours: "8", source: "SHOP_WEEK", note: null });
    expect(hoursOn(d("2026-12-21"), { shopWeek: DEFAULT_WEEK, shopDays, machineWeek: week })).toEqual({ hours: "10", source: "MACHINE_WEEK", note: null });
    // A shop holiday beats the machine's own week…
    expect(hoursOn(d("2026-12-25"), { shopWeek: DEFAULT_WEEK, shopDays, machineWeek: fullWeek("20") })).toEqual({
      hours: "0", source: "SHOP_DAY", note: "Christmas",
    });
    // …and the machine's own date beats everything.
    const busy = new Map(machineDays).set("2026-12-25", { hours: "4", note: "Rush job" });
    expect(hoursOn(d("2026-12-25"), { shopWeek: DEFAULT_WEEK, shopDays, machineDays: busy }).hours).toBe("4");
    expect(hoursOn(d("2026-12-26"), { shopWeek: DEFAULT_WEEK, shopDays, machineDays })).toEqual({
      hours: "6", source: "MACHINE_DAY", note: "Catch-up Saturday",
    });
    expect(hoursOn(d("2026-12-27"), { shopWeek: DEFAULT_WEEK, shopDays }).hours).toBe("0"); // Sunday
  });

  it("lists every date in a range, both ends included", () => {
    expect(datesBetween(d("2026-12-30"), d("2027-01-02")).map(ymd)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});

describe("shop calendar", () => {
  it("starts at Mon–Fri 8 hours; saves a new week, holidays and ranges", async () => {
    const ctx = await makeCompany();
    let cal = await getShopCalendar(ctx, d("2026-12-01"));
    expect(cal.week).toEqual(DEFAULT_WEEK);
    expect(cal.weeklyHours).toBe("40");
    await setShopWeek(ctx, { ...week, fri: "7.5" });
    cal = await getShopCalendar(ctx, d("2026-12-01"));
    expect(cal.week.mon).toBe("10");
    expect(cal.weeklyHours).toBe("47.5");

    expect(await setShopDays(ctx, { from: "2026-12-24", to: "2026-12-26", hours: "0", note: "Holiday shutdown" })).toBe(3);
    expect(await setShopDays(ctx, { from: "2026-12-24", hours: "4", note: "Half day" })).toBe(1); // changes one
    cal = await getShopCalendar(ctx, d("2026-12-01"));
    expect(cal.days.map((x) => [ymd(x.date), x.hours, x.note])).toEqual([
      ["2026-12-24", "4", "Half day"], ["2026-12-25", "0", "Holiday shutdown"], ["2026-12-26", "0", "Holiday shutdown"],
    ]);
    // Only dates from the given day on are listed.
    expect((await getShopCalendar(ctx, d("2026-12-26"))).days).toHaveLength(1);
    await removeShopDay(ctx, cal.days[2].id);

    const days = await availability(ctx, { from: d("2026-12-21"), days: 7 });
    expect(days.map((x) => [ymd(x.date), x.hours, x.source])).toEqual([
      ["2026-12-21", "10", "SHOP_WEEK"], ["2026-12-22", "10", "SHOP_WEEK"], ["2026-12-23", "10", "SHOP_WEEK"],
      ["2026-12-24", "4", "SHOP_DAY"], ["2026-12-25", "0", "SHOP_DAY"], ["2026-12-26", "0", "SHOP_WEEK"],
      ["2026-12-27", "0", "SHOP_WEEK"],
    ]);
  });

  it("refuses bad input and non-Admins", async () => {
    const ctx = await makeCompany();
    await expect(setShopWeek(ctx, { ...week, mon: "25" })).rejects.toThrow();
    await expect(setShopDays(ctx, { from: "2026-12-26", to: "2026-12-24", hours: "0" })).rejects.toThrow("before the start");
    await expect(setShopDays(ctx, { from: "2026-01-01", to: "2026-12-31", hours: "0" })).rejects.toThrow("at most 62 days");
    const office = { ...ctx, role: "OFFICE" as const };
    await expect(setShopWeek(office, week)).rejects.toThrow(ForbiddenError);
    await expect(setShopDays(office, { from: "2026-12-24", hours: "0" })).rejects.toThrow(ForbiddenError);
    await getShopCalendar(office, d("2026-12-01")); // Office can look
    await expect(getShopCalendar({ ...ctx, role: "SHOP_FLOOR" }, d("2026-12-01"))).rejects.toThrow(ForbiddenError);
  });
});

describe("a work center's own hours and scheduling mode", () => {
  it("uses the shop calendar until given its own week or dates; finite by default", async () => {
    const ctx = await makeCompany();
    const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
    expect(mill.scheduling).toBe("FINITE");
    await updateWorkCenter(ctx, mill.id, { name: "Mill", hourlyRate: "95", scheduling: "INFINITE" });
    expect((await getWorkCenter(ctx, mill.id)).scheduling).toBe("INFINITE");

    await setShopDays(ctx, { from: "2026-12-25", hours: "0", note: "Christmas" });
    let cal = await getWorkCenterCalendar(ctx, mill.id, d("2026-12-01"));
    expect(cal.ownWeek).toBeNull();
    await setWorkCenterWeek(ctx, mill.id, fullWeek("20")); // runs two shifts, seven days
    await setWorkCenterDays(ctx, mill.id, { from: "2026-12-22", hours: "0", note: "Spindle rebuild" });
    cal = await getWorkCenterCalendar(ctx, mill.id, d("2026-12-01"));
    expect(cal.ownWeek?.sat).toBe("20");
    expect(cal.days.map((x) => [ymd(x.date), x.note])).toEqual([["2026-12-22", "Spindle rebuild"]]);

    const days = await availability(ctx, { from: d("2026-12-21"), days: 6, workCenterId: mill.id });
    expect(days.map((x) => [ymd(x.date), x.hours, x.source])).toEqual([
      ["2026-12-21", "20", "MACHINE_WEEK"], ["2026-12-22", "0", "MACHINE_DAY"], ["2026-12-23", "20", "MACHINE_WEEK"],
      ["2026-12-24", "20", "MACHINE_WEEK"], ["2026-12-25", "0", "SHOP_DAY"], ["2026-12-26", "20", "MACHINE_WEEK"],
    ]);
    // Other machines still follow the shop.
    const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80" });
    expect((await availability(ctx, { from: d("2026-12-21"), days: 1, workCenterId: lathe.id }))[0]).toMatchObject({ hours: "8", source: "SHOP_WEEK" });

    // Back on the shop's week; its own date can be removed.
    await setWorkCenterWeek(ctx, mill.id, null);
    expect(await removeWorkCenterDay(ctx, cal.days[0].id)).toBe(mill.id);
    expect((await availability(ctx, { from: d("2026-12-22"), days: 1, workCenterId: mill.id }))[0]).toMatchObject({ hours: "8", source: "SHOP_WEEK" });
  });
});

describe("tenant isolation for calendars", () => {
  it("one company's calendar never shows in another's, and its machines can't be changed", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const millA = await createWorkCenter(a, { name: "Mill", hourlyRate: "95" });
    await setShopWeek(a, week);
    await setShopDays(a, { from: "2026-12-25", hours: "0", note: "A's holiday" });
    await setWorkCenterDays(a, millA.id, { from: "2026-12-22", hours: "0" });
    const calB = await getShopCalendar(b, d("2026-12-01"));
    expect(calB.week).toEqual(DEFAULT_WEEK);
    expect(calB.days).toEqual([]);
    const aDay = (await getShopCalendar(a, d("2026-12-01"))).days[0];
    const aMachineDay = (await getWorkCenterCalendar(a, millA.id, d("2026-12-01"))).days[0];
    await expect(removeShopDay(b, aDay.id)).rejects.toThrow("not on the calendar");
    await expect(removeWorkCenterDay(b, aMachineDay.id)).rejects.toThrow("not on this work center");
    await expect(setWorkCenterWeek(b, millA.id, week)).rejects.toThrow("not found");
    await expect(setWorkCenterDays(b, millA.id, { from: "2026-12-23", hours: "0" })).rejects.toThrow("not found");
    await expect(availability(b, { from: d("2026-12-21"), days: 3, workCenterId: millA.id })).rejects.toThrow("not found");
    // The database refuses a machine day pointing at another company's machine.
    await expect(
      db.workCenterDay.create({ data: { companyId: b.companyId, workCenterId: millA.id, date: d("2026-12-24"), hours: "0" } }),
    ).rejects.toThrow();
  });
});
