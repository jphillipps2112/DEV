import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addLine, addQuantity, createQuote, getQuote, setQuoteStatus } from "@/server/services/quotes";
import { cancelSalesOrder, createSalesOrderFromQuote, quotesToOrder } from "@/server/services/sales-orders";
import { UserFacingError } from "@/server/services/errors";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat", timeZone: "UTC" };
  const dayton = await createCustomer(ctx, { name: `${name} Dayton Hydraulics`, paymentTerms: "NET_30" });
  const acme = await createCustomer(ctx, { name: `${name} Acme Pumps`, paymentTerms: "NET_30" });
  const valve = await createPart(ctx, { customerId: dayton.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  const pump = await createPart(ctx, { customerId: acme.id, partNumber: "PH-9", description: "Pump housing" });
  return { ctx, dayton, acme, valve, pump };
}

async function quoteFor(ctx: Awaited<ReturnType<typeof shop>>["ctx"], customerId: string, partId: string, status: "DRAFT" | "SENT" | "WON" | "LOST") {
  const q = await createQuote(ctx, customerId);
  const line = await addLine(ctx, q.id, partId);
  await addQuantity(ctx, line.id, { quantity: "10", unitPriceOverride: "50" });
  if (status !== "DRAFT") await setQuoteStatus(ctx, q.id, "SENT");
  if (status === "WON" || status === "LOST") await setQuoteStatus(ctx, q.id, status);
  return { quote: q, line };
}

describe("sales order from a quote, starting in Sales orders", () => {
  it("lists sent and won quotes not yet on an order, searchable by number, customer and part", async () => {
    const s = await shop();
    const sent = await quoteFor(s.ctx, s.dayton.id, s.valve.id, "SENT"); // Q-1001
    const won = await quoteFor(s.ctx, s.acme.id, s.pump.id, "WON"); // Q-1002
    await quoteFor(s.ctx, s.dayton.id, s.valve.id, "DRAFT"); // not offered
    await quoteFor(s.ctx, s.dayton.id, s.valve.id, "LOST"); // not offered

    const all = await quotesToOrder(s.ctx);
    expect(all.map((q) => [q.number, q.status, q.lines])).toEqual([[1002, "WON", ["PH-9"]], [1001, "SENT", ["VB-1 Rev A"]]]);
    expect((await quotesToOrder(s.ctx, { q: "q-1001" })).map((q) => q.id)).toEqual([sent.quote.id]);
    expect((await quotesToOrder(s.ctx, { q: "pump" })).map((q) => q.id)).toEqual([won.quote.id]);
    expect((await quotesToOrder(s.ctx, { q: "dayton valve" })).map((q) => q.id)).toEqual([sent.quote.id]);
    expect((await quotesToOrder(s.ctx, { customerId: s.acme.id })).map((q) => q.id)).toEqual([won.quote.id]);
  });

  it("a sent quote becomes won when its order is made; it then leaves the list until that order is cancelled", async () => {
    const s = await shop();
    const { quote, line } = await quoteFor(s.ctx, s.dayton.id, s.valve.id, "SENT");
    const { order, jobs } = await createSalesOrderFromQuote(s.ctx, quote.id, {
      customerPo: "PO-7", makeJobs: true, lines: [{ lineId: line.id, quantity: "10", dueDate: "2099-05-01" }],
    });
    expect(jobs).toHaveLength(1);
    expect((await getQuote(s.ctx, quote.id)).status).toBe("WON");
    expect(await quotesToOrder(s.ctx)).toEqual([]);

    // Without jobs, too
    const second = await quoteFor(s.ctx, s.dayton.id, s.valve.id, "SENT");
    await createSalesOrderFromQuote(s.ctx, second.quote.id, { makeJobs: false, lines: [{ lineId: second.line.id, quantity: "10", dueDate: "2099-05-01" }] });
    expect((await getQuote(s.ctx, second.quote.id)).status).toBe("WON");

    // A cancelled order frees its quote for a new one (its jobs must be cancelled first, as before)
    const { cancelJob } = await import("@/server/services/jobs");
    await cancelJob(s.ctx, jobs[0].id);
    await cancelSalesOrder(s.ctx, order.id);
    expect((await quotesToOrder(s.ctx)).map((q) => q.id)).toEqual([quote.id]);
  });

  it("refuses draft and lost quotes, other companies' quotes, and Shop Floor", async () => {
    const s = await shop();
    const draft = await quoteFor(s.ctx, s.dayton.id, s.valve.id, "DRAFT");
    const lost = await quoteFor(s.ctx, s.dayton.id, s.valve.id, "LOST");
    for (const x of [draft, lost]) {
      await expect(
        createSalesOrderFromQuote(s.ctx, x.quote.id, { lines: [{ lineId: x.line.id, quantity: "10", dueDate: "2099-05-01" }] }),
      ).rejects.toThrow("Only sent or won quotes can become sales orders.");
    }
    const b = await shop("B");
    const sent = await quoteFor(s.ctx, s.dayton.id, s.valve.id, "SENT");
    expect(await quotesToOrder(b.ctx)).toEqual([]);
    await expect(
      createSalesOrderFromQuote(b.ctx, sent.quote.id, { lines: [{ lineId: sent.line.id, quantity: "10", dueDate: "2099-05-01" }] }),
    ).rejects.toThrow(UserFacingError);
    expect((await getQuote(s.ctx, sent.quote.id)).status).toBe("SENT");
    await expect(quotesToOrder({ ...s.ctx, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });
});
