import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getQuote, quoteNumberLabel } from "@/server/services/quotes";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { partLabel } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { PrintButton } from "../../../print-button";
import { getLetterhead } from "@/server/services/company";
import { Letterhead, PrintFooter } from "@/components/print-footer";


export const metadata = { title: "Quote — print" };

const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

export default async function PrintQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>You don&apos;t have access to this page.</p>;
  const { id } = await params;
  let q;
  try {
    q = await getQuote(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Quote not found.</p>;
    throw e;
  }
  const c = q.customer;
  // The quote's own address (filled from the contact's location, editable on the quote); older quotes
  // without one print the customer's billing address as before.
  const hasOwn = Boolean(q.addressLine1 || q.addressCity);
  const toName = hasOwn ? (q.addressName ?? c.name) : c.name;
  const billTo = (hasOwn
    ? [q.addressLine1, q.addressLine2, [q.addressCity, q.addressState, q.addressPostal].filter(Boolean).join(", "), q.addressCountry]
    : [c.billingLine1, c.billingLine2, [c.billingCity, c.billingState, c.billingPostalCode].filter(Boolean).join(", "), c.billingCountry]
  ).filter(Boolean) as string[];

  const letterhead = await getLetterhead(auth);
  return (
    <div className="space-y-8 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      {q.status === "DRAFT" && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900 print:border print:border-amber-400">DRAFT — not yet sent to the customer</p>
      )}
      <header className="flex items-start justify-between">
        <Letterhead letterhead={letterhead} />
        <div className="text-right">
          <p className="text-2xl font-bold tracking-wide">QUOTE</p>
          <p className="text-base font-semibold">{quoteNumberLabel(q.number)}</p>
          <p>Date: {fmtDate(q.sentAt ?? q.createdAt)}</p>
          {q.validUntil && <p>Valid until: {fmtDate(q.validUntil)}</p>}
        </div>
      </header>
      <section>
        <p className="font-semibold uppercase text-slate-500">Prepared for</p>
        <div data-testid="print-address">
          <p className="font-semibold">{toName}</p>
          {q.contactName && <p>Attn: {q.contactName}</p>}
          {billTo.map((l) => <p key={l}>{l}</p>)}
        </div>
        <p className="mt-2">Payment terms: {PAYMENT_TERMS_LABELS[c.paymentTerms]}</p>
      </section>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b-2 border-slate-800">
            <th className="py-2 pr-2">Part</th>
            <th className="py-2 pr-2">Description</th>
            <th className="py-2 pr-2 text-right">Quantity</th>
            <th className="py-2 pr-2 text-right">Unit price</th>
            <th className="py-2 text-right">Extended</th>
          </tr>
        </thead>
        <tbody>
          {q.lines.map((line) => [
            ...line.quantities.map((qty, i) => (
              <tr key={qty.id} className={i === line.quantities.length - 1 && line.charges.length === 0 ? "border-b border-slate-300" : ""} data-testid="print-row">
                <td className="py-2 pr-2 align-top font-medium">{i === 0 ? partLabel(line.part) : ""}</td>
                <td className="py-2 pr-2 align-top">
                  {i === 0 ? <>{line.part.description}{line.part.material && <span className="block text-slate-600">{line.part.material}</span>}</> : ""}
                </td>
                <td className="py-2 pr-2 text-right align-top tabular-nums">{qty.quantity.toLocaleString("en-US")}</td>
                <td className="py-2 pr-2 text-right align-top tabular-nums">{formatMoney(qty.price.unitPrice)}</td>
                <td className="py-2 text-right align-top tabular-nums">{formatMoney(qty.price.total)}</td>
              </tr>
            )),
            ...line.charges.map((c, i) => (
              <tr key={c.id} className={i === line.charges.length - 1 ? "border-b border-slate-300" : ""} data-testid="print-charge-row">
                <td />
                <td className="py-1 pr-2 align-top">{c.description}</td>
                <td colSpan={2} className="py-1 pr-2 text-right align-top text-slate-600">one-time charge</td>
                <td className="py-1 text-right align-top tabular-nums">{formatMoney(c.amount)}</td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
      {q.lines.some((l) => l.quantities.length > 1) && (
        <p className="text-slate-600">Prices are shown for each quantity requested; order the quantity that suits you.</p>
      )}
      {q.lines.some((l) => l.charges.length > 0) && (
        <p className="text-slate-600">One-time charges are added once to the order, whatever the quantity.</p>
      )}
      {q.notes && (
        <section>
          <p className="font-semibold uppercase text-slate-500">Notes</p>
          <p className="whitespace-pre-line">{q.notes}</p>
        </section>
      )}
      <PrintFooter letterhead={letterhead} />
    </div>
  );
}
