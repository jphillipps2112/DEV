import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation, getPartStructure } from "@/server/services/bom";
import {
  addFreeformLine, addLine, addQuantity, createQuote, getQuote, setQuoteStatus, updateLineCosts, updateLineRow,
} from "@/server/services/quotes";
import {
  addQuoteMaterial, copyPartMaterials, removeQuoteMaterial, updateQuoteMaterial,
} from "@/server/services/quote-materials";
import { createJobsFromQuote } from "@/server/services/sales-orders";
import { getJob } from "@/server/services/jobs";
import { tenantDb } from "@/server/db/tenant";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * PART-A (assembly) = 1 × PART-B + 2 × PART-C + 0.5 ft of tube.
 *   PART-B is made from 6 in of bar ($86.40 per 144 in bar = $0.60/in).
 *   PART-C is made from 0.25 sheet ($120/sheet).
 *   The tube has no cost yet.
 */
async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "1 in CRS bar", stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", unitCost: "86.40" });
  const sheet = await createPart(ctx, { type: "PURCHASED", partNumber: "SH-10", description: "10 ga sheet", stockUnit: "sheet", unitCost: "120" });
  const tube = await createPart(ctx, { type: "PURCHASED", partNumber: "TUBE-2", description: "2 in tube", stockUnit: "ft" });
  const B = await createPart(ctx, { partNumber: "PART-B", description: "Shaft" });
  const C = await createPart(ctx, { partNumber: "PART-C", description: "Bracket" });
  const A = await createPart(ctx, { customerId: customer.id, partNumber: "PART-A", description: "Assembly" });
  await addBomLine(ctx, B.id, { componentPartId: bar.id, quantityPer: "6" });
  await addBomLine(ctx, C.id, { componentPartId: sheet.id, quantityPer: "0.25" });
  await addBomLine(ctx, A.id, { componentPartId: B.id, quantityPer: "1" });
  await addBomLine(ctx, A.id, { componentPartId: C.id, quantityPer: "2" });
  await addBomLine(ctx, A.id, { componentPartId: tube.id, quantityPer: "0.5" });
  await addPartOperation(ctx, A.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "0.5", runMinutesPerPiece: "3", description: "Assemble" });
  await addPartOperation(ctx, B.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6", description: "Turn" });
  return { ctx, customer, bar, sheet, tube, A, B, C, lathe };
}

