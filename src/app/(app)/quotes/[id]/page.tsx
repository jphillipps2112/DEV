import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getQuote, quoteNumberLabel, STATUS_CHANGES } from "@/server/services/quotes";
import { listParts, newerRevisions, partLabel } from "@/server/services/parts";
import { NewerRevisionNote } from "@/components/revision-note";
import { listWorkCenters } from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { NoAccess } from "@/components/ui";
import { QuoteStatusBadge } from "../status-badge";
import { HeaderForm, LineCard, QuoteRateForm, StatusButtons } from "./quote-editor";
import { billingRateGrid, listBillingRates } from "@/server/services/billing-rates";
import { listMiscCharges } from "@/server/services/misc-charges";
import { AddLineForm } from "./add-line";
import { itemOf } from "@/lib/items";
import { ConvertQuoteForm } from "./convert-form";
import { assemblyPartIds } from "@/server/services/job-plan";
import { jobNumberLabel, jobsForQuote } from "@/server/services/jobs";
import { salesOrdersForQuote } from "@/server/services/sales-orders";

export const metadata = { title: "Quote — WorkingMan ERP" };

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let quote;
  try {
    quote = await getQuote(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) {
      return (
        <p>
          Quote not found. <Link href="/quotes" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Back to quotes</Link>
        </p>
      );
    }
    throw e;
  }
  const editable = quote.status === "DRAFT";
  const newer = await newerRevisions(auth, quote.lines.map((l) => l.part.id));
  const [jobs, orders] = quote.status === "WON" ? await Promise.all([jobsForQuote(auth, quote.id), salesOrdersForQuote(auth, quote.id)]) : [[], []];
  const assemblies =
    quote.status === "WON" ? await assemblyPartIds(auth, quote.lines.flatMap((l) => (l.part.id ? [l.part.id] : []))) : new Set<string>();
  const [parts, workCenters] = editable
    ? await Promise.all([listParts(auth, { customerId: quote.customerId, includeShopParts: true, type: "MANUFACTURED", usableOnly: true }), listWorkCenters(auth)])
    : [[], []];
  const [allRates, grid] = await Promise.all([listBillingRates(auth, { includeInactive: true }), billingRateGrid(auth)]);
  const standard = allRates.find((r) => r.isStandard);
  const chargeOptions = editable ? await listMiscCharges(auth) : [];
  const quoteRateName = quote.billingRate?.name ?? standard?.name ?? "Standard";
  // Rates that can be picked: those in use, plus any this quote already has.
  const inQuote = new Set([quote.billingRate?.id, ...quote.lines.map((l) => l.billingRate?.id)]);
  const rateOptions = allRates
    .filter((r) => r.active || inQuote.has(r.id))
    .map((r) => ({ value: r.id, label: r.active ? r.name : `${r.name} (no longer used)` }));
  /** Work center choices for a line, showing each one's price at that line's rate. */
  const centerOptions = (rateId: string | undefined) => {
    const col = Math.max(0, grid.rates.findIndex((r) => r.id === rateId));
    const priceOf = new Map(grid.rows.map((w) => [w.id, w.prices[col] ?? w.prices[0]]));
    return workCenters.map((w) => ({ value: w.id, label: `${w.name} (${formatMoney(priceOf.get(w.id) ?? w.hourlyRate)}/h)` }));
  };

  return (
    <div className="space-y-6">
      <Link href="/quotes" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Quotes</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-3 text-2xl font-semibold">
            {quoteNumberLabel(quote.number)} <QuoteStatusBadge status={quote.status} />
          </h1>
          <p className="text-slate-600">
            For <Link href={`/customers/${quote.customer.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{quote.customer.name}</Link>
            {quote.validUntil && <> · valid until {quote.validUntil.toLocaleDateString("en-US", { timeZone: "UTC" })}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Link href={`/quotes/${quote.id}/print`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
            Print / PDF
          </Link>
          {/* Re-created whenever the quote's contents change, so an old warning clears itself. */}
          <StatusButtons
            key={`${quote.status}:${quote.lines.map((l) => `${l.id}/${l.quantities.length}`).join(",")}`}
            quoteId={quote.id}
            changes={STATUS_CHANGES[quote.status]}
          />
        </div>
      </div>
      {!editable && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This quote is {quote.status.toLowerCase()} and locked, so it stays exactly as the customer saw it.
          {quote.status === "SENT" && " Use “Back to draft” to change it."}
        </p>
      )}

      {quote.status === "WON" && (
        <section className="space-y-4 rounded-lg border-2 border-green-200 bg-green-50/40 p-5">
          <h2 className="text-lg font-semibold">Create sales order</h2>
          {orders.length > 0 && (
            <p className="text-sm" data-testid="quote-orders">
              Sales orders from this quote:{" "}
              {orders.map((o, i) => (
                <span key={o.id}>
                  {i > 0 && ", "}
                  <Link href={`/sales-orders/${o.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{o.label}</Link>
                  {o.customerPo ? ` (PO ${o.customerPo})` : ""}
                  {o.status === "CANCELLED" ? " (cancelled)" : ""}
                </span>
              ))}
            </p>
          )}
          {jobs.length > 0 && (
            <p className="text-sm" data-testid="quote-jobs">
              Jobs already created from this quote:{" "}
              {jobs.map((j, i) => (
                <span key={j.id}>
                  {i > 0 && ", "}
                  <Link href={`/jobs/${j.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{jobNumberLabel(j.number, j.subNumber)}</Link>
                  {` (${partLabel(itemOf(j))} × ${j.quantity})`}
                </span>
              ))}
            </p>
          )}
          <ConvertQuoteForm
            quoteId={quote.id}
            lines={quote.lines.map((l) => ({
              id: l.id,
              label: l.part.partNumber ? partLabel(l.part) : l.part.description,
              isAssembly: l.part.id !== null && assemblies.has(l.part.id),
              quantities: l.quantities.map((q) => ({ quantity: q.quantity, unitPrice: q.price.unitPrice })),
            }))}
          />
        </section>
      )}

      {editable ? (
        <QuoteRateForm quoteId={quote.id} current={quote.billingRate?.id ?? standard?.id ?? ""} rates={rateOptions} />
      ) : (
        <p className="text-sm" data-testid="quote-rate">Billing rate: <strong>{quoteRateName}</strong></p>
      )}

      <div className="space-y-4">
        {quote.lines.map((line) => (
          <div key={line.id} className="space-y-1">
            <NewerRevisionNote newer={line.part.id ? newer.get(line.part.id) : undefined} />
            <LineCard
              quoteId={quote.id}
              line={line}
              editable={editable}
              workCenters={centerOptions(line.billingRate?.id ?? quote.billingRate?.id)}
              rates={rateOptions}
              quoteRateName={quoteRateName}
              chargeOptions={chargeOptions}
            />
          </div>
        ))}
        {quote.lines.length === 0 && <p className="text-slate-600">Nothing on this quote yet.</p>}
        {editable && (
          <AddLineForm
            quoteId={quote.id}
            customerId={quote.customerId}
            parts={parts.map((p) => ({ value: p.id, label: `${partLabel(p)} — ${p.description}${p.customerId ? "" : " (shop part)"}` }))}
          />
        )}
      </div>

      <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-semibold">Notes</h2>
        {editable ? (
          <HeaderForm
            quoteId={quote.id}
            values={{
              validUntil: quote.validUntil ? quote.validUntil.toISOString().slice(0, 10) : "",
              notes: quote.notes ?? "",
              internalNotes: quote.internalNotes ?? "",
            }}
          />
        ) : (
          <div className="space-y-2 text-sm">
            <p><span className="font-medium">For the customer:</span> {quote.notes ?? "—"}</p>
            <p><span className="font-medium">Internal:</span> {quote.internalNotes ?? "—"}</p>
          </div>
        )}
      </section>
    </div>
  );
}
