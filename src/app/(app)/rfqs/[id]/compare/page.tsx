import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { compareRequest, RFQ_STATUS_LABELS } from "@/server/services/rfqs";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney, priceText } from "@/lib/money";
import { Badge, NoAccess } from "@/components/ui";
import { RecordHeaderCard } from "@/components/record-card";
import { UsePriceButton } from "../../../quotes/[id]/ask-prices";
import { rfqTone } from "../../rfq-tone";
import { AcceptRfqButton } from "../rfq-forms";

export const metadata = { title: "Compare RFQs — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

/** The request's RFQs side by side: price, lead time and total per line, the best in bold, and "Accept this RFQ" per supplier. */
export default async function CompareRfqsPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let cmp;
  try {
    cmp = await compareRequest(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>RFQ not found. <Link href="/rfqs" className={link}>Back to RFQs</Link></p>;
    throw e;
  }
  const { columns, rows } = cmp;
  const openCount = columns.filter((c) => c.status === "DRAFT" || c.status === "SENT").length;

  return (
    <div className="space-y-6">
      <Link href={`/rfqs/${id}`} className={`text-sm ${link}`}>← {cmp.label}</Link>
      <RecordHeaderCard>
        <h1 className="text-2xl font-semibold">Compare suppliers</h1>
        <p className="text-sm text-steel">
          {columns.map((c) => c.label).join(" · ")}. The lowest price and the shortest lead time on each line are in bold; so is the lowest
          total among the suppliers who priced every line. “Accept this RFQ” makes a purchase order from it and marks the others Not chosen.
        </p>
      </RecordHeaderCard>

      <div className="overflow-x-auto rounded-lg border border-charcoal/20 bg-white shadow-sm" data-testid="rfq-compare">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b-[3px] border-safety bg-charcoal align-top text-offwhite">
              <th scope="col" className="px-3 py-2 font-semibold">Item</th>
              {columns.map((c) => (
                <th key={c.id} scope="col" className="min-w-44 px-3 py-2 font-semibold" data-testid="compare-column">
                  <Link href={`/rfqs/${c.id}`} className="underline decoration-offwhite/40 underline-offset-2">{c.label}</Link>
                  <span className="block text-base">{c.supplier ?? "No supplier"}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 font-normal">
                    <Badge tone={rfqTone(c.status)}>{RFQ_STATUS_LABELS[c.status]}</Badge>
                    {c.respondBy && <span className="text-xs text-offwhite/80">reply by {fmt(c.respondBy)}</span>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-slate-200 align-top" data-testid="compare-row">
                <td className="px-3 py-2">
                  {r.partId ? <Link href={`/parts/${r.partId}`} className={link}>{r.description}</Link> : r.description}
                  <span className="block text-xs text-steel">per {r.unit}</span>
                  {r.forQuote && <span className="block text-xs text-steel">For quote <Link href={`/quotes/${r.forQuote.id}`} className={link}>{r.forQuote.label}</Link></span>}
                </td>
                {columns.map((c) => {
                  const cell = r.cells[c.id];
                  if (!cell) return <td key={c.id} className="px-3 py-2 text-steel">Not asked</td>;
                  return (
                    <td key={c.id} className="px-3 py-2 tabular-nums" data-testid="compare-cell">
                      {cell.unitPrice ? (
                        <>
                          <span className={cell.lowest ? "font-semibold" : ""} data-testid={cell.lowest ? "compare-lowest" : undefined}>
                            ${priceText(cell.unitPrice)}/{r.unit}
                          </span>
                          {" · "}{formatMoney(cell.total!)}
                          <span className="block text-xs text-steel">{cell.quantity} {r.unit}</span>
                        </>
                      ) : <span className="text-steel">No price</span>}
                      {cell.leadDays !== null && (
                        <span className={`block ${cell.fastest ? "font-semibold" : ""}`} data-testid={cell.fastest ? "compare-fastest" : undefined}>{cell.leadDays} days</span>
                      )}
                      {cell.note && <span className="block text-xs text-steel">{cell.note}</span>}
                      {cell.po && <span className="block text-xs">On <Link href={`/purchasing/${cell.po.id}`} className={link}>{cell.po.label}</Link></span>}
                      {r.forQuote?.draft && cell.unitPrice && c.status !== "CANCELLED" && (
                        <span className="mt-1 block"><UsePriceButton rfqId={c.id} quoteId={r.forQuote.id} rfqLineId={cell.lineId} label={`Use on ${r.forQuote.label}`} /></span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-charcoal/30 bg-slate-50 align-top">
              <th scope="row" className="px-3 py-2 font-semibold">Total</th>
              {columns.map((c) => (
                <td key={c.id} className="px-3 py-2 tabular-nums" data-testid="compare-total">
                  <span className={c.lowestTotal ? "font-semibold" : ""}>{formatMoney(c.total)}</span>
                  <span className="block text-xs text-steel">
                    {c.priced} of {c.lines} priced{c.longestLead !== null ? ` · longest lead ${c.longestLead} days` : ""}
                  </span>
                </td>
              ))}
            </tr>
            <tr className="align-top">
              <td className="px-3 py-2" />
              {columns.map((c) => (
                <td key={c.id} className="px-3 py-2" data-testid="compare-accept">
                  {c.canAccept && <AcceptRfqButton id={c.id} label={c.label} supplier={c.supplier ?? ""} others={openCount - 1} />}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
