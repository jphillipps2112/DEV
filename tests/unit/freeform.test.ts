import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, getPart, listParts } from "@/server/services/parts";
import { createWorkCenter, updateWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation, getPartStructure } from "@/server/services/bom";
import {
  addFreeformLine, addLine, addOperation, addOutsideService, addQuantity, createQuote, getQuote,
  setQuoteStatus, updateFreeformLine,
} from "@/server/services/quotes";
import { addJobOperation, createJob, getJob, listJobs, updateFreeformJob } from "@/server/services/jobs";
import { saveJobAsPart, saveQuoteLineAsPart } from "@/server/services/save-as-part";
import { UserFacingError } from "@/server/services/errors";
import { createJobsFromQuote } from "@/server/services/sales-orders";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40" });
  return { ctx, customer, mill, deburr };
}

describe("adding a part to a quote copies its routing and material cost", () => {
  it("copies steps in order at today's rates, outside services with their usual cost, and BOM material", async () => {
    const { ctx, customer, mill, deburr } = await shop();
    const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "RB", description: "Bar", stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", unitCost: "86.40" });
    const sheet = await createPart(ctx, { type: "PURCHASED", partNumber: "SH", description: "Sheet", stockUnit: "sheet", unitCost: "120" });
    const sub = await createPart(ctx, { partNumber: "SUB", description: "Sub-assembly" });
    await addBomLine(ctx, sub.id, { componentPartId: sheet.id, quantityPer: "0.25" });
    const part = await createPart(ctx, { customerId: customer.id, partNumber: "P-1", description: "Shaft" });
    await addBomLine(ctx, part.id, { componentPartId: bar.id, quantityPer: "6" }); // $3.60
    await addBomLine(ctx, part.id, { componentPartId: sub.id, quantityPer: "2" }); // 0.5 sheet = $60
    await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1.5", runMinutesPerPiece: "6", description: "Turn" });
    await addPartOperation(ctx, part.id, { kind: "OUTSIDE", description: "Heat treat", vendor: "HT Co", costPerPiece: "0.75", lotCharge: "50", setupHours: "", runMinutesPerPiece: "" });
    await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: deburr.id, setupHours: "0", runMinutesPerPiece: "1.5" });
    // A rate change after the routing was written: the quote uses today's rate
    await updateWorkCenter(ctx, mill.id, { name: "Mill", hourlyRate: "100" });

    const quote = await createQuote(ctx, customer.id);
    const line = await addLine(ctx, quote.id, part.id);
    const view = (await getQuote(ctx, quote.id)).lines[0];
    expect(line.materialCostPerPiece.toString()).toBe("63.6");
    expect(view.operations.map((o) => [o.sequence, o.workCenter.name, o.hourlyRate])).toEqual([[10, "Mill", "100.00"], [30, "Deburr", "40.00"]]);
    expect(view.outside.map((o) => [o.description, o.vendor, o.costPerPiece, o.lotCharge])).toEqual([["Heat treat", "HT Co", "0.75", "50.00"]]);

    // Jobs from the quote keep the order: Turn, Heat treat, Deburr
    await addQuantity(ctx, line.id, { quantity: "10" });
    await setQuoteStatus(ctx, quote.id, "SENT");
    await setQuoteStatus(ctx, quote.id, "WON");
    const [job] = await createJobsFromQuote(ctx, quote.id, { lines: [{ lineId: line.id, quantity: "10", dueDate: "2027-03-01" }] });
    const j = await getJob(ctx, job.id);
    expect(j.operations.map((o) => [o.sequence, o.kind, o.workCenter?.name ?? o.description])).toEqual([
      [10, "WORK_CENTER", "Mill"], [20, "OUTSIDE", "Heat treat"], [30, "WORK_CENTER", "Deburr"],
    ]);
  });

  it("can add a part without copying anything", async () => {
    const { ctx, customer, mill } = await shop();
    const part = await createPart(ctx, { customerId: customer.id, partNumber: "P-1", description: "Shaft" });
    await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "1" });
    const quote = await createQuote(ctx, customer.id);
    const line = await addLine(ctx, quote.id, part.id, { copyStructure: false });
    expect(line.materialCostPerPiece.toString()).toBe("0");
    expect((await getQuote(ctx, quote.id)).lines[0].operations).toHaveLength(0);
  });

  it("numbers hand-added outside services among the steps, so jobs keep the order typed", async () => {
    const { ctx, customer, mill, deburr } = await shop();
    const quote = await createQuote(ctx, customer.id);
    const line = await addFreeformLine(ctx, quote.id, { freeformDescription: "Bracket" });
    await addOperation(ctx, line.id, { workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "2" });
    await addOutsideService(ctx, line.id, { description: "Plate", costPerPiece: "1", lotCharge: "" });
    await addOperation(ctx, line.id, { workCenterId: deburr.id, setupHours: "", runMinutesPerPiece: "1" });
    await addQuantity(ctx, line.id, { quantity: "5" });
    await setQuoteStatus(ctx, quote.id, "SENT");
    await setQuoteStatus(ctx, quote.id, "WON");
    const [job] = await createJobsFromQuote(ctx, quote.id, { lines: [{ lineId: line.id, quantity: "5", dueDate: "2027-03-01" }] });
    expect((await getJob(ctx, job.id)).operations.map((o) => o.workCenter?.name ?? o.description)).toEqual(["Mill", "Plate", "Deburr"]);
  });
});