describe("quote materials", () => {
  it("adding a part copies its bought-in material at every level; the total is the material cost", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.A.id);
    const q = await getQuote(s.ctx, quote.id);
    const l = q.lines[0];
    // bar: 6 in × 1 B = 6 in @ $0.60 = $3.60; sheet: 0.25 × 2 C = 0.5 @ $120 = $60; tube: 0.5 ft, no cost
    expect(l.materials.map((m) => [m.description, m.forPart, m.quantityPer, m.unit, m.unitCost, m.costPerPiece, m.level])).toEqual([
      ["BAR-1 — 1 in CRS bar", "PART-B", "6", "in", "0.6", "3.6", 2],
      ["SH-10 — 10 ga sheet", "PART-C", "0.5", "sheet", "120", "60", 2],
      ["TUBE-2 — 2 in tube", null, "0.5", "ft", null, null, 1],
    ]);
    expect(l).toMatchObject({ materialCostPerPiece: "63.6", materialFromList: true, materialsListed: true });

    // Edit on the quote: the tube gets a cost, the bar quantity changes; the part master doesn't
    const [barRow, , tubeRow] = l.materials;
    await updateQuoteMaterial(s.ctx, tubeRow.id, { quantityPer: "0.5", unitCost: "4.10" });
    await updateQuoteMaterial(s.ctx, barRow.id, { quantityPer: "6.5", unitCost: "0.6" });
    let after = (await getQuote(s.ctx, quote.id)).lines[0];
    // 6.5 × 0.6 = 3.90; + 60 + 0.5 × 4.10 = 2.05 → 65.95
    expect(after.materialCostPerPiece).toBe("65.95");
    expect((await getPartStructure(s.ctx, s.B.id)).bomLines[0].quantityPer.toString()).toBe("6");

    // A typed material cost is ignored while the list has rows
    await updateLineRow(s.ctx, line.id, { materialCostPerPiece: "1", markupPercent: "30" });
    after = (await getQuote(s.ctx, quote.id)).lines[0];
    expect(after).toMatchObject({ materialCostPerPiece: "65.95", markups: { markupMaterial: "30" } });

    // Typed-in material and a purchased part added by hand (its cost filled in)
    await addQuoteMaterial(s.ctx, line.id, { description: "Cutting fluid", quantityPer: "1", unit: "ea", unitCost: "0.05" });
    await addQuoteMaterial(s.ctx, line.id, { partId: s.sheet.id, quantityPer: "0.1" });
    after = (await getQuote(s.ctx, quote.id)).lines[0];
    expect(after.materials.slice(3).map((m) => [m.description, m.unit, m.unitCost, m.level])).toEqual([
      ["Cutting fluid", "ea", "0.05", 1],
      ["SH-10 — 10 ga sheet", "sheet", "120", 1],
    ]);
    // 65.95 + 0.05 + 12 = 78.00
    expect(after.materialCostPerPiece).toBe("78");

    // Removing everything leaves no material cost
    for (const m of after.materials) await removeQuoteMaterial(s.ctx, m.id);
    expect((await getQuote(s.ctx, quote.id)).lines[0]).toMatchObject({ materialCostPerPiece: "0", materialFromList: false });
    // ... then it can be typed again, or copied again from the part master
    await updateLineCosts(s.ctx, line.id, { materialCostPerPiece: "5", markupPercent: "30" });
    expect((await getQuote(s.ctx, quote.id)).lines[0].materialCostPerPiece).toBe("5");
    expect(await copyPartMaterials(s.ctx, line.id)).toBe(3);
    expect((await getQuote(s.ctx, quote.id)).lines[0].materialCostPerPiece).toBe("63.6");

    // Locked once sent
    await addQuantity(s.ctx, line.id, { quantity: "10" });
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await expect(addQuoteMaterial(s.ctx, line.id, { description: "x", quantityPer: "1" })).rejects.toThrow("Only draft quotes");
  });

  it("a part added without copying starts with an empty list; quick lines take typed-in materials", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.A.id, { copyStructure: false });
    const quick = await addFreeformLine(s.ctx, quote.id, { freeformDescription: "Spacer per sketch" });
    await addQuoteMaterial(s.ctx, quick.id, { description: "1 in 6061 bar", quantityPer: "2", unit: "in", unitCost: "0.75" });
    const q = await getQuote(s.ctx, quote.id);
    expect(q.lines.find((l) => l.id === line.id)).toMatchObject({ materials: [], materialCostPerPiece: "0" });
    expect(q.lines.find((l) => l.id === quick.id)).toMatchObject({ materialCostPerPiece: "1.5" });
    await expect(copyPartMaterials(s.ctx, quick.id)).rejects.toThrow("no part");
  });
});

describe("material entered as a manufactured part (the owner's ABC-123 case)", () => {
  it("a made part with nothing under it is listed as a material; sub-assemblies are opened up", async () => {
    const s = await shop();
    // Cold rolled bar left on the default type (Manufactured), no BOM or routing of its own
    const crs = await createPart(s.ctx, { partNumber: "CRS-BAR", description: "Cold rolled bar stock", stockUnit: "in" });
    const abc = await createPart(s.ctx, { customerId: s.customer.id, partNumber: "ABC-123", revision: "A", description: "TEST" });
    await addBomLine(s.ctx, abc.id, { componentPartId: crs.id, quantityPer: "4" });
    await addBomLine(s.ctx, abc.id, { componentPartId: s.B.id, quantityPer: "1" });
    await addPartOperation(s.ctx, abc.id, { kind: "WORK_CENTER", workCenterId: s.lathe.id, setupHours: "1", runMinutesPerPiece: "5" });
    const quote = await createQuote(s.ctx, s.customer.id);
    await addLine(s.ctx, quote.id, abc.id);
    const l = (await getQuote(s.ctx, quote.id)).lines[0];
    expect(l.operations).toHaveLength(1);
    // CRS-BAR listed (no cost yet); PART-B opened up to its bar
    expect(l.materials.map((m) => [m.description, m.quantityPer, m.unitCost])).toEqual([
      ["CRS-BAR — Cold rolled bar stock", "4", null],
      ["BAR-1 — 1 in CRS bar", "6", "0.6"],
    ]);
    // A made part with an average cost (from stock) brings that cost
    await tenantDb(s.ctx.companyId).part.update({ where: { id: crs.id }, data: { averageCost: "0.55" } });
    await copyPartMaterials(s.ctx, l.id);
    const again = (await getQuote(s.ctx, quote.id)).lines[0];
    expect(again.materials[0].unitCost).toBe("0.55");
    // 4 × 0.55 + 6 × 0.60 = 2.20 + 3.60
    expect(again.materialCostPerPiece).toBe("5.8");
  });
});

