import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { Prisma } from "@/generated/prisma/client";
import { createPart, createRevision, setPartActive, updatePart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import {
  addBomLine, addPartOperation, explodePart, getPartStructure, movePartOperation,
  removeBomLine, removePartOperation, updateBomLine, updatePartOperation,
} from "@/server/services/bom";
import { explode, wouldCreateLoop, type BomPart } from "@/server/services/bom-math";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** Part A (assembly) = 1 × B + 2 × C + 4 screws; B = 6 in of round bar; C = 0.25 sheet. */
async function assembly() {
  const a = await makeCompany();
  const bar = await createPart(a, {
    type: "PURCHASED", partNumber: "RB-1.0", description: "Round bar 1.0 in",
    stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", unitCost: "86.40", // $0.60 per inch
  });
  const sheet = await createPart(a, { type: "PURCHASED", partNumber: "SH-10GA", description: "10 ga sheet", stockUnit: "sheet", unitCost: "120" });
  const screw = await createPart(a, {
    type: "PURCHASED", partNumber: "SHCS-1/4", description: "Cap screw",
    stockUnit: "ea", buyUnit: "box", buyToStockFactor: "100", unitCost: "12.50", // $0.125 each
  });
  const A = await createPart(a, { partNumber: "PART-A", description: "Assembly" });
  const B = await createPart(a, { partNumber: "PART-B", description: "Shaft" });
  const C = await createPart(a, { partNumber: "PART-C", description: "Bracket" });
  await addBomLine(a, A.id, { componentPartId: B.id, quantityPer: "1" });
  await addBomLine(a, A.id, { componentPartId: C.id, quantityPer: "2" });
  await addBomLine(a, A.id, { componentPartId: screw.id, quantityPer: "4" });
  await addBomLine(a, B.id, { componentPartId: bar.id, quantityPer: "6" });
  await addBomLine(a, C.id, { componentPartId: sheet.id, quantityPer: "0.25" });
  return { a, A, B, C, bar, sheet, screw };
}

describe("bill of materials maths (hand-checked)", () => {
  const part = (id: string, type: BomPart["type"], factor: string, cost: string | null): BomPart => ({
    id, type, stockUnit: "ea", buyToStockFactor: factor, unitCost: cost,
  });

  it("multiplies quantities down the levels and costs purchased parts per stock unit", () => {
    const parts = new Map([
      ["A", part("A", "MANUFACTURED", "1", null)],
      ["B", part("B", "MANUFACTURED", "1", null)],
      ["bar", part("bar", "PURCHASED", "144", "86.40")],
      ["nut", part("nut", "PURCHASED", "1", "0.1")],
    ]);
    const edges = [
      { parentPartId: "A", componentPartId: "B", quantityPer: "2" },
      { parentPartId: "B", componentPartId: "bar", quantityPer: "6" },
      { parentPartId: "B", componentPartId: "nut", quantityPer: "3" },
    ];
    const r = explode("A", edges, parts);
    expect(r.rows.map((x) => [x.partId, x.level, x.quantityPerTop.toString()])).toEqual([
      ["B", 1, "2"], ["bar", 2, "12"], ["nut", 2, "6"],
    ]);
    // 12 in × ($86.40 / 144 in = $0.60) = $7.20; 6 × $0.10 = $0.60
    expect(r.rows[1].extendedCost?.toString()).toBe("7.2");
    expect(r.materialCost.toString()).toBe("7.8");
    expect(r.missingCost).toBe(0);
  });

  it("stays exact where floating point would not (0.1 + 0.2)", () => {
    const parts = new Map([["x", part("x", "PURCHASED", "3", "1")], ["y", part("y", "PURCHASED", "1", "0.2")]]);
    const r = explode("T", [
      { parentPartId: "T", componentPartId: "x", quantityPer: "0.3" }, // 0.3 × 1/3 = 0.1
      { parentPartId: "T", componentPartId: "y", quantityPer: "1" },
    ], parts);
    expect(r.materialCost.toDecimalPlaces(10).toString()).toBe("0.3");
  });

  it("counts purchased parts with no cost instead of guessing", () => {
    const parts = new Map([["x", part("x", "PURCHASED", "1", null)]]);
    const r = explode("T", [{ parentPartId: "T", componentPartId: "x", quantityPer: "5" }], parts);
    expect(r.missingCost).toBe(1);
    expect(r.rows[0].extendedCost).toBeNull();
    expect(r.materialCost.toString()).toBe("0");
  });

  it("detects loops, direct and deep", () => {
    const edges = [
      { parentPartId: "A", componentPartId: "B", quantityPer: "1" },
      { parentPartId: "B", componentPartId: "C", quantityPer: "1" },
    ];
    expect(wouldCreateLoop("A", "A", edges)).toBe(true);
    expect(wouldCreateLoop("C", "A", edges)).toBe(true); // A → B → C → A
    expect(wouldCreateLoop("B", "A", edges)).toBe(true);
    expect(wouldCreateLoop("A", "C", edges)).toBe(false); // A may also use C directly
    expect(wouldCreateLoop("D", "A", edges)).toBe(false);
    // explode refuses bad data rather than looping forever
    const parts = new Map(["A", "B"].map((id) => [id, part(id, "MANUFACTURED", "1", null)]));
    expect(() => explode("A", [...edges.slice(0, 1), { parentPartId: "B", componentPartId: "A", quantityPer: "1" }], parts)).toThrow(/loop/);
  });
});

describe("bill of materials", () => {
  it("builds a multi-level assembly and rolls up the material cost", async () => {
    const { a, A, B } = await assembly();
    const s = await getPartStructure(a, A.id);
    expect(s.bomLines.map((l) => [l.component.partNumber, l.quantityPer.toString()])).toEqual([
      ["PART-B", "1"], ["PART-C", "2"], ["SHCS-1/4", "4"],
    ]);
    expect((await getPartStructure(a, B.id)).usedIn.map((l) => l.parent.partNumber)).toEqual(["PART-A"]);

    const x = await explodePart(a, A.id);
    expect(x.rows.map((r) => `${r.level}:${r.part.partNumber}×${r.quantityPerTop}`)).toEqual([
      "1:PART-B×1", "2:RB-1.0×6", "1:PART-C×2", "2:SH-10GA×0.5", "1:SHCS-1/4×4",
    ]);
    // 6 in × $0.60 = $3.60; 0.5 sheet × $120 = $60.00; 4 × $0.125 = $0.50 → $64.10
    expect(x.materialCost.toFixed(2)).toBe("64.10");
    expect(x.missingCost).toBe(0);
  });

  it("refuses loops, duplicates, purchased parents, archived components and bad quantities", async () => {
    const { a, A, B, C, bar } = await assembly();
    await expect(addBomLine(a, B.id, { componentPartId: A.id, quantityPer: "1" })).rejects.toThrow(/loop/);
    await expect(addBomLine(a, A.id, { componentPartId: A.id, quantityPer: "1" })).rejects.toThrow(/loop/);
    const D = await createPart(a, { partNumber: "PART-D", description: "Sub" });
    await addBomLine(a, C.id, { componentPartId: D.id, quantityPer: "1" });
    await expect(addBomLine(a, D.id, { componentPartId: A.id, quantityPer: "1" })).rejects.toThrow(/loop/); // A → C → D → A
    await expect(addBomLine(a, A.id, { componentPartId: B.id, quantityPer: "3" })).rejects.toThrow(/already/);
    // A purchased part may have a BOM (it can be made too), but B already contains the bar: a loop
    await expect(addBomLine(a, bar.id, { componentPartId: B.id, quantityPer: "1" })).rejects.toThrow(/contain itself/);
    await expect(addBomLine(a, A.id, { componentPartId: D.id, quantityPer: "0" })).rejects.toThrow();
    await expect(addBomLine(a, A.id, { componentPartId: D.id, quantityPer: "-1" })).rejects.toThrow();
    await setPartActive(a, D.id, false);
    await expect(addBomLine(a, B.id, { componentPartId: D.id, quantityPer: "1" })).rejects.toThrow(/archived/);
    // The same component in two different assemblies is fine (not a loop)
    await expect(addBomLine(a, B.id, { componentPartId: bar.id, quantityPer: "1" })).rejects.toThrow(/already/);
    const E = await createPart(a, { partNumber: "PART-E", description: "Other" });
    await expect(addBomLine(a, E.id, { componentPartId: B.id, quantityPer: "1" })).resolves.toBeTruthy();
  });

  it("refuses two people building a loop at the same moment", async () => {
    const a = await makeCompany();
    const X = await createPart(a, { partNumber: "X", description: "X" });
    const Y = await createPart(a, { partNumber: "Y", description: "Y" });
    const results = await Promise.allSettled([
      addBomLine(a, X.id, { componentPartId: Y.id, quantityPer: "1" }),
      addBomLine(a, Y.id, { componentPartId: X.id, quantityPer: "1" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.bomLine.count({ where: { companyId: a.companyId } })).toBe(1);
  });

  it("changes and removes component lines, keeping quantities exact", async () => {
    const { a, A } = await assembly();
    const [lineB] = (await getPartStructure(a, A.id)).bomLines;
    await updateBomLine(a, lineB.id, { quantityPer: "1.123456", notes: "Press fit" });
    const after = (await getPartStructure(a, A.id)).bomLines[0];
    expect(after.quantityPer.toString()).toBe("1.123456");
    expect(after.notes).toBe("Press fit");
    await removeBomLine(a, lineB.id);
    expect((await getPartStructure(a, A.id)).bomLines).toHaveLength(2);
  });

  it("a part with components can become purchased (usually bought) and keeps its BOM", async () => {
    const { a, A } = await assembly();
    await updatePart(a, A.id, { type: "PURCHASED", partNumber: "PART-A", description: "Assembly" });
    expect((await getPartStructure(a, A.id)).bomLines.length).toBeGreaterThan(0);
  });
});

describe("standard routing", () => {
  it("adds, orders and removes steps; outside steps keep a usual cost", async () => {
    const a = await makeCompany();
    const wc = await createWorkCenter(a, { name: "Haas VF-2", hourlyRate: "95" });
    const p = await createPart(a, { partNumber: "R-1", description: "Routed part" });
    const s1 = await addPartOperation(a, p.id, { kind: "WORK_CENTER", workCenterId: wc.id, description: "Op 1", setupHours: "1.5", runMinutesPerPiece: "4.25" });
    const s2 = await addPartOperation(a, p.id, {
      kind: "OUTSIDE", description: "Anodize", vendor: "Acme Plating", costPerPiece: "1.2345", lotCharge: "75", setupHours: "3", runMinutesPerPiece: "",
    });
    expect([s1.sequence, s2.sequence]).toEqual([10, 20]);
    expect(s2.setupHours.toString()).toBe("0"); // not used for outside steps
    expect(s2.costPerPiece.toString()).toBe("1.2345");
    await movePartOperation(a, s2.id, "up");
    expect((await getPartStructure(a, p.id)).operations.map((o) => o.description)).toEqual(["Anodize", "Op 1"]);
    await movePartOperation(a, s2.id, "up"); // already first: nothing happens
    await removePartOperation(a, s1.id);
    expect((await getPartStructure(a, p.id)).operations).toHaveLength(1);
    await expect(addPartOperation(a, p.id, { kind: "WORK_CENTER", setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow();
    await expect(addPartOperation(a, p.id, { kind: "OUTSIDE", setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow();
  });

  it("edits steps in place: only the fields sent, only fields of that kind; inactive revisions are locked", async () => {
    const a = await makeCompany();
    const wc = await createWorkCenter(a, { name: "Mill", hourlyRate: "95" });
    const p = await createPart(a, { partNumber: "E-1", revision: "A", description: "Edited" });
    const mill = await addPartOperation(a, p.id, { kind: "WORK_CENTER", workCenterId: wc.id, description: "Rough", setupHours: "1", runMinutesPerPiece: "4" });
    const out = await addPartOperation(a, p.id, { kind: "OUTSIDE", description: "Anodize", costPerPiece: "1", lotCharge: "50", setupHours: "", runMinutesPerPiece: "" });
    await updatePartOperation(a, mill.id, { runMinutesPerPiece: "3.5", costPerPiece: "9" }); // cost is ignored on an in-house step
    await updatePartOperation(a, out.id, { vendor: "Acme Plating", costPerPiece: "1.2345", setupHours: "2" }); // setup ignored
    const [m, o] = (await getPartStructure(a, p.id)).operations;
    expect([m.description, m.setupHours.toString(), m.runMinutesPerPiece.toString(), m.costPerPiece.toString()]).toEqual(["Rough", "1", "3.5", "0"]);
    expect([o.vendor, o.costPerPiece.toString(), o.lotCharge.toString(), o.setupHours.toString()]).toEqual(["Acme Plating", "1.2345", "50", "0"]);
    await expect(updatePartOperation(a, out.id, { description: "" })).rejects.toThrow("Describe the service");
    await expect(updatePartOperation(a, mill.id, { setupHours: "x" })).rejects.toThrow();
    // An inactive revision is read-only
    await db.part.update({ where: { id: p.id }, data: { revisionStatus: "INACTIVE" } });
    await expect(updatePartOperation(a, mill.id, { setupHours: "2" })).rejects.toThrow(UserFacingError);
  });

  it("purchased parts can have a routing too (sometimes made in house)", async () => {
    const a = await makeCompany();
    const p = await createPart(a, { type: "PURCHASED", partNumber: "B", description: "Bought" });
    await addPartOperation(a, p.id, { kind: "OUTSIDE", description: "Cut", setupHours: "", runMinutesPerPiece: "" });
    expect((await getPartStructure(a, p.id)).operations).toHaveLength(1);
  });

  it("a new revision copies the routing and bill of materials", async () => {
    const { a, A } = await assembly();
    const wc = await createWorkCenter(a, { name: "Assembly bench", hourlyRate: "60" });
    await addPartOperation(a, A.id, { kind: "WORK_CENTER", workCenterId: wc.id, setupHours: "0.5", runMinutesPerPiece: "12" });
    const revB = await createRevision(a, A.id, "B");
    const s = await getPartStructure(a, revB.id);
    expect(s.operations).toHaveLength(1);
    expect(s.bomLines.map((l) => l.component.partNumber)).toEqual(["PART-B", "PART-C", "SHCS-1/4"]);
    expect((await explodePart(a, revB.id)).materialCost.toFixed(2)).toBe("64.10");
  });

  it("is off limits to Shop Floor", async () => {
    const { a, A } = await assembly();
    const floor = { ...a, role: "SHOP_FLOOR" as const };
    await expect(getPartStructure(floor, A.id)).rejects.toThrow(ForbiddenError);
    await expect(explodePart(floor, A.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("routing and BOM data isolation", () => {
  it("a company can't read, change or use another company's parts, steps or components", async () => {
    const { a, A, B } = await assembly();
    const other = await makeCompany("Other");
    const mine = await createPart(other, { partNumber: "MINE", description: "Other's" });
    const wcA = await createWorkCenter(a, { name: "Lathe", hourlyRate: "80" });
    const step = await addPartOperation(a, A.id, { kind: "WORK_CENTER", workCenterId: wcA.id, setupHours: "1", runMinutesPerPiece: "1" });
    const [line] = (await getPartStructure(a, A.id)).bomLines;

    // Other company can't use A's parts in its BOM, or its own parts in A's
    await expect(addBomLine(other, mine.id, { componentPartId: B.id, quantityPer: "1" })).rejects.toThrow(UserFacingError);
    await expect(addBomLine(other, A.id, { componentPartId: mine.id, quantityPer: "1" })).rejects.toThrow(UserFacingError);
    await expect(addBomLine(a, A.id, { componentPartId: mine.id, quantityPer: "1" })).rejects.toThrow(UserFacingError);
    // ...or another company's work center
    await expect(addPartOperation(other, mine.id, { kind: "WORK_CENTER", workCenterId: wcA.id, setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow(UserFacingError);
    // ...or read, change or remove A's lines and steps
    expect((await getPartStructure(other, A.id)).bomLines).toHaveLength(0);
    await expect(explodePart(other, A.id)).rejects.toThrow(UserFacingError);
    await expect(updateBomLine(other, line.id, { quantityPer: "99" })).rejects.toThrow(UserFacingError);
    await expect(removeBomLine(other, line.id)).rejects.toThrow(UserFacingError);
    await expect(removePartOperation(other, step.id)).rejects.toThrow(UserFacingError);
    await expect(movePartOperation(other, step.id, "down")).rejects.toThrow(UserFacingError);
    await expect(updatePartOperation(other, step.id, { setupHours: "9" })).rejects.toThrow(UserFacingError);
    expect((await getPartStructure(a, A.id)).bomLines).toHaveLength(3);
    expect((await getPartStructure(a, A.id)).operations).toHaveLength(1);
  });

  it("the database refuses a component or step linked across companies", async () => {
    const { a, A } = await assembly();
    const other = await makeCompany("Other");
    const mine = await createPart(other, { partNumber: "MINE", description: "Other's" });
    await expect(
      db.bomLine.create({ data: { companyId: a.companyId, parentPartId: A.id, componentPartId: mine.id, sequence: 99, quantityPer: new Prisma.Decimal(1) } }),
    ).rejects.toThrow(/foreign key/i);
    await expect(
      db.partOperation.create({ data: { companyId: other.companyId, partId: A.id, sequence: 1, kind: "OUTSIDE" } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
