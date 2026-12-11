import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, createRevision, getPart, updatePart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation, getPartStructure, removePartOperation, updateBomLine } from "@/server/services/bom";
import { addJobMaterial, addJobOperation, createJob, getJob, removeJobOperation } from "@/server/services/jobs";
import { saveJobAsPart } from "@/server/services/save-as-part";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const saw = await createWorkCenter(ctx, { name: "Saw", hourlyRate: "50" });
  const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80" });
  const bench = await createWorkCenter(ctx, { name: "Bench", hourlyRate: "60" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar", stockUnit: "in", unitCost: "0.60", issueMethod: "BACKFLUSH" });
  const screw = await createPart(ctx, { type: "PURCHASED", partNumber: "SCR-1", description: "Screw", unitCost: "0.10" });
  const shaft = await createPart(ctx, { customerId: customer.id, partNumber: "SHAFT", description: "Shaft" });
  const cut = await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: saw.id, setupHours: "0", runMinutesPerPiece: "1" });
  await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6" });
  const assemble = await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: bench.id, setupHours: "0", runMinutesPerPiece: "2" });
  return { ctx, customer, bar, screw, shaft, cut, assemble, bench };
}

describe("BOM lines linked to routing steps; issue method per part", () => {
  it("parts remember issue by hand or backflush (default by hand), also on a new revision", async () => {
    const { ctx, bar, screw, shaft } = await shop();
    expect((await getPart(ctx, bar.id)).issueMethod).toBe("BACKFLUSH");
    expect((await getPart(ctx, screw.id)).issueMethod).toBe("MANUAL");
    await updatePart(ctx, screw.id, { type: "PURCHASED", partNumber: "SCR-1", description: "Screw", unitCost: "0.10", issueMethod: "BACKFLUSH" });
    expect((await getPart(ctx, screw.id)).issueMethod).toBe("BACKFLUSH");
    const revB = await createRevision(ctx, bar.id, "B");
    expect((await getPart(ctx, revB.id)).issueMethod).toBe("BACKFLUSH");
    expect(shaft.issueMethod).toBe("MANUAL");
  });

  it("a component can be tied to one of the part's own steps; removing the step unties it", async () => {
    const { ctx, bar, screw, shaft, cut, assemble } = await shop();
    const l1 = await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6", operationId: cut.id });
    const l2 = await addBomLine(ctx, shaft.id, { componentPartId: screw.id, quantityPer: "2" });
    expect([l1.operationId, l2.operationId]).toEqual([cut.id, null]);
    await updateBomLine(ctx, l2.id, { quantityPer: "2", operationId: assemble.id });
    expect((await getPartStructure(ctx, shaft.id)).bomLines.map((l) => l.operationId)).toEqual([cut.id, assemble.id]);

    // Another part's step is refused
    const other = await createPart(ctx, { partNumber: "OTHER", description: "x" });
    const otherStep = await addPartOperation(ctx, other.id, { kind: "WORK_CENTER", workCenterId: (await shop("Z")).bench.id, setupHours: "0", runMinutesPerPiece: "1" }).catch(() => null);
    expect(otherStep).toBeNull(); // another company's work center can't be used either
    const own = await addPartOperation(ctx, other.id, { kind: "OUTSIDE", description: "Plate", setupHours: "", runMinutesPerPiece: "" });
    await expect(updateBomLine(ctx, l1.id, { quantityPer: "6", operationId: own.id })).rejects.toThrow("Choose one of this part's routing steps.");

    await removePartOperation(ctx, cut.id);
    expect((await getPartStructure(ctx, shaft.id)).bomLines.map((l) => l.operationId)).toEqual([null, assemble.id]);
  });

  it("a new revision keeps the links, pointing at its own copied steps", async () => {
    const { ctx, bar, shaft, assemble } = await shop();
    await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6", operationId: assemble.id });
    const revB = await createRevision(ctx, shaft.id, "B");
    const s = await getPartStructure(ctx, revB.id);
    const linked = s.operations.find((o) => o.id === s.bomLines[0].operationId);
    expect(linked?.sequence).toBe(30);
    expect(linked?.id).not.toBe(assemble.id);
  });

  it("jobs copy the link to the matching job step and the part's issue method", async () => {
    const { ctx, customer, bar, screw, shaft, cut, assemble } = await shop();
    await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6", operationId: cut.id });
    await addBomLine(ctx, shaft.id, { componentPartId: screw.id, quantityPer: "2", operationId: assemble.id });
    const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
    const j = await getJob(ctx, job.id);
    expect(j.materials.map((m) => [m.description.split(" — ")[0], m.step, m.issueMethod])).toEqual([
      ["BAR-1", 10, "BACKFLUSH"],
      ["SCR-1", 30, "MANUAL"],
    ]);

    // Removing the job step moves its material to "first step"
    await removeJobOperation(ctx, j.operations[2].id);
    expect((await getJob(ctx, job.id)).materials.map((m) => m.step)).toEqual([10, null]);
  });

  it("materials added on a job can name a step and override the issue method", async () => {
    const { ctx, customer, bar, bench } = await shop();
    const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "4", unitPrice: "20", dueDate: "2027-03-01" });
    await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: bench.id, setupHours: "0", runMinutesPerPiece: "1" });
    const step = (await getJob(ctx, job.id)).operations[0];
    await addJobMaterial(ctx, job.id, { partId: bar.id, quantityPer: "1" }); // part says backflush
    await addJobMaterial(ctx, job.id, { partId: bar.id, quantityPer: "1", issueMethod: "MANUAL", operationId: step.id });
    await addJobMaterial(ctx, job.id, { description: "Grease", quantityPer: "0.1", unit: "oz" }); // typed: by hand
    expect((await getJob(ctx, job.id)).materials.map((m) => [m.step, m.issueMethod])).toEqual([
      [null, "BACKFLUSH"], [10, "MANUAL"], [null, "MANUAL"],
    ]);

    const other = await createJob(ctx, { customerId: customer.id, freeformDescription: "Other", quantity: "1", unitPrice: "1", dueDate: "2027-03-01" });
    await expect(addJobMaterial(ctx, other.id, { description: "x", quantityPer: "1", operationId: step.id })).rejects.toThrow(UserFacingError);

    // Saving as a part carries the step link into the BOM
    const part = await saveJobAsPart(ctx, job.id, { partNumber: "PIN", description: "Pin" });
    const s = await getPartStructure(ctx, part.id);
    expect(s.bomLines[0].operationId).toBeNull(); // first listing of BAR-1 had no step
  });

  it("another company's steps can't be linked", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await expect(addBomLine(a.ctx, a.shaft.id, { componentPartId: a.bar.id, quantityPer: "1", operationId: b.cut.id })).rejects.toThrow(UserFacingError);
  });
});
