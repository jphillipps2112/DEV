import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, getPart, updatePart } from "@/server/services/parts";
import { addPartOperation } from "@/server/services/bom";
import { createJob, getJob } from "@/server/services/jobs";
import { completeStep } from "@/server/services/shop-floor";
import { getPartStock } from "@/server/services/inventory";
import { createSupplier } from "@/server/services/suppliers";
import { addPoLine, createPurchaseOrder, markOrdered, receivePoLine } from "@/server/services/purchasing";
import { buyOutsideSteps, makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const shopCtx = async () => ({ ...(await makeCompany("A")), userName: "Pat", timeZone: "UTC" });
const outsideStep = { kind: "OUTSIDE", description: "Cut", costPerPiece: "3", lotCharge: "0", setupHours: "0", runMinutesPerPiece: "0" } as const;

describe("part type = how the part is usually got", () => {
  it("a purchased part can be made: it needs a routing; finished pieces go into stock at the job's cost; never on customer jobs", async () => {
    const ctx = await shopCtx();
    const customer = await createCustomer(ctx, { name: "Dayton", paymentTerms: "NET_30" });
    const pin = await createPart(ctx, { type: "PURCHASED", partNumber: "PIN-6", description: "Dowel pin", stockUnit: "ea" });

    // No routing yet: refused, with how to fix it
    await expect(createJob(ctx, { purpose: "stock", partId: pin.id, quantity: "10", dueDate: "2099-03-01" })).rejects.toThrow("give it a routing first");
    await addPartOperation(ctx, pin.id, outsideStep);
    const job = await createJob(ctx, { purpose: "stock", partId: pin.id, quantity: "10", dueDate: "2099-03-01" });
    const j = await getJob(ctx, job.id);
    expect(j.operations).toHaveLength(1);
    await buyOutsideSteps(ctx, job.id); // the outside cost reaches the job when its PO line is received
    await completeStep(ctx, j.operations[0].id, "10", true);
    expect(await getPartStock(ctx, pin.id)).toMatchObject({ onHand: "10", value: "30.00" }); // 10 × $3 outside cost

    // Still bought for customers' orders, never made on a customer job
    await expect(
      createJob(ctx, { customerId: customer.id, partId: pin.id, quantity: "5", unitPrice: "1", dueDate: "2099-03-01" }),
    ).rejects.toThrow();
  });

  it("a manufactured part can be bought on a PO and received into stock at the price paid", async () => {
    const ctx = await shopCtx();
    const vb = await createPart(ctx, { partNumber: "VB-1", description: "Valve body", stockUnit: "ea" });
    const supplier = await createSupplier(ctx, { name: "Outside Machining", contactName: "Lee" });
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    const line = await addPoLine(ctx, po.id, { partId: vb.id, quantity: "4", unitPrice: "25" });
    await markOrdered(ctx, po.id);
    await receivePoLine(ctx, line.id, { quantity: "4", lotNumber: "OM-1" });
    expect(await getPartStock(ctx, vb.id)).toMatchObject({ onHand: "4", value: "100.00" });
    expect((await getPart(ctx, vb.id)).type).toBe("MANUFACTURED");
  });

  it("a part with a routing can be switched to Purchased and keeps its routing", async () => {
    const ctx = await shopCtx();
    const p = await createPart(ctx, { partNumber: "SP-1", description: "Spacer", stockUnit: "ea" });
    await addPartOperation(ctx, p.id, outsideStep);
    await updatePart(ctx, p.id, { type: "PURCHASED", partNumber: "SP-1", description: "Spacer", stockUnit: "ea" });
    expect((await getPart(ctx, p.id)).type).toBe("PURCHASED");
    const job = await createJob(ctx, { purpose: "stock", partId: p.id, quantity: "2", dueDate: "2099-03-01" });
    expect((await getJob(ctx, job.id)).operations).toHaveLength(1);
  });
});
