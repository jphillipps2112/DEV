import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getRfq, RFQ_STATUS_LABELS } from "@/server/services/rfqs";
import { listSuppliers } from "@/server/services/suppliers";
import { listProductClasses } from "@/server/services/product-classes";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney, priceText } from "@/lib/money";
import { Badge, NoAccess } from "@/components/ui";
import { AutoSaveForm, CellInput, CellSelect, CellTextArea, EditableRow, HeaderField, LineGrid } from "@/components/line-grid";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { requirementOptions } from "../../purchasing/requirement-options";
import { UsePriceButton } from "../../quotes/[id]/ask-prices";
import { updateRfqAction, updateRfqLineAction } from "../actions";
import { rfqTone } from "../rfq-tone";
import { AcceptRfqButton, AskAnotherSupplierForm, RemoveRfqLineButton, RfqAddButtons, RfqStatusButtons } from "./rfq-forms";

export const metadata = { title: "RFQ — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const button = "whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100";

/** An RFQ to one supplier: header card (supplier, dates, total, notes), then its lines with the supplier's price and lead time typed in. */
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
  const open = draft || rfq.status === "SENT";
  const live = rfq.others.filter((o) => o.status !== "CANCELLED");
  const [suppliers, requirements, productClasses] = await Promise.all([
    rfq.status === "CANCELLED" ? [] : listSuppliers(auth),
    draft ? requirementOptions(auth) : [],
    draft ? listProductClasses(auth) : [],
  ]);
  const asked = new Set([rfq.supplier?.id, ...live.map((o) => o.supplierId)]);
  const otherSuppliers = suppliers.filter((s) => s.active && !asked.has(s.id));
  const dateInput = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
  const columns = [
    { label: "#" }, { label: "Item" }, { label: "Qty", right: true }, { label: "Unit" },
    { label: "Price ($)", right: true }, { label: "Lead time (days)", right: true }, { label: "Total", right: true },
    { label: "For" }, { label: draft ? "Note for the supplier" : "Supplier's note" }, { label: "" },
  ];

  return (
    <div className="space-y-6">
      <Link href="/rfqs" className={`text-sm ${link}`}>← RFQs</Link>

      <RecordHeaderCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {rfq.label} <Badge tone={rfqTone(rfq.status)}>{RFQ_STATUS_LABELS[rfq.status]}</Badge>
          </h1>
          <div className="flex flex-wrap items-start gap-2">
            {open && rfq.supplier && rfq.priced > 0 && <AcceptRfqButton id={rfq.id} label={rfq.label} supplier={rfq.supplier.name} others={live.filter((o) => o.status === "DRAFT" || o.status === "SENT").length} />}
            {live.length > 0 && <Link href={`/rfqs/${rfq.id}/compare`} className={button}>Compare {live.length + 1} suppliers</Link>}
            <Link href={`/rfqs/${rfq.id}/print`} target="_blank" className={button}>Print RFQ</Link>
            {rfq.status !== "CANCELLED" && <AskAnotherSupplierForm id={rfq.id} suppliers={otherSuppliers.map((s) => ({ value: s.id, label: s.name }))} />}
            <RfqStatusButtons id={rfq.id} status={rfq.status} />
          </div>
        </div>
        <AutoSaveForm action={updateRfqAction.bind(null, rfq.id)} testId="rfq-header" className="space-y-1">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <HeaderField label="Supplier">
              {draft ? (
                <CellSelect
                  label="Supplier"
                  name="supplierId"
                  defaultValue={rfq.supplier?.id ?? ""}
                  className="-mx-1.5 max-w-60"
                  options={[
                    ...(rfq.supplier ? [] : [{ value: "", label: "Choose…" }]),
                    ...(rfq.supplier ? [{ value: rfq.supplier.id, label: rfq.supplier.name }] : []),
                    ...otherSuppliers.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                />
              ) : rfq.supplier ? (
                <Link href={`/suppliers/${rfq.supplier.id}`} className={link}>{rfq.supplier.name}</Link>
              ) : "—"}
              {rfq.supplier && (
                <span className="block text-sm text-steel" data-testid="rfq-supplier-contact">
                  {[rfq.supplier.contact?.name, rfq.supplier.email, rfq.supplier.phone].filter(Boolean).join(" · ")}
                </span>
              )}
            </HeaderField>
            <HeaderField label="Respond by">
              {open ? <CellInput label="Respond by" name="respondBy" type="date" defaultValue={dateInput(rfq.respondBy)} className="-mx-1.5 max-w-44" /> : fmt(rfq.respondBy)}
            </HeaderField>
            <HeaderField label="Sent">{fmt(rfq.sentAt)}</HeaderField>
            <HeaderField label="Total">
              <span className="font-semibold" data-testid="rfq-total">{formatMoney(rfq.total)}</span>
              <span className="block text-sm text-steel">
                {rfq.priced} of {rfq.lines.length} lines priced{rfq.longestLead !== null ? ` · longest lead ${rfq.longestLead} days` : ""}
              </span>
            </HeaderField>
            {rfq.decidedAt && (
              <HeaderField label={rfq.status === "ACCEPTED" ? "Accepted" : "Not chosen"}>
                {fmt(rfq.decidedAt)}{rfq.decidedByName ? ` · ${rfq.decidedByName}` : ""}
              </HeaderField>
            )}
            {rfq.pos.length > 0 && (
              <HeaderField label="Purchase order">
                <span data-testid="rfq-pos">
                  {rfq.pos.map((p, i) => <span key={p.id}>{i > 0 && " · "}<Link href={`/purchasing/${p.id}`} className={link}>{p.label}</Link></span>)}
                </span>
              </HeaderField>
            )}
            <HeaderField label="Started">{fmt(rfq.createdAt)}{rfq.createdByName ? ` · ${rfq.createdByName}` : ""}</HeaderField>
            {rfq.others.length > 0 && (
              <HeaderField label="Also asked in this request" wide>
                <span className="flex flex-wrap gap-x-4 gap-y-1" data-testid="rfq-others">
                  {rfq.others.map((o) => (
                    <span key={o.id}>
                      <Link href={`/rfqs/${o.id}`} className={link}>{o.label}</Link> {o.supplier ?? "no supplier"}{" "}
                      <span className="text-sm text-steel">({RFQ_STATUS_LABELS[o.status].toLowerCase()})</span>
                    </span>
                  ))}
                </span>
              </HeaderField>
            )}
            <HeaderField label="Notes (printed on the RFQ)" wide>
              {open ? <CellTextArea label="Notes (printed on the RFQ)" name="notes" defaultValue={rfq.notes ?? ""} className="-mx-1.5" /> : <span className="whitespace-pre-line">{rfq.notes ?? "—"}</span>}
            </HeaderField>
          </div>
        </AutoSaveForm>
      </RecordHeaderCard>

      <RecordSection
        title="Lines"
        hint={
          draft
            ? "Type in a cell and press Enter or Tab to save. Print it for the supplier, then “Mark as sent”. Their prices and lead times can be typed in as they come back."
            : open
              ? "Type the supplier’s price per unit and lead time on each line as they reply (blank = no quote). Then “Accept this RFQ”, or compare it with the other suppliers."
              : undefined
        }
        testId="rfq-lines-section"
      >
        <LineGrid columns={columns} testId="rfq-lines">
          {rfq.lines.length === 0 && (
            <tbody><tr><td colSpan={columns.length} className="px-3 py-3 text-slate-600">{draft ? "No lines yet. Add them with the buttons below." : "No lines."}</td></tr></tbody>
          )}
          {rfq.lines.map((l) => (
            <EditableRow
              key={l.id}
              testId="rfq-line"
              values={{
                "#": l.sequence, Item: l.description, Qty: l.quantity, Unit: l.unit, "Price ($)": l.unitPrice, "Lead time (days)": l.leadDays,
                Total: l.total, For: l.forQuote ? l.forQuote.label : l.forJobs.map((j) => j.label).join(", ") || "Stock",
                [draft ? "Note for the supplier" : "Supplier's note"]: draft ? l.note : l.replyNote,
              }}
              colSpan={columns.length}
              action={open ? updateRfqLineAction.bind(null, rfq.id, l.id) : undefined}
              actions={draft ? <RemoveRfqLineButton id={rfq.id} lineId={l.id} /> : undefined}
              cells={
                <>
                  <td className="px-2 py-1.5 text-steel">{l.sequence}</td>
                  <td className="px-2 py-1.5">
                    {l.partId ? <Link href={`/parts/${l.partId}`} className={link}>{l.description}</Link> : l.description}
                    {l.stockPerUnit && <span className="block text-xs text-steel">{l.stockPerUnit} per {l.unit}</span>}
                    {!draft && l.note && <span className="block text-xs text-steel">Asked: {l.note}</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    {draft ? <CellInput label={`Quantity (${l.unit})`} name="quantity" inputMode="decimal" defaultValue={l.quantity} className="w-20 text-right" /> : l.quantity}
                  </td>
                  <td className="px-2 py-1.5">{l.unit}</td>
                  <td className="px-2 py-1.5 text-right">
                    {open ? (
                      <CellInput key={`p-${l.unitPrice}`} label={`Price per ${l.unit} ($), line ${l.sequence}`} name="unitPrice" inputMode="decimal" defaultValue={l.unitPrice && priceText(l.unitPrice)} placeholder="—" className="w-24 text-right" />
                    ) : l.unitPrice ? priceText(l.unitPrice) : "—"}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    {open ? (
                      <CellInput key={`d-${l.leadDays}`} label={`Lead time (days), line ${l.sequence}`} name="leadDays" inputMode="numeric" defaultValue={l.leadDays} placeholder="—" className="w-16 text-right" />
                    ) : l.leadDays || "—"}
                  </td>
                  <td className="px-2 py-1.5 text-right font-medium" data-testid="rfq-line-total">{l.total ? formatMoney(l.total) : <span className="font-normal text-steel">No price</span>}</td>
                  <td className="px-2 py-1.5" data-testid="rfq-line-jobs">
                    {l.forQuote ? (
                      <span className="block whitespace-nowrap">
                        Quote <Link href={`/quotes/${l.forQuote.id}`} className={link}>{l.forQuote.label}</Link> ({l.forQuote.what})
                        {l.forQuote.draft && l.unitPrice && rfq.status !== "CANCELLED" && (
                          <span className="mt-1 block"><UsePriceButton rfqId={rfq.id} quoteId={l.forQuote.id} rfqLineId={l.id} label={`Use on ${l.forQuote.label}`} /></span>
                        )}
                      </span>
                    ) : l.forJobs.length > 0 ? l.forJobs.map((j) => (
                      <span key={j.jobId} className="block whitespace-nowrap">
                        <Link href={`/jobs/${j.jobId}`} className={link}>{j.label}</Link>: {j.quantity} {l.unit}
                      </span>
                    )) : <span className="text-steel">Stock</span>}
                    {l.po && <span className="block whitespace-nowrap">On <Link href={`/purchasing/${l.po.id}`} className={link}>{l.po.label}</Link></span>}
                  </td>
                  <td className="px-2 py-1.5">
                    {draft ? (
                      <CellInput label={`Note for the supplier, line ${l.sequence}`} name="note" defaultValue={l.note ?? ""} className="min-w-40" />
                    ) : open ? (
                      <CellInput label={`Supplier's note, line ${l.sequence}`} name="replyNote" defaultValue={l.replyNote ?? ""} className="min-w-40" />
                    ) : l.replyNote ?? ""}
                  </td>
                </>
              }
            />
          ))}
        </LineGrid>
        {draft && <RfqAddButtons id={rfq.id} requirements={requirements} productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))} />}
      </RecordSection>
    </div>
  );
}
