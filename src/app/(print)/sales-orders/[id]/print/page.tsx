import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getSalesOrder } from "@/server/services/sales-orders";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { partLabel } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { getLetterhead } from "@/server/services/company";
import { formatMoney } from "@/lib/money";
import { PrintButton } from "../../../print-button";
import { Letterhead, PrintFooter } from "@/components/print-footer";

export const metadata = { title: "Order acknowledgment — print" };

const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** Order acknowledgment for the customer (browser "Save as PDF"): what we'll make, at what price, by when. */
export default async function PrintSalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>You don&apos;t have access to this page.</p>;
  const { id } = await params;
  let o;
  try {
    o = await getSalesOrder(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Sales order not found.</p>;
    throw e;
  }
  const s = o.shipTo;
  const address = [s.line1, s.line2, [s.city, s.state, s.postal].filter(Boolean).join(", "), s.country].filter(Boolean);
  const letterhead = await getLetterhead(auth);
  return (
    <div className="space-y-8 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      {o.status === "CANCELLED" && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">CANCELLED</p>}
      <header className="flex items-start justify-between">
        <Letterhead letterhead={letterhead} />
        <div className="text-right">
          <p className="text-2xl font-bold tracking-wide">ORDER ACKNOWLEDGMENT</p>
          <p className="text-base font-semibold" data-testid="print-so-number">{o.label}</p>
          <p>Date: {fmtDate(o.enteredAt)}</p>
          {o.customerPo && <p>Your PO: <span className="font-semibold">{o.customerPo}</span></p>}
        </div>
      </header>
      <section className="grid grid-cols-2 gap-6">
        <div>
          <p className="font-semibold uppercase text-slate-500">Customer</p>
          <p className="font-semibold">{o.customer.name}</p>
          <p className="mt-2">Payment terms: {PAYMENT_TERMS_LABELS[o.paymentTerms]}</p>
        </div>
        <div>
          <p className="font-semibold uppercase text-slate-500">Ship to</p>
          <p className="font-semibold">{s.name}</p>
          {address.map((l) => <p key={l}>{l}</p>)}
        </div>
      </section>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b-2 border-slate-800">
            <th className="py-2 pr-2">Line</th>
            <th className="py-2 pr-2">Item</th>
            <th className="py-2 pr-2 text-right">Quantity</th>
            <th className="py-2 pr-2 text-right">Unit price</th>
            <th className="py-2 pr-2">You need it by</th>
            <th className="py-2 pr-2">We promise</th>
            <th className="py-2 text-right">Extended</th>
          </tr>
        </thead>
        <tbody>
          {o.lines.map((l) => [
            <tr key={l.id} className={l.charges.length ? "" : "border-b border-slate-300"} data-testid="print-so-row">
              <td className="py-2 pr-2 align-top">{l.lineNumber}</td>
              <td className="py-2 pr-2 align-top">{partLabel(l.item)}<span className="block text-slate-600">{l.item.description}</span></td>
              <td className="py-2 pr-2 text-right align-top tabular-nums">{l.quantity}</td>
              <td className="py-2 pr-2 text-right align-top tabular-nums">{formatMoney(l.unitPrice)}</td>
              <td className="py-2 pr-2 align-top">{l.needBy ? fmtDate(l.needBy) : ""}</td>
              <td className="py-2 pr-2 align-top">{l.promiseDate ? fmtDate(l.promiseDate) : ""}</td>
              <td className="py-2 text-right align-top tabular-nums">{formatMoney(l.partsTotal)}</td>
            </tr>,
            ...l.charges.map((c, i) => (
              <tr key={c.id} className={i === l.charges.length - 1 ? "border-b border-slate-300" : ""} data-testid="print-charge-row">
                <td />
                <td colSpan={5} className="py-1 pr-2 align-top">{c.description}</td>
                <td className="py-1 text-right align-top tabular-nums">{formatMoney(c.amount)}</td>
              </tr>
            )),
          ])}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={6} className="py-2 pr-2 text-right font-semibold">Total</td>
            <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(o.total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="text-slate-600">Thank you for your order. Please check the quantities, prices and dates above and let us know right away if anything is wrong.</p>
      {o.notes && (
        <section>
          <p className="font-semibold uppercase text-slate-500">Notes</p>
          <p className="whitespace-pre-line">{o.notes}</p>
        </section>
      )}
      <PrintFooter letterhead={letterhead} />
    </div>
  );
}
