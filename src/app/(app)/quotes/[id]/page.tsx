import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getQuote, quoteNumberLabel, STATUS_CHANGES } from "@/server/services/quotes";
import { newerRevisions, partLabel } from "@/server/services/parts";
import { NewerRevisionNote } from "@/components/revision-note";
import { listWorkCenters } from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { NoAccess } from "@/components/ui";
import { QuoteStatusBadge } from "../status-badge";
import { QUOTE_LINE_COLUMNS, QuoteLineRow, StatusButtons } from "./quote-editor";
import { QuoteAddButtons } from "./quote-add-buttons";
import { listProductClasses } from "@/server/services/product-classes";
import { AutoSaveForm, CellInput, CellSelect, CellTextArea, HeaderField, LineGrid, SectionsProvider, SectionsToggle } from "@/components/line-grid";
import { setContactAction, setQuoteRateAction, updateAddressAction, updateHeaderAction } from "../actions";
import { billingRateGrid, listBillingRates } from "@/server/services/billing-rates";
import { listMiscCharges } from "@/server/services/misc-charges";
import { itemOf } from "@/lib/items";
import { ConvertQuoteForm } from "./convert-form";
import { assemblyPartIds } from "@/server/services/job-plan";
import { jobNumberLabel, jobsForQuote } from "@/server/services/jobs";
import { salesOrdersForQuote } from "@/server/services/sales-orders";
import { draftRequests, rfqsForQuote } from "@/server/services/rfqs";
import { partMasterStatus } from "@/server/services/quote-part-master";
import { PartMasterNote } from "./part-master-note";
import { listSuppliers } from "@/server/services/suppliers";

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
  const [productClasses, workCenters] = editable
    ? await Promise.all([listProductClasses(auth), listWorkCenters(auth)])
    : [[], []];
  const [allRates, grid] = await Promise.all([listBillingRates(auth, { includeInactive: true }), billingRateGrid(auth)]);
  const standard = allRates.find((r) => r.isStandard);
  const chargeOptions = editable ? await listMiscCharges(auth) : [];
  const [rowRfqs, suppliers, drafts] = await Promise.all([
    rfqsForQuote(auth, quote.id),
    editable ? listSuppliers(auth) : [],
    editable ? draftRequests(auth) : [],
  ]);
  const rfqs = Object.fromEntries(rowRfqs);
  const partMaster = await partMasterStatus(auth, quote.id);
  const ask = editable ? { suppliers: suppliers.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })), drafts } : null;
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

  const contactOptions = [
    { value: "", label: quote.customer.contacts.length ? "No contact" : "No contacts yet (add them on the customer)" },
    ...quote.customer.contacts.map((c) => ({ value: c.id, label: `${c.name}${c.location ? ` (${c.location.name})` : ""}` })),
  ];
  const addressLines = [
    quote.addressName,
    quote.addressLine1,
    quote.addressLine2,
    [quote.addressCity, [quote.addressState, quote.addressPostal].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    quote.addressCountry,
  ].filter(Boolean) as string[];
  // The address boxes start again from the saved values when a new contact fills in the address.
  const addressKey = quote.contactId ?? "none";
  const dateValue = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

  return (
    <div className="space-y-6">
      <Link href="/quotes" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Quotes</Link>

      {/* Header: the quote as a whole */}
      <RecordHeaderCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex items-center gap-3 text-2xl font-semibold">
            {quoteNumberLabel(quote.number)} <QuoteStatusBadge status={quote.status} />
          </h1>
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
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <HeaderField label="Customer">
            <Link href={`/customers/${quote.customer.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{quote.customer.name}</Link>
          </HeaderField>
          <HeaderField label="Billing rate">
            {editable ? (
              <AutoSaveForm action={setQuoteRateAction.bind(null, quote.id)} testId="quote-rate">
                <CellSelect label="Billing rate for this quote" name="billingRateId" defaultValue={quote.billingRate?.id ?? standard?.id ?? ""} options={rateOptions} className="-mx-1.5" />
              </AutoSaveForm>
            ) : (
              <span data-testid="quote-rate">{quoteRateName}</span>
            )}
          </HeaderField>
          <HeaderField label="Lines">{quote.lines.length}</HeaderField>
          <HeaderField label="Created">{quote.createdAt.toLocaleDateString("en-US", { timeZone: "UTC" })}</HeaderField>
        </div>
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="quote-contact">
          <HeaderField label="Contact">
            {editable ? (
              <AutoSaveForm action={setContactAction.bind(null, quote.id)} testId="quote-contact-form">
                <CellSelect label="Contact" name="contactId" defaultValue={quote.contactId ?? ""} className="-mx-1.5" options={contactOptions} />
              </AutoSaveForm>
            ) : (
              <span>{quote.contactName ?? "—"}</span>
            )}
          </HeaderField>
          <HeaderField label="Address (printed on the quote)" wide>
            {editable ? (
              <AutoSaveForm key={addressKey} action={updateAddressAction.bind(null, quote.id)} testId="quote-address">
                <div className="-mx-1.5 grid gap-1 sm:grid-cols-6">
                  <CellInput label="Address name" name="addressName" defaultValue={quote.addressName ?? ""} placeholder="Company name" className="sm:col-span-3" />
                  <CellInput label="Address line 1" name="addressLine1" defaultValue={quote.addressLine1 ?? ""} placeholder="Street" className="sm:col-span-3" />
                  <CellInput label="Address line 2" name="addressLine2" defaultValue={quote.addressLine2 ?? ""} placeholder="Suite, building" className="sm:col-span-3" />
                  <CellInput label="City" name="addressCity" defaultValue={quote.addressCity ?? ""} placeholder="City" className="sm:col-span-3" />
                  <CellInput label="State" name="addressState" defaultValue={quote.addressState ?? ""} placeholder="State" className="sm:col-span-2" />
                  <CellInput label="ZIP" name="addressPostal" defaultValue={quote.addressPostal ?? ""} placeholder="ZIP" className="sm:col-span-2" />
                  <CellInput label="Country" name="addressCountry" defaultValue={quote.addressCountry ?? ""} placeholder="Country" className="sm:col-span-2" />
                </div>
              </AutoSaveForm>
            ) : (
              <span className="whitespace-pre-line" data-testid="quote-address">{addressLines.join("\n") || "—"}</span>
            )}
          </HeaderField>
        </div>
        {editable ? (
          <AutoSaveForm action={updateHeaderAction.bind(null, quote.id)} testId="quote-header" className="space-y-1">
            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <HeaderField label="Valid until">
                <CellInput label="Valid until" name="validUntil" type="date" defaultValue={dateValue(quote.validUntil)} className="-mx-1.5 max-w-44" />
              </HeaderField>
              <HeaderField label="Notes for the customer (printed)" wide>
                <CellTextArea label="Notes for the customer (printed)" name="notes" defaultValue={quote.notes ?? ""} className="-mx-1.5" />
              </HeaderField>
              <HeaderField label="Internal notes (not printed)" wide>
                <CellTextArea label="Internal notes (not printed)" name="internalNotes" defaultValue={quote.internalNotes ?? ""} className="-mx-1.5" />
              </HeaderField>
            </div>
          </AutoSaveForm>
        ) : (
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <HeaderField label="Valid until">{quote.validUntil ? quote.validUntil.toLocaleDateString("en-US", { timeZone: "UTC" }) : "—"}</HeaderField>
            <HeaderField label="Notes for the customer (printed)" wide><span className="whitespace-pre-line">{quote.notes ?? "—"}</span></HeaderField>
            <HeaderField label="Internal notes (not printed)" wide><span className="whitespace-pre-line">{quote.internalNotes ?? "—"}</span></HeaderField>
          </div>
        )}
      </RecordHeaderCard>

      {quote.status === "WON" && (
        <section className="scroll-mt-14 space-y-4 rounded-lg border-2 border-green-200 bg-green-50/40 p-5" id="sec-create-sales-order" data-jump="Create sales order">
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

      {/* Lines */}
      <SectionsProvider defaultOpen={false}>
      <section className="scroll-mt-14 space-y-2" id="sec-lines" data-jump="Lines">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Lines</h2>
          <div className="flex flex-wrap items-baseline gap-3">
            {editable && <p className="text-sm text-steel">Type in a cell and press Enter or Tab to save. Click a section’s bar to open or close it.</p>}
            {quote.lines.length > 0 && <SectionsToggle />}
          </div>
        </div>
        <LineGrid columns={QUOTE_LINE_COLUMNS} testId="quote-lines">
          {quote.lines.length === 0 && (
            <tbody><tr><td colSpan={QUOTE_LINE_COLUMNS.length} className="px-3 py-3 text-slate-600">
              {editable ? "Nothing on this quote yet. Use Quick quote or Part search below." : "Nothing on this quote."}
            </td></tr></tbody>
          )}
          {quote.lines.map((line, i) => (
            <QuoteLineRow
              key={line.id}
              number={i + 1}
              values={{
                "#": i + 1, Item: `${line.part.partNumber ? partLabel(line.part) : ""} ${line.part.description ?? ""} ${line.part.productClass ?? ""}`.trim(),
                "Billing rate": line.billingRate?.name ?? quoteRateName, "Material $/pc": line.materialCostPerPiece,
                Steps: line.operations.length + line.outside.length, Charges: line.charges.length ? line.chargesTotal : null,
              }}
              quoteId={quote.id}
              line={line}
              editable={editable}
              workCenters={centerOptions(line.billingRate?.id ?? quote.billingRate?.id)}
              rates={rateOptions}
              quoteRateName={quoteRateName}
              chargeOptions={chargeOptions}
              productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))}
              note={
                <>
                  <NewerRevisionNote newer={line.part.id ? newer.get(line.part.id) : undefined} />
                  <PartMasterNote quoteId={quote.id} lineId={line.id} quoteLabel={quoteNumberLabel(quote.number)} status={partMaster[line.id]} />
                </>
              }
              rfqs={rfqs}
              ask={ask}
            />
          ))}
        </LineGrid>
        {editable && (
          <QuoteAddButtons
            quoteId={quote.id}
            customerId={quote.customerId}
            customerName={quote.customer.name}
            productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))}
          />
        )}
      </section>
      </SectionsProvider>
    </div>
  );
}
