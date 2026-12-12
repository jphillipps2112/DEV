import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getRfq, type RfqView } from "@/server/services/rfqs";
import { UserFacingError } from "@/server/services/errors";
import { getLetterhead } from "@/server/services/company";
import { PrintButton } from "../../../print-button";
import { Letterhead, PrintFooter } from "@/components/print-footer";

export const metadata = { title: "Request for quote — print" };

const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

type Letter = Awaited<ReturnType<typeof getLetterhead>>;

function RfqCopy({ rfq, to, letterhead }: { rfq: RfqView; to: RfqView["suppliers"][number] | null; letterhead: Letter }) {
  return (
    <div className="space-y-8 break-after-page" data-testid="print-rfq">
      <header className="flex items-start justify-between">
        <Letterhead letterhead={letterhead} />
        <div className="text-right">
          <p className="text-2xl font-bold tracking-wide">REQUEST FOR QUOTE</p>
          <p className="text-base font-semibold" data-testid="print-rfq-number">{rfq.label}</p>
          <p>Date: {fmtDate(rfq.sentAt ?? rfq.createdAt)}</p>
          {rfq.respondBy && <p className="font-semibold">Please reply by: {fmtDate(rfq.respondBy)}</p>}
        </div>
      </header>
      <section>
        <p className="font-semibold uppercase text-slate-500">To</p>
        {to ? (
          <>
            <p className="font-semibold" data-testid="print-rfq-to">{to.name}</p>
            {to.contact && <p>Attn: {to.contact.name}</p>}
            {to.address.map((l) => <p key={l}>{l}</p>)}
          </>
        ) : (
          <p className="h-12 border-b border-slate-400" />
        )}
      </section>
      <p>Please quote your price and lead time for the items below.</p>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b-2 border-slate-800">
            <th className="py-2 pr-2">Line</th>
            <th className="py-2 pr-2">Item</th>
            <th className="py-2 pr-2 text-right">Quantity</th>
            <th className="w-32 py-2 pr-2">Your price per unit</th>
            <th className="w-28 py-2">Lead time (days)</th>
          </tr>
        </thead>
        <tbody>
          {rfq.lines.map((l, i) => (
            <tr key={l.id} className="border-b border-slate-300" data-testid="print-rfq-row">
              <td className="py-3 pr-2 align-top">{i + 1}</td>
              <td className="py-3 pr-2 align-top">
                {l.description}
                {l.stockPerUnit && <span className="block text-slate-600">{l.stockPerUnit} per {l.unit}</span>}
                {l.note && <span className="block text-slate-600">{l.note}</span>}
              </td>
              <td className="py-3 pr-2 text-right align-top tabular-nums">{l.quantity} {l.unit}</td>
              <td className="py-3 pr-2 align-bottom"><span className="block border-b border-slate-400">&nbsp;</span></td>
              <td className="py-3 align-bottom"><span className="block border-b border-slate-400">&nbsp;</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-slate-600">Please quote {rfq.label} on your reply, and say if material certifications are included.</p>
      {rfq.notes && (
        <section>
          <p className="font-semibold uppercase text-slate-500">Notes</p>
          <p className="whitespace-pre-line">{rfq.notes}</p>
        </section>
      )}
      <PrintFooter letterhead={letterhead} />
    </div>
  );
}

/** The RFQ to send to suppliers (browser "Save as PDF"): one copy per supplier asked, or just the one chosen. */
export default async function PrintRfqPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ supplier?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>You don&apos;t have access to this page.</p>;
  const { id } = await params;
  const { supplier } = await searchParams;
  let rfq;
  try {
    rfq = await getRfq(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>RFQ not found.</p>;
    throw e;
  }
  const letterhead = await getLetterhead(auth);
  const picked = supplier ? rfq.suppliers.filter((s) => s.id === supplier) : rfq.suppliers;
  const copies: (RfqView["suppliers"][number] | null)[] = picked.length ? picked : [null];
  return (
    <div className="space-y-8 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      {rfq.status === "CANCELLED" && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">CANCELLED</p>}
      {copies.map((to, i) => <RfqCopy key={to?.id ?? i} rfq={rfq} to={to} letterhead={letterhead} />)}
    </div>
  );
}
