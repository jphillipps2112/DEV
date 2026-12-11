import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createWorkCenter, updateWorkCenter } from "@/server/services/work-centers";
import { createWorkCenterGroup } from "@/server/services/employees";
import { addJobOperation, createJob, getJob, moveJobOperation } from "@/server/services/jobs";
import { completeStep } from "@/server/services/shop-floor";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat", timeZone: "UTC" };
  const turning = await createWorkCenterGroup(ctx, { name: "Turning" });
  const lathe1 = await createWorkCenter(ctx, { name: "Lathe 1", hourlyRate: "80", groupId: turning.id });
  const lathe2 = await createWorkCenter(ctx, { name: "Lathe 2", hourlyRate: "90", groupId: turning.id });
  const mill = await createWorkCenter(ctx, { name: "Vertical Mill", hourlyRate: "95" });
  const customer = await createCustomer(ctx, { name: `${name} Co`, paymentTerms: "NET_30" });
  const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Shaft", quantity: "10", unitPrice: "5", dueDate: "2099-01-01" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: lathe1.id, setupHours: "1", runMinutesPerPiece: "3" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "3" });
  const ops = (await getJob(ctx, job.id)).operations;
  return { ctx, turning, lathe1, lathe2, mill, job, turnOp: ops[0], millOp: ops[1] };
}

describe("moving a job step to an alternate work center", () => {
  it("Lathe 1 → Lathe 2 (same group) works and plans at Lathe 2's rate; Vertical Mill is refused", async () => {
    const s = await shop();
    expect(await moveJobOperation(s.ctx, s.turnOp.id, s.lathe2.id)).toEqual({ from: "Lathe 1", to: "Lathe 2" });
    let op = (await getJob(s.ctx, s.job.id)).operations[0];
    expect(op.workCenter?.name).toBe("Lathe 2");
    expect(op.hourlyRate).toBe("90.00");
    await expect(moveJobOperation(s.ctx, s.turnOp.id, s.mill.id)).rejects.toThrow(
      "Vertical Mill is not an alternate for Lathe 2. This step can only move to another machine in Turning.",
    );
    // and back again
    await moveJobOperation(s.ctx, s.turnOp.id, s.lathe1.id);
    op = (await getJob(s.ctx, s.job.id)).operations[0];
    expect(op.workCenter?.name).toBe("Lathe 1");
    await expect(moveJobOperation(s.ctx, s.turnOp.id, s.lathe1.id)).rejects.toThrow("already on Lathe 1");
  });

  it("a machine with no group has no alternates; finished steps stay put; inactive machines can't take work", async () => {
    const s = await shop();
    await expect(moveJobOperation(s.ctx, s.millOp.id, s.lathe1.id)).rejects.toThrow("Vertical Mill has no alternates");
    await updateWorkCenter(s.ctx, s.lathe2.id, { name: "Lathe 2", hourlyRate: "90", groupId: s.turning.id });
    const { setWorkCenterActive } = await import("@/server/services/work-centers");
    await setWorkCenterActive(s.ctx, s.lathe2.id, false);
    await expect(moveJobOperation(s.ctx, s.turnOp.id, s.lathe2.id)).rejects.toThrow("Lathe 2 is inactive");
    await setWorkCenterActive(s.ctx, s.lathe2.id, true);
    await completeStep(s.ctx, s.turnOp.id, "10");
    await expect(moveJobOperation(s.ctx, s.turnOp.id, s.lathe2.id)).rejects.toThrow("stays on the machine it was done on");
  });

  it("Shop Floor can't move steps; another company's machines can't be used", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await expect(moveJobOperation({ ...a.ctx, role: "SHOP_FLOOR" }, a.turnOp.id, a.lathe2.id)).rejects.toThrow(ForbiddenError);
    await moveJobOperation({ ...a.ctx, role: "OFFICE" }, a.turnOp.id, a.lathe2.id);
    await expect(moveJobOperation(a.ctx, a.turnOp.id, b.lathe1.id)).rejects.toThrow("from the list");
    await expect(moveJobOperation(b.ctx, a.turnOp.id, b.lathe2.id)).rejects.toThrow("not found");
  });
});