describe("quick (freeform) quote lines", () => {
  it("quotes with just a description and a typed price, and becomes a freeform job", async () => {
    const { ctx, customer } = await shop();
    const quote = await createQuote(ctx, customer.id);
    const line = await addFreeformLine(ctx, quote.id, { freeformNumber: " CUST-77 ", freeformDescription: " Bracket per sketch " });
    expect(line).toMatchObject({ partId: null, freeformNumber: "CUST-77", freeformDescription: "Bracket per sketch" });
    await addQuantity(ctx, line.id, { quantity: "50", unitPriceOverride: "12.50" });
    const view = (await getQuote(ctx, quote.id)).lines[0];
    expect(view.freeform).toBe(true);
    expect(view.part).toMatchObject({ id: null, partNumber: "CUST-77", description: "Bracket per sketch" });
    expect(view.quantities[0].price.unitPrice).toBe("12.50");
    expect(view.quantities[0].price.total).toBe("625.00");

    await updateFreeformLine(ctx, line.id, { freeformNumber: "", freeformDescription: "Bracket, rev 2 sketch" });
    expect((await getQuote(ctx, quote.id)).lines[0].part).toMatchObject({ partNumber: "", description: "Bracket, rev 2 sketch" });

    await setQuoteStatus(ctx, quote.id, "SENT");
    await expect(updateFreeformLine(ctx, line.id, { freeformDescription: "X" })).rejects.toThrow(/draft/);
    await setQuoteStatus(ctx, quote.id, "WON");
    const [job] = await createJobsFromQuote(ctx, quote.id, { lines: [{ lineId: line.id, quantity: "50", dueDate: "2027-03-01" }] });
    const j = await getJob(ctx, job.id);
    expect(j.freeform).toBe(true);
    expect(j.part).toMatchObject({ id: null, description: "Bracket, rev 2 sketch" });
    expect(j.unitPrice).toBe("12.50");
    // Searchable by description
    expect(await listJobs(ctx, { search: "rev 2" })).toHaveLength(1);
  });

  it("needs a description; part lines can't be edited as freeform", async () => {
    const { ctx, customer } = await shop();
    const quote = await createQuote(ctx, customer.id);
    await expect(addFreeformLine(ctx, quote.id, { freeformDescription: "  " })).rejects.toThrow();
    const part = await createPart(ctx, { customerId: customer.id, partNumber: "P", description: "P" });
    const line = await addLine(ctx, quote.id, part.id);
    await expect(updateFreeformLine(ctx, line.id, { freeformDescription: "X" })).rejects.toThrow(UserFacingError);
  });

  it("saves a freeform line as a part, with its steps as the routing", async () => {
    const { ctx, customer, mill } = await shop();
    const quote = await createQuote(ctx, customer.id);
    const line = await addFreeformLine(ctx, quote.id, { freeformNumber: "CUST-77", freeformDescription: "Bracket" });
    await addOperation(ctx, line.id, { workCenterId: mill.id, setupHours: "2", runMinutesPerPiece: "3.5", description: "Mill" });
    await addOutsideService(ctx, line.id, { description: "Powder coat", vendor: "Coat Co", costPerPiece: "4.1", lotCharge: "60" });

    const part = await saveQuoteLineAsPart(ctx, line.id, { partNumber: "CUST-77", revision: "A", description: "Bracket" });
    expect(part).toMatchObject({ customerId: customer.id, type: "MANUFACTURED", partNumber: "CUST-77", revision: "A" });
    const routing = (await getPartStructure(ctx, part.id)).operations;
    expect(routing.map((o) => [o.sequence, o.kind, o.description, o.setupHours.toString(), o.costPerPiece.toString()])).toEqual([
      [10, "WORK_CENTER", "Mill", "2", "0"], [20, "OUTSIDE", "Powder coat", "0", "4.1"],
    ]);
    const view = (await getQuote(ctx, quote.id)).lines[0];
    expect(view.freeform).toBe(false);
    expect(view.part.id).toBe(part.id);
    await expect(saveQuoteLineAsPart(ctx, line.id, { partNumber: "X", description: "X" })).rejects.toThrow(/already/);

    // Duplicate part number is refused; a shop part has no customer
    const line2 = await addFreeformLine(ctx, quote.id, { freeformDescription: "Again" });
    await expect(saveQuoteLineAsPart(ctx, line2.id, { partNumber: "cust-77", revision: "a", description: "Dup" })).rejects.toThrow(/already exists/);
    const shopPart = await saveQuoteLineAsPart(ctx, line2.id, { partNumber: "STD-1", description: "Std", shopPart: "on" });
    expect(shopPart.customerId).toBeNull();
  });
});