describe("jobs take their materials from the quote", () => {
  async function wonQuote(s: Awaited<ReturnType<typeof shop>>) {
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.A.id);
    const rows = (await getQuote(s.ctx, quote.id)).lines[0].materials;
    // The estimator changes the tube to 0.75 ft at $4 and adds a typed-in material
    await updateQuoteMaterial(s.ctx, rows[2].id, { quantityPer: "0.75", unitCost: "4" });
    await addQuoteMaterial(s.ctx, line.id, { description: "Loctite", quantityPer: "1", unit: "ea", unitCost: "0.10" });
    await addQuantity(s.ctx, line.id, { quantity: "10" });
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await setQuoteStatus(s.ctx, quote.id, "WON");
    return { quote, line };
  }

  it("one job for everything: every quoted material, as quoted", async () => {
    const s = await shop();
    const { quote, line } = await wonQuote(s);
    const [job] = await createJobsFromQuote(s.ctx, quote.id, { lines: [{ lineId: line.id, quantity: "10", dueDate: "2099-05-01", assemblyMode: "ONE_JOB" }] });
    const j = await getJob(s.ctx, job.id);
    expect(j.materials.map((m) => [m.description, m.forPart, m.quantityPer, m.unitCost])).toEqual([
      ["BAR-1 — 1 in CRS bar", "PART-B", "6", "0.6"],
      ["SH-10 — 10 ga sheet", "PART-C", "0.5", "120"],
      ["TUBE-2 — 2 in tube", null, "0.75", "4"],
      ["Loctite", null, "1", "0.1"],
    ]);
  });

  it("main job + sub-jobs: the main job's own material from the quote, sub-jobs from the part master", async () => {
    const s = await shop();
    const { quote, line } = await wonQuote(s);
    const [job] = await createJobsFromQuote(s.ctx, quote.id, { lines: [{ lineId: line.id, quantity: "10", dueDate: "2099-05-01", assemblyMode: "SUB_JOBS" }] });
    const main = await getJob(s.ctx, job.id);
    expect(main.materials.map((m) => [m.description, m.quantityPer])).toEqual([
      ["PART-B — Shaft", "1"],
      ["PART-C — Bracket", "2"],
      ["TUBE-2 — 2 in tube", "0.75"],
      ["Loctite", "1"],
    ]);
    const subs = await tenantDb(s.ctx.companyId).job.findMany({ where: { parentJobId: job.id }, include: { materials: true }, orderBy: { subNumber: "asc" } });
    expect(subs.map((x) => x.materials.map((m) => [m.description, m.quantityPer.toString()]))).toEqual([
      [["BAR-1 — 1 in CRS bar", "6"]],
      [["SH-10 — 10 ga sheet", "0.25"]],
    ]);
  });

  it("older quote lines without a materials list still give the job the part's bill of materials", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.A.id);
    const db = tenantDb(s.ctx.companyId);
    await db.quoteMaterial.deleteMany({ where: { quoteLineId: line.id } });
    await db.quoteLine.update({ where: { id: line.id }, data: { materialsListed: false } });
    await addQuantity(s.ctx, line.id, { quantity: "10" });
    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await setQuoteStatus(s.ctx, quote.id, "WON");
    const [job] = await createJobsFromQuote(s.ctx, quote.id, { lines: [{ lineId: line.id, quantity: "10", dueDate: "2099-05-01", assemblyMode: "ONE_JOB" }] });
    expect((await getJob(s.ctx, job.id)).materials.map((m) => m.quantityPer)).toEqual(["6", "0.5", "0.5"]);
  });
});

describe("isolation", () => {
  it("one company can't read, change or use another's quote materials", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const quote = await createQuote(a.ctx, a.customer.id);
    const line = await addLine(a.ctx, quote.id, a.A.id);
    const row = (await getQuote(a.ctx, quote.id)).lines[0].materials[0];
    await expect(updateQuoteMaterial(b.ctx, row.id, { quantityPer: "99" })).rejects.toThrow("Material not found");
    await expect(removeQuoteMaterial(b.ctx, row.id)).rejects.toThrow("Material not found");
    await expect(addQuoteMaterial(b.ctx, line.id, { description: "x", quantityPer: "1" })).rejects.toThrow("Quote line not found");
    await expect(copyPartMaterials(b.ctx, line.id)).rejects.toThrow("Quote line not found");
    // B can't put A's purchased part on its own quote
    const bQuote = await createQuote(b.ctx, b.customer.id);
    const bLine = await addFreeformLine(b.ctx, bQuote.id, { freeformDescription: "x" });
    await expect(addQuoteMaterial(b.ctx, bLine.id, { partId: a.bar.id, quantityPer: "1" })).rejects.toThrow("Part not found");
    expect((await getQuote(a.ctx, quote.id)).lines[0].materials[0].quantityPer).toBe("6");
  });
});
