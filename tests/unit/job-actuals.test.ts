import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { createJob, getJob } from "@/server/services/jobs";
import { issueToJob } from "@/server/services/job-stock";
import { receiveStock } from "@/server/services/inventory";
import { createSupplier } from "@/server/services/suppliers";
import { getPurchaseOrder, markOrdered, receivePoLine } from "@/server/services/purchasing";
import { createPoFromRequirements, listRequirements } from "@/server/services/requirements";
import { jobCostReport } from "@/server/services/job-cost-report";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** Job for 10 shafts: 6 in of bar each (stock at $0.50/in) and a heat treat step ($1.10/pc + $65 lot). */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const saw = await createWorkCenter(ctx, { name: "Saw", hourlyRate: "50" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar", stockUnit: "in", unitCost: "0.50" });
  const shaft = await createPart(ctx, { customerId: customer.id, partNumber: "SHAFT", description: "Shaft" });
  await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: saw.id, setupHours: "0", runMinutesPerPiece: "1" });
  await addPartOperation(ctx, shaft.id, { kind: "OUTSIDE", description: "Heat treat", vendor: "Heat Co", costPerPiece: "1.10", lotCharge: "65", setupHours: "", runMinutesPerPiece: "" });
  await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6" });
  await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.50", lotNumber: "HEAT A", location: "A1" });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  return { ctx, job, bar };
}

const row = (r: Awaited<ReturnType<typeof jobCostReport>>, key: string) => r.rows.find((x) => x.key === key)!;

describe("when costs land on a job", () => {
  it("reserved stock costs nothing; issued material costs at issue; outside services cost when their PO line is received, never twice", async () => {
    const { ctx, job } = await shop();
    // Made: 60 in reserved, heat treat requested. Nothing is a cost yet.
    let r = await jobCostReport(ctx, job.id);
    expect([row(r, "material").actual, row(r, "outside").actual, r.totals.actual, r.totals.committed]).toEqual(["0.00", "0.00", "0.00", "0.00"]);
    expect(row(r, "outside").estimate).toBe("76.00"); // 1.10 × 10 + 65

    // Issue the bar: material cost lands now (60 in × $0.50).
    const mat = (await getJob(ctx, job.id)).materials[0];
    await issueToJob(ctx, mat.id, { quantity: "60" });
    r = await jobCostReport(ctx, job.id);
    expect(row(r, "material").actual).toBe("30.00");

    // Heat treat on a draft PO: not a commitment yet. Ordered: committed, still no cost.
    const supplier = await createSupplier(ctx, { name: "Heat Co" });
    const ht = (await listRequirements(ctx)).find((x) => x.description.includes("Heat treat"))!;
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [ht.id] });
    r = await jobCostReport(ctx, job.id);
    expect([row(r, "outside").actual, row(r, "outside").committed]).toEqual(["0.00", "0.00"]);
    await markOrdered(ctx, poId);
    r = await jobCostReport(ctx, job.id);
    expect([row(r, "outside").actual, row(r, "outside").committed, r.totals.committed]).toEqual(["0.00", "76.00", "76.00"]);
    expect(r.steps.find((s) => s.kind === "OUTSIDE")!.committed).toBe("76.00");

    // Received: the outside cost lands at the price paid; the commitment is gone; material is unchanged (no double count).
    const po = await getPurchaseOrder(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "10", unitPrice: "8.00" });
    r = await jobCostReport(ctx, job.id);
    expect([row(r, "outside").actual, row(r, "outside").committed, row(r, "material").actual]).toEqual(["80.00", "0.00", "30.00"]);
    expect(row(r, "outside").variance).toBe("4.00");
    expect(r.totals.actual).toBe("110.00");
    expect((await getJob(ctx, job.id)).actualMaterial).toBe("30.00"); // the job page agrees
  });

  it("an outside step done with nothing bought is flagged, with no cost", async () => {
    const { ctx, job } = await shop();
    const j = await getJob(ctx, job.id);
    const out = j.operations.find((o) => o.kind === "OUTSIDE")!;
    const { tenantDb } = await import("@/server/db/tenant");
    await tenantDb(ctx.companyId).jobOperation.update({ where: { id: out.id }, data: { status: "DONE", quantityDone: 10 } });
    const r = await jobCostReport(ctx, job.id);
    expect(r.steps.find((s) => s.kind === "OUTSIDE")).toMatchObject({ actual: "0.00", notBought: true });
    expect(r.warnings.some((w) => w.includes("nothing was received or ordered"))).toBe(true);
  });

  it("another company's report can't be read", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await expect(jobCostReport(b.ctx, a.job.id)).rejects.toThrow();
  });
});
