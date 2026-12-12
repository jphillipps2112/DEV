import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation, getPartStructure } from "@/server/services/bom";
import { addLine, addOperation, addQuantity, createQuote, getQuote, setQuoteStatus, updateOperation, updateOutsideService } from "@/server/services/quotes";
import { addQuoteMaterial, removeQuoteMaterial, updateQuoteMaterial } from "@/server/services/quote-materials";
import { partMasterDiff, partMasterDiffs, suggestRevision, updatePartFromQuote } from "@/server/services/quote-part-master";
import { tenantDb } from "@/server/db/tenant";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** BRK-100 Rev A: Lathe (1 h setup, 6 min) then heat treat outside; 6 in of bar (used at the lathe step) and 2 screws. */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Robin" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR", description: "Bar", stockUnit: "in", unitCost: "0.5" });
  const screw = await createPart(ctx, { type: "PURCHASED", partNumber: "SCREW", description: "Screw", stockUnit: "ea", unitCost: "0.1" });
  const washer = await createPart(ctx, { type: "PURCHASED", partNumber: "WASHER", description: "Washer", stockUnit: "ea", unitCost: "0.05" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "BRK-100", revision: "A", description: "Bracket" });
  const turn = await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6", description: "Turn" });
  await addPartOperation(ctx, part.id, { kind: "OUTSIDE", description: "Heat treat", vendor: "Heat Co", costPerPiece: "2", lotCharge: "25", setupHours: "", runMinutesPerPiece: "" });
  await addBomLine(ctx, part.id, { componentPartId: bar.id, quantityPer: "6", operationId: turn.id });
  await addBomLine(ctx, part.id, { componentPartId: screw.id, quantityPer: "2" });
  const quote = await createQuote(ctx, customer.id);
  const line = await addLine(ctx, quote.id, part.id);
  await addQuantity(ctx, line.id, { quantity: "10" });
  return { ctx, customer, lathe, mill, bar, screw, washer, part, quote, line };
}

describe("quote vs part master", () => {
  it("lists what a quote line changed, and sends it back as a draft revision once won", async () => {
    const { ctx, mill, washer, part, quote, line } = await shop();
    expect(await partMasterDiff(ctx, line.id)).toEqual({ routing: [], materials: [], notSentBack: [] });
    expect((await partMasterDiffs(ctx, quote.id)).size).toBe(0);

    // Estimating changes the copy on the quote.
    const q = await getQuote(ctx, quote.id);
    const [turn] = q.lines[0].operations;
    await updateOperation(ctx, turn.id, { description: "Turn", setupHours: "1.5", runMinutesPerPiece: "6" });
    await updateOutsideService(ctx, q.lines[0].outside[0].id, { description: "Heat treat", vendor: "Heat Co", costPerPiece: "2.5", lotCharge: "25" });
    await addOperation(ctx, line.id, { workCenterId: mill.id, description: "Drill", setupHours: "0.5", runMinutesPerPiece: "2" });
    const barRow = q.lines[0].materials.find((m) => m.description.startsWith("BAR"))!;
    const screwRow = q.lines[0].materials.find((m) => m.description.startsWith("SCREW"))!;
    await updateQuoteMaterial(ctx, barRow.id, { quantityPer: "6.5", unitCost: "0.5" });
    await removeQuoteMaterial(ctx, screwRow.id);
    await addQuoteMaterial(ctx, line.id, { partId: washer.id, quantityPer: "1" });
    await addQuoteMaterial(ctx, line.id, { description: "Shim stock", unit: "ea", quantityPer: "1", unitCost: "3" });

    const diff = (await partMasterDiffs(ctx, quote.id)).get(line.id)!;
    expect(diff.routing).toEqual([
      "Step 10 (Lathe): setup 1 → 1.5 h",
      "Step 20 (outside): cost $2 → $2.5/pc",
      "Step 30 added: Mill: Drill",
    ]);
    expect(diff.materials).toEqual([
      "BAR — Bar: 6 → 6.5 in per piece",
      "Added: WASHER — Washer 1 ea per piece",
      "Removed: SCREW — Screw",
    ]);
    expect(diff.notSentBack).toEqual(["Added: Shim stock 1 ea per piece (typed in, not a part: add it as a part to send it back)"]);

    // Only won quotes send back.
    await expect(updatePartFromQuote(ctx, line.id, { revision: "B" })).rejects.toThrow("Win the quote first");
    await setQuoteStatus(ctx, quote.id, "SENT");
    await setQuoteStatus(ctx, quote.id, "WON");
    expect(await suggestRevision(ctx, part.id)).toBe("B");
    await expect(updatePartFromQuote(ctx, line.id, { revision: "A" })).rejects.toThrow();

    const made = await updatePartFromQuote(ctx, line.id, { revision: "B" });
    expect(made.label).toBe("BRK-100 Rev B");
    const rev = await tenantDb(ctx.companyId).part.findFirstOrThrow({ where: { id: made.id } });
    expect([rev.revisionStatus, rev.revisionNote]).toEqual(["DRAFT", "From quote Q-1001"]);
    const s = await getPartStructure(ctx, made.id);
    expect(s.operations.map((o) => [o.sequence, o.kind, o.workCenter?.name ?? o.vendor, o.description, o.setupHours.toString(), o.costPerPiece.toString()])).toEqual([
      [10, "WORK_CENTER", "Lathe", "Turn", "1.5", "0"],
      [20, "OUTSIDE", "Heat Co", "Heat treat", "0", "2.5"],
      [30, "WORK_CENTER", "Mill", "Drill", "0.5", "0"],
    ]);
    const bom = s.bomLines.map((b) => [b.component.partNumber, b.quantityPer.toString(), b.operationId === s.operations[0].id]);
    expect(bom).toEqual([["BAR", "6.5", true], ["WASHER", "1", false]]);
    // The active revision is untouched; the line remembers where it went and can't be sent twice.
    const orig = await getPartStructure(ctx, part.id);
    expect(orig.operations[0].setupHours.toString()).toBe("1");
    expect(orig.bomLines).toHaveLength(2);
    expect((await tenantDb(ctx.companyId).quoteLine.findFirstOrThrow({ where: { id: line.id } })).sentToPartId).toBe(made.id);
    await expect(updatePartFromQuote(ctx, line.id, { revision: "C" })).rejects.toThrow("Already sent to the part master as BRK-100 Rev B");
    expect(await suggestRevision(ctx, part.id)).toBe("C");
  });

  it("refuses a won line that matches its part, and another company's line", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await setQuoteStatus(a.ctx, a.quote.id, "SENT");
    await setQuoteStatus(a.ctx, a.quote.id, "WON");
    await expect(updatePartFromQuote(a.ctx, a.line.id, { revision: "B" })).rejects.toThrow("Nothing on this line differs");
    await expect(partMasterDiff(b.ctx, a.line.id)).rejects.toThrow("Quote line not found");
    await expect(updatePartFromQuote(b.ctx, a.line.id, { revision: "B" })).rejects.toThrow("Quote line not found");
    expect((await partMasterDiffs(b.ctx, a.quote.id)).size).toBe(0);
  });
});