describe("jobs: existing part, quick job, or saved as a part", () => {
  it("a job for a part copies the part's routing as steps", async () => {
    const { ctx, customer, mill } = await shop();
    const part = await createPart(ctx, { customerId: customer.id, partNumber: "P-1", description: "Shaft" });
    await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1.25", runMinutesPerPiece: "4", description: "Turn" });
    await addPartOperation(ctx, part.id, { kind: "OUTSIDE", description: "Anodize", vendor: "Plating Co", setupHours: "", runMinutesPerPiece: "" });
    const job = await createJob(ctx, { customerId: customer.id, partId: part.id, quantity: "20", unitPrice: "15", dueDate: "2027-02-01" });
    const j = await getJob(ctx, job.id);
    expect(j.operations.map((o) => [o.sequence, o.kind, o.workCenter?.name ?? null, o.vendor, o.setupHours])).toEqual([
      [10, "WORK_CENTER", "Mill", null, "1.25"], [20, "OUTSIDE", null, "Plating Co", "0"],
    ]);
  });

  it("a quick job needs a description, then gets steps and can be saved as a part", async () => {
    const { ctx, customer, mill } = await shop();
    const base = { customerId: customer.id, quantity: "3", unitPrice: "200", dueDate: "2027-02-01" };
    await expect(createJob(ctx, base)).rejects.toThrow();
    const job = await createJob(ctx, { ...base, freeformNumber: "DWG-9", freeformDescription: "Weldment" });
    expect(job).toMatchObject({ partId: null, freeformNumber: "DWG-9", freeformDescription: "Weldment" });
    await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "3", runMinutesPerPiece: "45" });
    await addJobOperation(ctx, job.id, { kind: "OUTSIDE", description: "Paint", vendor: "Paint Co", setupHours: "", runMinutesPerPiece: "" });
    await updateFreeformJob(ctx, job.id, { freeformNumber: "DWG-9", freeformDescription: "Weldment, painted" });
    expect((await getJob(ctx, job.id)).part.description).toBe("Weldment, painted");

    const part = await saveJobAsPart(ctx, job.id, { partNumber: "DWG-9", description: "Weldment, painted" });
    expect(part.customerId).toBe(customer.id);
    const routing = (await getPartStructure(ctx, part.id)).operations;
    expect(routing.map((o) => [o.kind, o.workCenterId, o.vendor, o.runMinutesPerPiece.toString()])).toEqual([
      ["WORK_CENTER", mill.id, null, "45"], ["OUTSIDE", null, "Paint Co", "0"],
    ]);
    const j = await getJob(ctx, job.id);
    expect(j.freeform).toBe(false);
    expect(j.part.id).toBe(part.id);
    await expect(saveJobAsPart(ctx, job.id, { partNumber: "X", description: "X" })).rejects.toThrow(/already/);
    await expect(updateFreeformJob(ctx, job.id, { freeformDescription: "X" })).rejects.toThrow(UserFacingError);
    // The new part is a real part for the next order
    expect((await listParts(ctx, { search: "DWG-9" }))).toHaveLength(1);
    expect((await getPart(ctx, part.id)).description).toBe("Weldment, painted");
  });

  it("a job can't name a part and be refused for the wrong customer", async () => {
    const { ctx, customer } = await shop();
    const other = await createCustomer(ctx, { name: "Other", paymentTerms: "NET_30" });
    const part = await createPart(ctx, { customerId: other.id, partNumber: "O", description: "Other's" });
    await expect(
      createJob(ctx, { customerId: customer.id, partId: part.id, quantity: "1", unitPrice: "1", dueDate: "2027-02-01" }),
    ).rejects.toThrow(UserFacingError);
  });
});

