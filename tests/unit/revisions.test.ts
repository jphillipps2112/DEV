import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import {
  activateRevision, createPart, createRevision, getPart, listParts, newerRevisions, setPartActive, updatePart,
} from "@/server/services/parts";
import {
  addBomLine, addPartOperation, getPartStructure, movePartOperation, removeBomLine, removePartOperation,
  switchBomLineToActive, updateBomLine,
} from "@/server/services/bom";
import { addLine, createQuote } from "@/server/services/quotes";
import { addJobMaterial, createJob, getJob } from "@/server/services/jobs";
import { addSalesOrderLine, createSalesOrder } from "@/server/services/sales-orders";
import { createSupplier } from "@/server/services/suppliers";
import { addPoLine, createPurchaseOrder } from "@/server/services/purchasing";
import { receiveStock } from "@/server/services/inventory";
import { removeRecordImage } from "@/server/services/images";
import { readOnlyProblem, revisionProblem } from "@/server/services/revision-rules";
import { createWorkCenter } from "@/server/services/work-centers";
import { db } from "@/server/db/client";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "Acme Machining") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const wc = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "90" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "RB-1", description: "Round bar", stockUnit: "in", unitCost: "0.5" });
  const revA = await createPart(ctx, { customerId: customer.id, partNumber: "BRK-100", revision: "A", description: "Bracket" });
  await addPartOperation(ctx, revA.id, { kind: "WORK_CENTER", workCenterId: wc.id, setupHours: "1", runMinutesPerPiece: "2" });
  await addBomLine(ctx, revA.id, { componentPartId: bar.id, quantityPer: "6" });
  return { ctx, customer, wc, bar, revA };
}

const job = (customerId: string, partId: string) => ({ customerId, partId, quantity: "10", unitPrice: "50", dueDate: "2099-03-01" });

