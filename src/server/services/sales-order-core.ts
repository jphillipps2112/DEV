import { tenantDb } from "../db/tenant";
import { defaultShipTo, type Address } from "./customer-locations";
import { UserFacingError } from "./errors";
import { withNextNumber } from "./numbering";
import type { AuthContext } from "../auth/sessions";

/**
 * Writes a sales order and its lines (numbered SO-1001…, lines 1, 2, 3…). The ship-to address
 * and payment terms are copied from the customer. Used by the sales order screens and by the
 * shortcuts that make jobs straight away (a won quote's "make jobs now", New job).
 */

type Ctx = Pick<AuthContext, "companyId" | "role"> & { userName?: string };

export const FIRST_SO_NUMBER = 1001;
export const salesOrderLabel = (n: number) => `SO-${n}`;

export type OrderHeader = {
  customerId: string;
  quoteId?: string | null;
  customerPo?: string | null;
  needBy?: Date | null;
  promiseDate?: Date | null;
  notes?: string | null;
  /** Ship-to to use instead of the customer's default location (e.g. the won quote's address). */
  shipTo?: Address | null;
};

export type OrderLineData = {
  partId?: string | null;
  freeformNumber?: string | null;
  freeformDescription?: string | null;
  quoteLineId?: string | null;
  quantity: number;
  unitPrice: string;
  needBy?: Date | null;
  promiseDate?: Date | null;
  notes?: string | null;
  /** Flat charges copied from the quote line. */
  charges?: { miscChargeId: string | null; description: string; amount: string }[];
};

export async function createOrderRecord(ctx: Ctx, header: OrderHeader, lines: OrderLineData[]) {
  const t = tenantDb(ctx.companyId);
  const customer = await t.customer.findFirst({ where: { id: header.customerId } });
  if (!customer) throw new UserFacingError("Customer not found.");
  if (!customer.active) throw new UserFacingError("That customer is archived.");
  const to = header.shipTo ?? (await defaultShipTo(t, customer.id));
  return withNextNumber(
    async () => (await t.salesOrder.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
    FIRST_SO_NUMBER,
    (number) =>
      t.$transaction(async (tx) => {
        const order = await tx.salesOrder.create({
          data: {
            companyId: ctx.companyId,
            number,
            customerId: customer.id,
            quoteId: header.quoteId ?? null,
            customerPo: header.customerPo ?? null,
            needBy: header.needBy ?? null,
            promiseDate: header.promiseDate ?? null,
            notes: header.notes ?? null,
            shipToName: to.name ?? customer.name,
            shipToLine1: to.line1,
            shipToLine2: to.line2,
            shipToCity: to.city,
            shipToState: to.state,
            shipToPostal: to.postalCode,
            shipToCountry: to.country,
            paymentTerms: customer.paymentTerms,
            enteredByName: ctx.userName ?? null,
          },
        });
        const created = [];
        for (const [i, l] of lines.entries()) {
          const line = await tx.salesOrderLine.create({
              data: {
                companyId: ctx.companyId,
                salesOrderId: order.id,
                lineNumber: i + 1,
                partId: l.partId ?? null,
                freeformNumber: l.partId ? null : (l.freeformNumber ?? null),
                freeformDescription: l.partId ? null : (l.freeformDescription ?? null),
                quoteLineId: l.quoteLineId ?? null,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                needBy: l.needBy ?? header.needBy ?? null,
                promiseDate: l.promiseDate ?? header.promiseDate ?? null,
                notes: l.notes ?? null,
              },
            });
          if (l.charges?.length) {
            await tx.salesOrderLineCharge.createMany({
              data: l.charges.map((c) => ({ companyId: ctx.companyId, salesOrderLineId: line.id, ...c })),
            });
          }
          created.push(line);
        }
        return { order, lines: created };
      }),
  );
}

/** Undoes a just-created order when making its jobs failed (shortcuts only). */
export async function discardOrderRecord(ctx: Ctx, orderId: string) {
  const t = tenantDb(ctx.companyId);
  await t.$transaction(async (tx) => {
    const lines = await tx.salesOrderLine.findMany({ where: { companyId: ctx.companyId, salesOrderId: orderId }, select: { id: true } });
    const used = await tx.job.count({ where: { companyId: ctx.companyId, salesOrderLineId: { in: lines.map((l) => l.id) } } });
    if (used) return;
    await tx.salesOrderLine.deleteMany({ where: { companyId: ctx.companyId, salesOrderId: orderId } });
    await tx.salesOrder.deleteMany({ where: { companyId: ctx.companyId, id: orderId } });
  });
}