describe("freeform data isolation", () => {
  it("another company can't add to, edit or save my quote lines and jobs", async () => {
    const { ctx, customer } = await shop("A");
    const { ctx: other, customer: otherCustomer } = await shop("B");
    const quote = await createQuote(ctx, customer.id);
    const line = await addFreeformLine(ctx, quote.id, { freeformDescription: "Mine" });
    const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "My job", quantity: "1", unitPrice: "1", dueDate: "2027-02-01" });

    await expect(addFreeformLine(other, quote.id, { freeformDescription: "Theirs" })).rejects.toThrow(UserFacingError);
    await expect(updateFreeformLine(other, line.id, { freeformDescription: "Theirs" })).rejects.toThrow(UserFacingError);
    await expect(saveQuoteLineAsPart(other, line.id, { partNumber: "X", description: "X" })).rejects.toThrow(UserFacingError);
    await expect(saveJobAsPart(other, job.id, { partNumber: "X", description: "X" })).rejects.toThrow(UserFacingError);
    await expect(updateFreeformJob(other, job.id, { freeformDescription: "Theirs" })).rejects.toThrow(UserFacingError);
    // ...or start a job for my customer
    await expect(createJob(other, { customerId: customer.id, freeformDescription: "X", quantity: "1", unitPrice: "1", dueDate: "2027-02-01" })).rejects.toThrow(UserFacingError);
    expect(await listJobs(other, { search: "My job" })).toHaveLength(0);
    expect(await listParts(other)).toHaveLength(0);
    // Mine are untouched
    expect((await getQuote(ctx, quote.id)).lines[0].part.description).toBe("Mine");
    expect((await getJob(ctx, job.id)).part.description).toBe("My job");
    void otherCustomer;
  });
});
