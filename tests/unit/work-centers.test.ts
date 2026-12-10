import { beforeEach, describe, expect, it } from "vitest";
import {
  createWorkCenter, getWorkCenter, listWorkCenters, setWorkCenterActive, updateWorkCenter,
} from "@/server/services/work-centers";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

describe("work centers", () => {
  it("stores hourly rates exactly", async () => {
    const a = await makeCompany();
    const w = await createWorkCenter(a, { name: "Haas VF-2", hourlyRate: "$95.1" });
    expect(w.hourlyRate).toBe("95.10");
    await createWorkCenter(a, { name: "Saw", hourlyRate: "0.29" });
    const list = await listWorkCenters(a);
    expect(list.map((x) => [x.name, x.hourlyRate])).toEqual([["Haas VF-2", "95.10"], ["Saw", "0.29"]]);
  });

  it("edits and deactivates", async () => {
    const a = await makeCompany();
    const w = await createWorkCenter(a, { name: "Lathe", hourlyRate: "85" });
    await updateWorkCenter(a, w.id, { name: "Okuma Lathe", hourlyRate: "88.75", description: "LB3000" });
    expect(await getWorkCenter(a, w.id)).toMatchObject({ name: "Okuma Lathe", hourlyRate: "88.75", description: "LB3000" });
    await setWorkCenterActive(a, w.id, false);
    expect(await listWorkCenters(a)).toHaveLength(0);
    expect(await listWorkCenters(a, { includeInactive: true })).toHaveLength(1);
  });

  it("rejects bad rates and duplicate names", async () => {
    const a = await makeCompany();
    await createWorkCenter(a, { name: "Mill", hourlyRate: "90" });
    await expect(createWorkCenter(a, { name: "Mill", hourlyRate: "90" })).rejects.toThrow(UserFacingError);
    for (const bad of ["-5", "abc", "1.999", ""]) {
      await expect(createWorkCenter(a, { name: `X ${bad}`, hourlyRate: bad }), bad).rejects.toThrow();
    }
  });

  it("only Admins change work centers; Office can view; Shop Floor cannot", async () => {
    const a = await makeCompany();
    await createWorkCenter(a, { name: "Mill", hourlyRate: "90" });
    const office = { ...a, role: "OFFICE" as const };
    const floor = { ...a, role: "SHOP_FLOOR" as const };
    expect(await listWorkCenters(office)).toHaveLength(1);
    await expect(createWorkCenter(office, { name: "Y", hourlyRate: "1" })).rejects.toThrow(ForbiddenError);
    await expect(listWorkCenters(floor)).rejects.toThrow(ForbiddenError);
  });

  it("companies cannot see or change each other's work centers", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const wb = await createWorkCenter(b, { name: "B Mill", hourlyRate: "120" });
    expect(await listWorkCenters(a, { includeInactive: true })).toHaveLength(0);
    await expect(getWorkCenter(a, wb.id)).rejects.toThrow(UserFacingError);
    await expect(updateWorkCenter(a, wb.id, { name: "Hijack", hourlyRate: "1" })).rejects.toThrow(UserFacingError);
    await expect(setWorkCenterActive(a, wb.id, false)).rejects.toThrow(UserFacingError);
    expect(await getWorkCenter(b, wb.id)).toMatchObject({ name: "B Mill", hourlyRate: "120.00", active: true });
  });
});
