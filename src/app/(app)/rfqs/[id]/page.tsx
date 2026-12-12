import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getRfq, RFQ_STATUS_LABELS } from "@/server/services/rfqs";
import { listSuppliers } from "@/server/services/suppliers";
import { listProductClasses } from "@/server/services/product-classes";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney, priceText } from "@/lib/money";
import { Badge, NoAccess } from "@/components/ui";
import { AutoSaveForm, CellInput, CellTextArea, EditableRow, HeaderField, LineGrid } from "@/components/line-grid";
import { RecordSection } from "@/components/record-card";
import { requirementOptions } from "../../purchasing/requirement-options";
import { UsePriceButton } from "../../quotes/[id]/ask-prices";
import { updateRfqAction, updateRfqLineAction } from "../actions";
import {
  AddRfqSupplierForm, AwardSelect, CreatePosButton, RemoveRfqLineButton, RemoveRfqSupplierButton, RfqAddButtons, RfqStatusButtons, SupplierPricesForm,
} from "./rfq-forms";

export const metadata = { title: "RFQ — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

export default async function RfqPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let rfq;
  try {
    rfq = await getRfq(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>RFQ not found. <Link href="/rfqs" className={link}>Back to RFQs</Link></p>;
    throw e;
  }
  const draft = rfq.status === "DRAFT";
  const sent = rfq.status === "SENT";
  const open = draft || sent;
  const [allSuppliers, requirements, productClasses] = await Promise.all([
    open ? listSuppliers(auth) : [],
    draft ? requirementOptions(auth) : [],
    draft ? listProductClasses(auth) : [],
  ]);
  const asked = new Set(rfq.suppliers.map((s) => s.supplierId));
  const dateInput = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
  const lineColumns = [{ label: "#" }, { label: "Item" }, { label: "Qty", right: true }, { label: "Unit" }, { label: "For" }, { label: "Note for the supplier" }, { label: "" }];
  const nameOf = new Map(rfq.suppliers.map((s) => [s.id, s.name]));
  const orderable = rfq.lines.some((l) => !l.forQuote);
  const pos = [...new Map(rfq.lines.filter((l) => l.po).map((l) => [l.po!.id, l.po!])).values()];

  return (
    <div className="space-y-6">
      <Link href="/rfqs" className={`text-sm ${link}`}>← RFQs</Link>

      <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm" data-testid="record-header">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {rfq.label} <Badge tone={sent ? "amber" : "slate"}>{RFQ_STATUS_LABELS[rfq.status]}</Badge>
          </h1>
          <RfqStatusButtons id={rfq.id} status={rfq.status} />
        </div>
        <AutoSaveForm action={updateRfqAction.bind(null, rfq.id)} testId="rfq-header" className="space-y-1">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <HeaderField label="Respond by">
              {open ? <CellInput label="Respond by" name="respondBy" type="date" defaultValue={dateInput(rfq.respondBy)} className="-mx-1.5 max-w-44" /> : fmt(rfq.respondBy)}
            </HeaderField>
            <HeaderField label="Sent">{fmt(rfq.sentAt)}</HeaderField>
            <HeaderField label="Started">{fmt(rfq.createdAt)}{rfq.createdByName ? ` · ${rfq.createdByName}` : ""}</HeaderField>
            <HeaderField label="Suppliers asked">{rfq.suppliers.length}</HeaderField>
            {pos.length > 0 && (
              <HeaderField label="Purchase orders" wide>
                <span data-testid="rfq-pos">
                  {pos.map((p, i) => (
                    <span key={p.id}>{i > 0 && " · "}<Link href={`/purchasing/${p.id}`} className={link}>{p.label}</Link>{p.supplier ? ` (${p.supplier})` : ""}</span>
                  ))}
                </span>
              </HeaderField>
            )}
            <HeaderField label="Notes (printed on the RFQ)" wide>
              {open ? <CellTextArea label="Notes (printed on the RFQ)" name="notes" defaultValue={rfq.notes ?? ""} className="-mx-1.5" /> : <span className="whitespace-pre-line">{rfq.notes ?? "—"}</span>}
            </HeaderField>
          </div>
        </AutoSaveForm>
      </section>

      <RecordSection title="Suppliers asked" hint="Print a copy for each supplier (or save it as a PDF to email)." testId="rfq-suppliers">
        {rfq.suppliers.length === 0 ? (
          <p className="text-slate-600">No suppliers yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {rfq.suppliers.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2" data-testid="rfq-supplier">
                <div>
                  <Link href={`/suppliers/${s.supplierId}`} className={`font-medium ${link}`}>{s.name}</Link>
                  <span className="ml-2 text-sm text-steel">{[s.contact?.name, s.email, s.phone].filter(Boolean).join(" · ")}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Link href={`/rfqs/${rfq.id}/print?supplier=${s.id}`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Print RFQ</Link>
                  {open && <RemoveRfqSupplierButton id={rfq.id} rfqSupplierId={s.id} name={s.name} />}
                </div>
              </li>
            ))}
          </ul>
        )}
        {open && <AddRfqSupplierForm id={rfq.id} suppliers={allSuppliers.filter((s) => !asked.has(s.id)).map((s) => ({ value: s.id, label: s.name }))} />}
      </RecordSection>

      <RecordSection title="Lines" hint={draft ? "Type in a cell and press Enter or Tab to save. When it’s gone to the suppliers, use “Mark as sent”." : undefined} testId="rfq-lines-section">
        <LineGrid columns={lineColumns} testId="rfq-lines">
          {rfq.lines.length === 0 && (
            <tbody><tr><td colSpan={lineColumns.length} className="px-3 py-3 text-slate-600">{draft ? "No lines yet. Add them with the buttons below." : "No lines."}</td></tr></tbody>
          )}
          {rfq.lines.map((l) => (
            <EditableRow
              key={l.id}
              testId="rfq-line"
              colSpan={lineColumns.length}
              action={draft ? updateRfqLineAction.bind(null, rfq.id, l.id) : undefined}
              actions={draft ? <RemoveRfqLineButton id={rfq.id} lineId={l.id} /> : undefined}
              cells={
                <>
                  <td className="px-2 py-1.5 text-steel">{l.sequence}</td>
                  <td className="px-2 py-1.5">
                    {l.partId ? <Link href={`/parts/${l.partId}`} className={link}>{l.description}</Link> : l.description}
                    {l.stockPerUnit && <span className="block text-xs text-steel">{l.stockPerUnit} per {l.unit}</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    {draft ? <CellInput label={`Quantity (${l.unit})`} name="quantity" inputMode="decimal" defaultValue={l.quantity} className="w-20 text-right" /> : l.quantity}
                  </td>
                  <td className="px-2 py-1.5">{l.unit}</td>
                  <td className="px-2 py-1.5" data-testid="rfq-line-jobs">
                    {l.forQuote ? (
                      <span className="block whitespace-nowrap">Quote <Link href={`/quotes/${l.forQuote.id}`} className={link}>{l.forQuote.label}</Link> ({l.forQuote.what})</span>
                    ) : l.forJobs.length > 0 ? l.forJobs.map((j) => (
                      <span key={j.jobId} className="block whitespace-nowrap">
                        <Link href={`/jobs/${j.jobId}`} className={link}>{j.label}</Link>: {j.quantity} {l.unit}
                      </span>
                    )) : <span className="text-steel">Stock</span>}
                  </td>
                  <td className="px-2 py-1.5">
                    {draft ? <CellInput label="Note for the supplier" name="note" defaultValue={l.note ?? ""} className="min-w-48" /> : l.note ?? ""}
                  </td>
                </>
              }
            />
          ))}
        </LineGrid>
        {draft && <RfqAddButtons id={rfq.id} requirements={requirements} productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))} />}
      </RecordSection>

      {!draft && rfq.suppliers.length > 0 && rfq.lines.length > 0 && (
        <>
          <RecordSection
            title="Compare prices"
            hint={orderable
              ? "Lowest price per line in bold. Each line is ordered from the lowest price unless you pick a supplier. “Create purchase orders” makes one draft PO per supplier. Lines asked for a quote aren't ordered: “Use” puts the price on the quote."
              : "Lowest price per line in bold. These lines were asked for quotes: pick a supplier if not the lowest, then “Use” puts the price on the quote. Close the RFQ when you're done."}
            tools={sent && orderable ? <CreatePosButton id={rfq.id} /> : undefined}
            testId="rfq-compare"
          >
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-charcoal text-left text-offwhite">
                  <tr>
                    <th className="px-2 py-2">Line</th>
                    {rfq.suppliers.map((s) => <th key={s.id} className="px-2 py-2">{s.name}</th>)}
                    <th className="px-2 py-2">Order from</th>
                  </tr>
                </thead>
                <tbody>
                  {rfq.lines.map((l) => {
                    const priced = rfq.suppliers.filter((s) => l.quotes[s.id]?.unitPrice);
                    const lowestName = l.chosenSupplierId && !l.awardedSupplierId ? nameOf.get(l.chosenSupplierId) : undefined;
                    return (
                      <tr key={l.id} className="border-t border-slate-100 align-top" data-testid="rfq-compare-row">
                        <td className="px-2 py-2">{l.sequence} · {l.description}<span className="block text-xs text-steel">{l.quantity} {l.unit}</span></td>
                        {rfq.suppliers.map((s) => {
                          const q = l.quotes[s.id];
                          return (
                            <td key={s.id} className={`px-2 py-2 tabular-nums ${q?.lowest ? "font-semibold" : ""}`} data-testid="rfq-quote">
                              {q?.unitPrice ? (
                                <>
                                  ${priceText(q.unitPrice)}/{l.unit} · {formatMoney(q.total!)}
                                  {q.leadDays && <span className="block text-xs font-normal text-steel">{q.leadDays} days</span>}
                                  {q.note && <span className="block text-xs font-normal text-steel">{q.note}</span>}
                                </>
                              ) : <span className="font-normal text-steel">No price</span>}
                            </td>
                          );
                        })}
                        <td className="px-2 py-2" data-testid="rfq-order-from">
                          {l.forQuote && (
                            <span className="mb-1 block text-xs text-steel">For quote <Link href={`/quotes/${l.forQuote.id}`} className={link}>{l.forQuote.label}</Link></span>
                          )}
                          {l.po ? (
                            <Link href={`/purchasing/${l.po.id}`} className={link}>On {l.po.label}</Link>
                          ) : sent && priced.length > 0 ? (
                            <AwardSelect
                              id={rfq.id}
                              lineId={l.id}
                              value={l.awardedSupplierId ?? ""}
                              lowestLabel={`Lowest price${lowestName ? ` (${lowestName})` : ""}`}
                              options={priced.map((s) => ({ value: s.id, label: `${s.name}: $${priceText(l.quotes[s.id].unitPrice)}` }))}
                            />
                          ) : (
                            <span className="text-steel">{priced.length ? "" : "Waiting for prices"}</span>
                          )}
                          {l.forQuote?.draft && l.chosenSupplierId && rfq.status !== "CANCELLED" && (
                            <span className="mt-1 block">
                              <UsePriceButton rfqId={rfq.id} quoteId={l.forQuote.id} rfqLineId={l.id} label={`Use on ${l.forQuote.label}`} />
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </RecordSection>

          {sent && (
            <RecordSection title="Enter replies" hint="Type each supplier’s prices as they come in (blank = no quote)." testId="rfq-replies">
              <div className="space-y-3">
                {rfq.suppliers.map((s) => (
                  <details key={s.id} className="rounded-lg border border-slate-200 bg-white p-4" open={rfq.suppliers.length === 1}>
                    <summary className="cursor-pointer font-medium">{s.name}</summary>
                    <div className="mt-3">
                      <SupplierPricesForm
                        id={rfq.id}
                        rfqSupplierId={s.id}
                        name={s.name}
                        lines={rfq.lines.map((l) => ({
                          id: l.id, sequence: l.sequence, description: l.description, quantity: l.quantity, unit: l.unit,
                          unitPrice: l.quotes[s.id]?.unitPrice ?? "", leadDays: l.quotes[s.id]?.leadDays ?? "", note: l.quotes[s.id]?.note ?? "",
                        }))}
                      />
                    </div>
                  </details>
                ))}
              </div>
            </RecordSection>
          )}
        </>
      )}
    </div>
  );
}
