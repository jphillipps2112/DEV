import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { addMember, removeMember } from "@/server/services/members";
import { alternatesFor, createWorkCenter, getWorkCenter, listWorkCenters, setWorkCenterActive, updateWorkCenter } from "@/server/services/work-centers";
import {
  createEmployee, createRateClass, getEmployee,
  getLaborBurden, identifyEmployee, isQualified, linkableLogins, listEmployees, listRateClasses,
  setEmployeeActive, setLaborBurden, setRateClassActive, updateEmployee, updateRateClass,
} from "@/server/services/employees";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const mill = await createWorkCenter(ctx, { name: "VF-2", hourlyRate: "95", machineRate: "40" });
  const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "85" });
  return { ctx, mill, lathe };
}

describe("employees", () => {
  it("are added with a badge number, pay rate, PIN and the work centers they may run", async () => {
    const { ctx, mill, lathe } = await shop();
    const e = await createEmployee(ctx, {
      number: "104", name: "Maria Lopez", payRate: "$28.50", pin: "4321", workCenterIds: [mill.id],
    });
    expect(e).toMatchObject({ number: "104", name: "Maria Lopez", payRate: "28.50", hasPin: true, login: null });
    expect(e.workCenters.map((w) => w.name)).toEqual(["VF-2"]);
    expect(await isQualified(ctx.companyId, e.id, mill.id)).toBe(true);
    expect(await isQualified(ctx.companyId, e.id, lathe.id)).toBe(false);

    // The PIN is stored hashed, never as typed
    const row = await db.employee.findUniqueOrThrow({ where: { id: e.id } });
    expect(row.pinHash).not.toContain("4321");
    expect(await identifyEmployee(ctx.companyId, " 104 ", "4321")).toMatchObject({ name: "Maria Lopez" });
    expect(await identifyEmployee(ctx.companyId, "104", "1111")).toBeNull();
    expect(await identifyEmployee(ctx.companyId, "104", undefined)).toBeNull();
    expect(await identifyEmployee(ctx.companyId, "999", "4321")).toBeNull();

    // Change: both work centers, PIN kept when left blank, then removed
    const u = await updateEmployee(ctx, e.id, {
      number: "104", name: "Maria Lopez", payRate: "30", workCenterIds: [mill.id, lathe.id],
    });
    expect(u.payRate).toBe("30.00");
    expect(u.hasPin).toBe(true);
    expect(u.workCenters.map((w) => w.name)).toEqual(["Lathe", "VF-2"]);
    expect((await listEmployees(ctx, { workCenterId: lathe.id })).map((x) => x.name)).toEqual(["Maria Lopez"]);
    const cleared = await updateEmployee(ctx, e.id, { number: "104", name: "Maria Lopez", clearPin: "on" });
    expect(cleared.hasPin).toBe(false);
    expect(cleared.workCenters).toHaveLength(0);
    expect(await identifyEmployee(ctx.companyId, "104", undefined)).toMatchObject({ name: "Maria Lopez" });

    // Inactive employees can't be found at the tablet and drop off the list
    await setEmployeeActive(ctx, e.id, false);
    expect(await identifyEmployee(ctx.companyId, "104", undefined)).toBeNull();
    expect(await listEmployees(ctx)).toHaveLength(0);
    expect(await listEmployees(ctx, { includeInactive: true })).toHaveLength(1);
  });

  it("checks badge numbers, PINs and pay rates", async () => {
    const { ctx } = await shop();
    await createEmployee(ctx, { number: "1", name: "Ann" });
    await expect(createEmployee(ctx, { number: "1", name: "Bob" })).rejects.toThrow("already has that badge number");
    await expect(createEmployee(ctx, { number: "2", name: "Bob", pin: "12" })).rejects.toThrow("4 to 8 digits");
    await expect(createEmployee(ctx, { number: "2", name: "Bob", pin: "12ab" })).rejects.toThrow("4 to 8 digits");
    await expect(createEmployee(ctx, { number: "2", name: "Bob", payRate: "-5" })).rejects.toThrow("pay rate");
    await expect(createEmployee(ctx, { number: "2", name: "Bob", payRate: "12.345" })).rejects.toThrow("pay rate");
    await expect(createEmployee(ctx, { number: "", name: "Bob" })).rejects.toThrow("badge");
    const b = await createEmployee(ctx, { number: "2", name: "Bob" });
    expect(b.payRate).toBeNull();
    expect(b.hasPin).toBe(false);
  });

  it("only Admins see pay; Office sees the rest; Shop Floor sees nothing; only Admins change", async () => {
    const { ctx, mill } = await shop();
    const e = await createEmployee(ctx, { number: "7", name: "Sam", payRate: "25", workCenterIds: [mill.id] });
    const office = { ...ctx, role: "OFFICE" as const };
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    const seen = await getEmployee(office, e.id);
    expect(seen.payRate).toBeNull();
    expect(seen.workCenters).toHaveLength(1);
    expect((await listEmployees(office))[0].payRate).toBeNull();
    await expect(listEmployees(floor)).rejects.toThrow(ForbiddenError);
    await expect(createEmployee(office, { number: "8", name: "X" })).rejects.toThrow(ForbiddenError);
    await expect(updateEmployee(office, e.id, { number: "7", name: "Sam", payRate: "99" })).rejects.toThrow(ForbiddenError);
    await expect(setEmployeeActive(office, e.id, false)).rejects.toThrow(ForbiddenError);
    await expect(getLaborBurden(office)).rejects.toThrow(ForbiddenError);
    await expect(createRateClass(office, { name: "Holiday", multiplier: "2" })).rejects.toThrow(ForbiddenError);
  });

  it("can be linked to one login; removing the user keeps the employee", async () => {
    const { ctx } = await shop();
    const m = await addMember(ctx, { name: "Sam", email: `sam${Date.now()}@example.com`, role: "SHOP_FLOOR", password: "sam password 1" });
    expect((await linkableLogins(ctx)).map((l) => l.value)).toContain(m.id);
    const e = await createEmployee(ctx, { number: "7", name: "Sam", membershipId: m.id });
    expect(e.login).toMatch(/^Sam \(/);
    expect((await linkableLogins(ctx)).map((l) => l.value)).not.toContain(m.id);
    expect((await linkableLogins(ctx, e.id)).map((l) => l.value)).toContain(m.id);
    await expect(createEmployee(ctx, { number: "8", name: "Other", membershipId: m.id })).rejects.toThrow("already linked");
    await removeMember(ctx, m.id);
    const after = await getEmployee(ctx, e.id);
    expect(after.login).toBeNull();
    expect(after.name).toBe("Sam");
  });
});

describe("pay classes and burden", () => {
  it("start as Regular ×1, Overtime ×1.5, Double time ×2 and can be changed", async () => {
    const { ctx } = await shop();
    const classes = await listRateClasses(ctx);
    expect(classes.map((c) => [c.name, c.multiplier])).toEqual([["Regular", "1"], ["Overtime", "1.5"], ["Double time", "2"]]);
    expect(await listRateClasses(ctx)).toHaveLength(3); // set up once only
    await createRateClass(ctx, { name: "Holiday", multiplier: "2.5" });
    await expect(createRateClass(ctx, { name: "Holiday", multiplier: "3" })).rejects.toThrow("already exists");
    await expect(createRateClass(ctx, { name: "Zero", multiplier: "0" })).rejects.toThrow("more than 0");
    const ot = classes[1];
    await updateRateClass(ctx, ot.id, { name: "Overtime", multiplier: "1.75" });
    await setRateClassActive(ctx, classes[2].id, false);
    expect((await listRateClasses(ctx)).map((c) => `${c.name} ${c.multiplier}`)).toEqual(["Regular 1", "Overtime 1.75", "Holiday 2.5"]);
    expect(await listRateClasses(ctx, { includeInactive: true })).toHaveLength(4);

    expect(await getLaborBurden(ctx)).toBe("0");
    await setLaborBurden(ctx, { laborBurdenPercent: "32.5" });
    expect(await getLaborBurden(ctx)).toBe("32.5");
    await expect(setLaborBurden(ctx, { laborBurdenPercent: "abc" })).rejects.toThrow("burden");
  });

  it("can't all be switched off", async () => {
    const { ctx } = await shop();
    const classes = await listRateClasses(ctx);
    await setRateClassActive(ctx, classes[0].id, false);
    await setRateClassActive(ctx, classes[1].id, false);
    await expect(setRateClassActive(ctx, classes[2].id, false)).rejects.toThrow("at least one");
  });
});

describe("work centers: machine rate and alternates", () => {
  it("keep a separate machine and overhead rate, and alternates listed per machine, one direction", async () => {
    const { ctx, mill, lathe } = await shop();
    expect(mill.machineRate).toBe("40.00");
    expect(lathe.machineRate).toBeNull();
    expect(mill.reassignMode).toBe("MANUAL");
    const vf4 = await createWorkCenter(ctx, { name: "VF-4", hourlyRate: "105", alternateIds: [mill.id], reassignMode: "AUTOMATIC" });
    expect(vf4.reassignMode).toBe("AUTOMATIC");
    expect(vf4.alternates.map((w) => w.name)).toEqual(["VF-2"]);
    // VF-4's work can go to VF-2; not the other way round until VF-2 lists VF-4.
    expect((await alternatesFor(ctx, vf4.id)).map((w) => w.name)).toEqual(["VF-2"]);
    expect(await alternatesFor(ctx, mill.id)).toEqual([]);
    await updateWorkCenter(ctx, mill.id, { name: "VF-2", hourlyRate: "95", machineRate: "40", alternateIds: [vf4.id, vf4.id] });
    expect((await alternatesFor(ctx, mill.id)).map((w) => w.name)).toEqual(["VF-4"]);
    // Saving without the list keeps it; saving an empty list clears it.
    await updateWorkCenter(ctx, mill.id, { name: "VF-2", hourlyRate: "95", machineRate: "40" });
    expect((await getWorkCenter(ctx, mill.id)).alternates.map((w) => w.name)).toEqual(["VF-4"]);
    await updateWorkCenter(ctx, mill.id, { name: "VF-2", hourlyRate: "95", alternateIds: [] });
    expect((await getWorkCenter(ctx, mill.id)).alternates).toEqual([]);
    // Not itself; not an inactive machine (one already listed may stay); inactive ones aren't offered as moves.
    await expect(updateWorkCenter(ctx, mill.id, { name: "VF-2", hourlyRate: "95", alternateIds: [mill.id] })).rejects.toThrow("its own alternate");
    await setWorkCenterActive(ctx, lathe.id, false);
    await expect(updateWorkCenter(ctx, mill.id, { name: "VF-2", hourlyRate: "95", alternateIds: [lathe.id] })).rejects.toThrow("Lathe is inactive");
    await setWorkCenterActive(ctx, mill.id, false);
    expect(await alternatesFor(ctx, vf4.id)).toEqual([]);
    await updateWorkCenter(ctx, vf4.id, { name: "VF-4", hourlyRate: "105", alternateIds: [mill.id] });
    expect((await listWorkCenters(ctx, { includeInactive: true })).find((w) => w.id === vf4.id)!.alternates.map((w) => w.active)).toEqual([false]);
  });
});

describe("isolation", () => {
  it("a company can't see or use another company's employees, work centers, alternates or logins", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const e = await createEmployee(a.ctx, { number: "1", name: "Ann", pin: "1234", workCenterIds: [a.mill.id] });
    const mB = await addMember(b.ctx, { name: "Bea", email: `bea${Date.now()}@example.com`, role: "OFFICE", password: "bea password 1" });

    expect(await listEmployees(b.ctx)).toHaveLength(0);
    await expect(getEmployee(b.ctx, e.id)).rejects.toThrow("not found");
    await expect(updateEmployee(b.ctx, e.id, { number: "1", name: "Hacked" })).rejects.toThrow("not found");
    await expect(setEmployeeActive(b.ctx, e.id, false)).rejects.toThrow("not found");
    expect(await identifyEmployee(b.ctx.companyId, "1", "1234")).toBeNull();
    expect(await isQualified(b.ctx.companyId, e.id, a.mill.id)).toBe(false);
    // Using A's work center (as an employee's machine or an alternate) or a B login on A's employee
    await expect(createEmployee(b.ctx, { number: "9", name: "X", workCenterIds: [a.mill.id] })).rejects.toThrow("from the list");
    await expect(createEmployee(a.ctx, { number: "9", name: "X", membershipId: mB.id })).rejects.toThrow("from the list");
    await expect(createWorkCenter(b.ctx, { name: "Mill 2", hourlyRate: "1", alternateIds: [a.mill.id] })).rejects.toThrow("from the list");
    await expect(updateWorkCenter(b.ctx, b.mill.id, { name: "Mill", hourlyRate: "1", alternateIds: [a.lathe.id] })).rejects.toThrow("from the list");
    await expect(alternatesFor(b.ctx, a.mill.id)).rejects.toThrow("not found");
    expect(await linkableLogins(a.ctx)).not.toContainEqual(expect.objectContaining({ value: mB.id }));
    // Pay classes are per company
    await createRateClass(a.ctx, { name: "Holiday", multiplier: "2" });
    expect((await listRateClasses(b.ctx)).map((c) => c.name)).not.toContain("Holiday");
  });

  it("the database refuses rows that link across companies", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const eB = await createEmployee(b.ctx, { number: "1", name: "Bea" });
    const mA = (await db.membership.findFirstOrThrow({ where: { companyId: a.ctx.companyId } })).id;
    await expect(
      db.employeeWorkCenter.create({ data: { companyId: b.ctx.companyId, employeeId: eB.id, workCenterId: a.mill.id } }),
    ).rejects.toThrow();
    await expect(
      db.workCenterAlternate.create({ data: { companyId: a.ctx.companyId, workCenterId: a.mill.id, alternateId: b.mill.id } }),
    ).rejects.toThrow();
    await expect(db.employee.update({ where: { id: eB.id }, data: { membershipId: mA } })).rejects.toThrow();
  });
});