describe("revision rules (no database)", () => {
  it("explains why a draft or inactive revision can't be used, and which one to use", () => {
    expect(revisionProblem({ partNumber: "X-1", revision: "B", revisionStatus: "ACTIVE" })).toBeNull();
    expect(revisionProblem({ partNumber: "X-1", revision: "C", revisionStatus: "DRAFT" }, { partNumber: "X-1", revision: "B" })).toBe(
      "X-1 Rev C is a draft; make it active first. Use Rev B.",
    );
    expect(revisionProblem({ partNumber: "X-1", revision: "A", revisionStatus: "INACTIVE" }, { partNumber: "X-1", revision: "B" })).toBe(
      "X-1 Rev A is no longer the active revision. Use Rev B.",
    );
    expect(readOnlyProblem({ partNumber: "X-1", revision: "A", revisionStatus: "INACTIVE" })).toMatch(/inactive, so it can't be changed/);
    expect(readOnlyProblem({ partNumber: "X-1", revision: "C", revisionStatus: "DRAFT" })).toBeNull();
  });
});

describe("part revisions: draft → active → inactive", () => {
  it("a new part number is active; a new revision starts as a draft with a copy of routing, BOM and note", async () => {
    const { ctx, revA } = await shop();
    expect(revA.revisionStatus).toBe("ACTIVE");
    expect(revA.activatedByName).toBe(ctx.userName);
    const revB = await createRevision(ctx, revA.id, "B", "Hole moved 2 mm");
    expect(revB.revisionStatus).toBe("DRAFT");
    expect(revB.revisionNote).toBe("Hole moved 2 mm");
    const s = await getPartStructure(ctx, revB.id);
    expect(s.operations).toHaveLength(1);
    expect(s.bomLines).toHaveLength(1);
    const page = await getPart(ctx, revB.id);
    expect(page.revisions.map((r) => [r.revision, r.revisionStatus])).toEqual([["A", "ACTIVE"], ["B", "DRAFT"]]);
    expect(page.activeRevision?.id).toBe(revA.id);
    // Adding a revision by hand on the new-part form is a draft too (the number is compared ignoring case).
    const c = await createPart(ctx, { customerId: revA.customerId!, partNumber: "brk-100", revision: "C", description: "Bracket" });
    expect(c.revisionStatus).toBe("DRAFT");
  });

  it("making a draft active retires the old one, records who and when, and lists what to look at", async () => {
    const { ctx, customer, revA, bar } = await shop();
    const assembly = await createPart(ctx, { partNumber: "ASM-1", description: "Assembly" });
    await addBomLine(ctx, assembly.id, { componentPartId: revA.id, quantityPer: "2" });
    await receiveStock(ctx, revA.id, { quantity: "12", unitCost: "4" });
    const quote = await createQuote(ctx, customer.id);
    await addLine(ctx, quote.id, revA.id);
    await createJob(ctx, job(customer.id, revA.id));
    const revB = await createRevision(ctx, revA.id, "B");

    const r = await activateRevision(ctx, revB.id);
    expect(r.previous?.label).toBe("BRK-100 Rev A");
    expect(r.warnings).toEqual([
      "12 ea of BRK-100 Rev A still in stock.",
      "BRK-100 Rev A is used in an assembly (ASM-1): switch to BRK-100 Rev B on each assembly's page.",
      "1 open quote line uses BRK-100 Rev A.",
      "1 open sales order line uses BRK-100 Rev A.",
      "1 open job is for BRK-100 Rev A; they keep it.",
    ]);
    const a = await getPart(ctx, revA.id);
    const b = await getPart(ctx, revB.id);
    expect(a.revisionStatus).toBe("INACTIVE");
    expect(b.revisionStatus).toBe("ACTIVE");
    expect(b.activatedByName).toBe(ctx.userName);
    expect(b.activatedAt).not.toBeNull();
    await expect(activateRevision(ctx, revB.id)).rejects.toThrow("already the active revision");
    // An old revision can be made active again; the newer one then becomes inactive.
    await activateRevision(ctx, revA.id);
    expect((await getPart(ctx, revB.id)).revisionStatus).toBe("INACTIVE");
    expect(bar.revisionStatus).toBe("ACTIVE");
  });

  it("only one revision is active even when two people click Make active at the same moment", async () => {
    const { ctx, revA } = await shop();
    const b = await createRevision(ctx, revA.id, "B");
    const c = await createRevision(ctx, revA.id, "C");
    await Promise.allSettled([activateRevision(ctx, b.id), activateRevision(ctx, c.id), activateRevision(ctx, revA.id)]);
    const active = await db.part.count({ where: { companyId: ctx.companyId, partNumber: "BRK-100", revisionStatus: "ACTIVE" } });
    expect(active).toBe(1);
  });

  it("archived revisions can't be made active", async () => {
    const { ctx, revA } = await shop();
    const b = await createRevision(ctx, revA.id, "B");
    await setPartActive(ctx, b.id, false);
    await expect(activateRevision(ctx, b.id)).rejects.toThrow("archived");
  });

  it("inactive revisions are read-only: details, routing, BOM and picture", async () => {
    const { ctx, revA, bar } = await shop();
    const b = await createRevision(ctx, revA.id, "B");
    await activateRevision(ctx, b.id);
    const s = await getPartStructure(ctx, revA.id);
    const RO = "inactive, so it can't be changed";
    await expect(updatePart(ctx, revA.id, { customerId: revA.customerId!, partNumber: "BRK-100", revision: "A", description: "New" })).rejects.toThrow(RO);
    await expect(addPartOperation(ctx, revA.id, { kind: "OUTSIDE", description: "Anodize", setupHours: "0", runMinutesPerPiece: "0" })).rejects.toThrow(RO);
    await expect(removePartOperation(ctx, s.operations[0].id)).rejects.toThrow(RO);
    await expect(movePartOperation(ctx, s.operations[0].id, "down")).rejects.toThrow(RO);
    await expect(updateBomLine(ctx, s.bomLines[0].id, { quantityPer: "7" })).rejects.toThrow(RO);
    await expect(removeBomLine(ctx, s.bomLines[0].id)).rejects.toThrow(RO);
    await expect(addBomLine(ctx, revA.id, { componentPartId: bar.id, quantityPer: "1" })).rejects.toThrow(RO);
    await expect(removeRecordImage(ctx, "PART", revA.id)).rejects.toThrow(RO);
    // Drafts and the active revision stay editable.
    await updatePart(ctx, b.id, { customerId: revA.customerId!, partNumber: "BRK-100", revision: "B", description: "Bracket, new hole" });
    const c = await createRevision(ctx, b.id, "C");
    await addPartOperation(ctx, c.id, { kind: "OUTSIDE", description: "Anodize", setupHours: "0", runMinutesPerPiece: "0" });
  });

  it("a revision's part number or customer can't be changed while it has other revisions", async () => {
    const { ctx, revA } = await shop();
    await createRevision(ctx, revA.id, "B");
    await expect(updatePart(ctx, revA.id, { customerId: revA.customerId!, partNumber: "BRK-200", revision: "A", description: "Bracket" })).rejects.toThrow(
      "other revisions",
    );
    // Upper/lower case alone is fine.
    await updatePart(ctx, revA.id, { customerId: revA.customerId!, partNumber: "brk-100", revision: "A", description: "Bracket" });
  });
});

describe("only the active revision goes on new work", () => {
  it("quotes, sales orders, jobs, job materials, BOMs and POs refuse drafts and inactive revisions", async () => {
    const { ctx, customer, revA, bar } = await shop();
    const revB = await createRevision(ctx, revA.id, "B");
    const DRAFT = "BRK-100 Rev B is a draft; make it active first. Use Rev A.";
    const quote = await createQuote(ctx, customer.id);
    await expect(addLine(ctx, quote.id, revB.id)).rejects.toThrow(DRAFT);
    await expect(createJob(ctx, job(customer.id, revB.id))).rejects.toThrow(DRAFT);
    const so = await createSalesOrder(ctx, { customerId: customer.id });
    await expect(addSalesOrderLine(ctx, so.id, { partId: revB.id, quantity: "5", unitPrice: "10" })).rejects.toThrow(DRAFT);
    const asm = await createPart(ctx, { partNumber: "ASM-1", description: "Assembly" });
    await expect(addBomLine(ctx, asm.id, { componentPartId: revB.id, quantityPer: "1" })).rejects.toThrow(DRAFT);

    await activateRevision(ctx, revB.id);
    const OLD = "BRK-100 Rev A is no longer the active revision. Use Rev B.";
    await expect(addLine(ctx, quote.id, revA.id)).rejects.toThrow(OLD);
    await expect(createJob(ctx, job(customer.id, revA.id))).rejects.toThrow(OLD);
    await expect(addSalesOrderLine(ctx, so.id, { partId: revA.id, quantity: "5", unitPrice: "10" })).rejects.toThrow(OLD);
    await expect(addBomLine(ctx, asm.id, { componentPartId: revA.id, quantityPer: "1" })).rejects.toThrow(OLD);
    // The active one works everywhere, and its BOM and routing follow it onto the job.
    await addLine(ctx, quote.id, revB.id);
    await addSalesOrderLine(ctx, so.id, { partId: revB.id, quantity: "5", unitPrice: "10" });
    const j = await createJob(ctx, job(customer.id, revB.id));
    const view = await getJob(ctx, j.id);
    expect(view.operations).toHaveLength(1);
    expect(view.materials.map((m) => m.partId)).toEqual([bar.id]);

    // Purchased parts have revisions too: job materials and PO lines need the active one.
    const bar2 = await createRevision(ctx, bar.id, "2");
    await expect(addJobMaterial(ctx, j.id, { partId: bar2.id, quantityPer: "1" })).rejects.toThrow("is a draft");
    const supplier = await createSupplier(ctx, { name: "Steel Co" });
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    await expect(addPoLine(ctx, po.id, { partId: bar2.id, quantity: "1" })).rejects.toThrow("is a draft");
    await addPoLine(ctx, po.id, { partId: bar.id, quantity: "1" });
  });

  it("pickers list only active revisions; the parts list shows them all", async () => {
    const { ctx, customer, revA } = await shop();
    await createRevision(ctx, revA.id, "B");
    const usable = await listParts(ctx, { customerId: customer.id, includeShopParts: true, type: "MANUFACTURED", usableOnly: true });
    expect(usable.map((p) => p.revision)).toEqual(["A"]);
    const all = await listParts(ctx, { customerId: customer.id });
    expect(all.map((p) => [p.revision, p.revisionStatus])).toEqual([["A", "ACTIVE"], ["B", "DRAFT"]]);
  });

  it("existing work keeps its revision and learns which one is now active", async () => {
    const { ctx, customer, revA } = await shop();
    const j = await createJob(ctx, job(customer.id, revA.id));
    const revB = await createRevision(ctx, revA.id, "B");
    expect((await newerRevisions(ctx, [revA.id])).size).toBe(0); // a draft doesn't count yet
    await activateRevision(ctx, revB.id);
    expect((await getJob(ctx, j.id)).part.id).toBe(revA.id);
    const newer = await newerRevisions(ctx, [revA.id, revB.id, null]);
    expect([...newer.entries()]).toEqual([[revA.id, { id: revB.id, partNumber: "BRK-100", revision: "B", label: "BRK-100 Rev B" }]]);
  });
});

describe("assemblies using an old component revision", () => {
  it("shows the warning and switches the line to the active revision in one click", async () => {
    const { ctx, revA } = await shop();
    const asm = await createPart(ctx, { partNumber: "ASM-1", description: "Assembly" });
    const line = await addBomLine(ctx, asm.id, { componentPartId: revA.id, quantityPer: "2", notes: "left side" });
    const revB = await createRevision(ctx, revA.id, "B");
    await expect(switchBomLineToActive(ctx, line.id)).rejects.toThrow("already the active revision");
    await activateRevision(ctx, revB.id);
    // Not switched automatically.
    let s = await getPartStructure(ctx, asm.id);
    expect(s.bomLines[0].component.id).toBe(revA.id);
    expect(s.bomLines[0].component.revisionStatus).toBe("INACTIVE");
    await switchBomLineToActive(ctx, line.id);
    s = await getPartStructure(ctx, asm.id);
    expect(s.bomLines[0].component.id).toBe(revB.id);
    expect(s.bomLines[0].quantityPer.toString()).toBe("2");
    expect(s.bomLines[0].notes).toBe("left side");
  });

  it("won't switch when the active revision is already on the list, or the assembly is inactive", async () => {
    const { ctx, revA } = await shop();
    const asm = await createPart(ctx, { partNumber: "ASM-1", description: "Assembly" });
    const line = await addBomLine(ctx, asm.id, { componentPartId: revA.id, quantityPer: "2" });
    const revB = await createRevision(ctx, revA.id, "B");
    await activateRevision(ctx, revB.id);
    await addBomLine(ctx, asm.id, { componentPartId: revB.id, quantityPer: "1" });
    await expect(switchBomLineToActive(ctx, line.id)).rejects.toThrow("already on this list");

    const asm2 = await createPart(ctx, { partNumber: "ASM-2", description: "Assembly 2" });
    await activateRevision(ctx, revA.id);
    const line2 = await addBomLine(ctx, asm2.id, { componentPartId: revA.id, quantityPer: "1" });
    const asm2b = await createRevision(ctx, asm2.id, "B");
    await activateRevision(ctx, asm2b.id);
    await activateRevision(ctx, revB.id);
    await expect(switchBomLineToActive(ctx, line2.id)).rejects.toThrow("inactive, so it can't be changed");
  });
});

describe("tenant isolation for revisions", () => {
  it("one company can't see, activate or switch another's revisions, and the same number in two companies is independent", async () => {
    const a = await shop("A Shop");
    const b = await shop("B Shop");
    const aB = await createRevision(a.ctx, a.revA.id, "B");
    await expect(activateRevision(b.ctx, aB.id)).rejects.toThrow("Part not found");
    await expect(getPart(b.ctx, aB.id)).rejects.toThrow("Part not found");
    expect((await newerRevisions(b.ctx, [a.revA.id])).size).toBe(0);
    await activateRevision(a.ctx, aB.id);
    // B's BRK-100 Rev A (same number, other company) is untouched.
    expect((await getPart(b.ctx, b.revA.id)).revisionStatus).toBe("ACTIVE");
    expect((await getPart(b.ctx, b.revA.id)).revisions.map((r) => r.id)).toEqual([b.revA.id]);
    const asm = await createPart(a.ctx, { partNumber: "ASM-1", description: "Assembly" });
    const line = await addBomLine(a.ctx, asm.id, { componentPartId: aB.id, quantityPer: "1" });
    await expect(switchBomLineToActive(b.ctx, line.id)).rejects.toThrow("not found");
  });
});
