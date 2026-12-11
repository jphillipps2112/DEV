import { requireAuth } from "@/server/auth/current";
import { attentionOf } from "@/server/services/suppliers";
import { hasRole } from "@/server/auth/permissions";
import { getPurchaseOrder } from "@/server/services/purchasing";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { UserFacingError } from "@/server/services/errors";
import { getLetterhead } from "@/server/services/company";
import { formatMoney } from "@/lib/money";
import { PrintButton } from "../../../print-button";
import { Letterhead, PrintFooter } from "@/components/print-footer";

export const metadata = { title: "Purchase order — print" };

const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** The purchase order to send to the supplier (browser "Save as PDF"). */
export default async function PrintPoPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>You don&apos;t have access to this page.</p>;
  const { id } = await params;
  let po;
  try {
    po = await getPurchaseOrder(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Purchase order not found.</p>;
    throw e;
  }
  const s = po.supplier;
  const address = [s.addressLine1, s.addressLine2, [s.city, s.state, s.postalCode].filter(Boolean).join(", "), s.country].filter(Boolean);
  const letterhead = await getLetterhead(auth);
  return (
    <div className="space-y-8 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      {po.status === "DRAFT" && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900 print:border print:border-amber-400">DRAFT — not yet ordered</p>}
      {po.status === "CANCELLED" && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">CANCELLED</p>}
      <header className="flex items-start justify-between">
        <Letterhead letterhead={letterhead} />
        <div className="text-right">
          <p className="text-2xl font-bold tracking-wide">PURCHASE ORDER</p>
          <p className="text-base font-semibold" data-testid="print-po-number">{po.label}</p>
          <p>Date: {fmtDate(po.orderedAt ?? po.createdAt)}</p>
          {po.dueDate && <p>Required by: {fmtDate(po.dueDate)}</p>}
        </div>
      </header>
      <section>
        <p className="font-semibold uppercase text-slate-500">Supplier</p>
        <p className="font-semibold">{s.name}</p>
        {attentionOf(s) && <p data-testid="print-attn">Attn: {attentionOf(s)}</p>}
        {address.map((l) => <p key={l}>{l}</p>)}
        <p className="mt-2">Payment terms: {PAYMENT_TERMS_LABELS[s.paymentTerms]}</p>
      </section>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b-2 border-slate-800">
            <th className="py-2 pr-2">Item</th>
            <th className="py-2 pr-2 text-right">Quantity</th>
            <th className="py-2 pr-2 text-right">Unit price</th>
            <th className="py-2 pr-2">Required by</th>
            <th className="py-2 text-right">Extended</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((l) => (
            <tr key={l.id} className="border-b border-slate-300" data-testid="print-po-row">
              <td className="py-2 pr-2 align-top">{l.description}{l.forJobs.length > 0 && (
                  <span className="block text-slate-600">
                    For {l.forJobs.map((j) => `job ${j.label} (${j.quantity})`).join(", ")}{l.forStock !== "0" && `; stock (${l.forStock})`}
                  </span>
                )}</td>
              <td className="py-2 pr-2 text-right align-top tabular-nums">{l.quantity} {l.unit}</td>
              <td className="py-2 pr-2 text-right align-top tabular-nums">${l.unitPrice}/{l.unit}</td>
              <td className="py-2 pr-2 align-top">{l.dueDate ? fmtDate(l.dueDate) : ""}</td>
              <td className="py-2 text-right align-top tabular-nums">{formatMoney(l.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4} className="py-2 pr-2 text-right font-semibold">Total</td>
            <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(po.total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="text-slate-600">Please include material certifications and lot/heat numbers with the shipment, and quote {po.label} on your invoice.</p>
      {po.notes && (
        <section>
          <p className="font-semibold uppercase text-slate-500">Notes</p>
          <p className="whitespace-pre-line">{po.notes}</p>
        </section>
      )}
      <PrintFooter letterhead={letterhead} />
    </div>
  );
}
