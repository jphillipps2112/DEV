import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getSalesOrder, LINE_PROGRESS_LABELS } from "@/server/services/sales-orders";
import { newerRevisions, partLabel } from "@/server/services/parts";
import { listProductClasses } from "@/server/services/product-classes";
import { PartSearchButton } from "@/components/part-search";
import { startingPart } from "../../parts/starting-part";
import { NewerRevisionNote } from "@/components/revision-note";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { assemblyPartIds } from "@/server/services/job-plan";
import { JOB_STATUS_LABELS, suggestedStockQuantity } from "@/server/services/jobs";
import { quoteNumberLabel } from "@/server/services/quotes";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney, priceText } from "@/lib/money";
import { NoAccess } from "@/components/ui";
import { LineCharges } from "@/components/line-charges";
import { listMiscCharges } from "@/server/services/misc-charges";
import { addSalesOrderPartAction, addOrderChargeAction, removeOrderChargeAction, updateOrderChargeAction, updateSalesOrderAction, updateSalesOrderLineAction } from "../actions";
import { CancelReopenButton, CreateJobsButton, ReleaseForm, RemoveLineButton, SoAddRow } from "../so-forms";
import { AutoSaveForm, CellHidden, CellInput, CellSelect, CellTextArea, EditableRow, HeaderField, LineGrid } from "@/components/line-grid";

export const metadata = { title: "Sales order — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const dateValue = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { timeZone: "UTC" }) : "—");

export default async function SalesOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ part?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  const { part: startPart } = await searchParams;
  let o;
  try {
    o = await getSalesOrder(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Sales order not found. <Link href="/sales-orders" className={link}>Back to sales orders</Link></p>;
    throw e;
  }
  const open = o.status === "OPEN";
  const newer = await newerRevisions(auth, o.lines.map((l) => l.partId));
  const [productClasses, assemblies, started] = await Promise.all([
    open ? listProductClasses(auth) : Promise.resolve([]),
    assemblyPartIds(auth, o.lines.flatMap((l) => (l.partId ? [l.partId] : []))),
    open ? startingPart(auth, startPart) : Promise.resolve(null),
  ]);
  const chargeOptions = open ? await listMiscCharges(auth) : [];
  // Suggested extra for stock when releasing a part line (from its make quantity and reorder point).
  const stockSuggestions = new Map(
    await Promise.all(
      (open ? o.lines.filter((l) => l.partId && l.toRelease > 0) : []).map(
        async (l) => [l.id, await suggestedStockQuantity(auth, l.partId!, l.toRelease)] as const,
      ),
    ),
  );
  const terms = Object.entries(PAYMENT_TERMS_LABELS).map(([value, label]) => ({ value, label }));
  const columns = [
    { label: "#" }, { label: "Item" }, { label: "Qty", right: true }, { label: "Unit price ($)", right: true }, { label: "Total", right: true },
    { label: "Need by" }, { label: "Promised" }, { label: "Progress" }, { label: "Jobs" }, { label: "" },
  ];
  const s = o.shipTo;
  const box = (label: string, name: string, value: string | null, extra: Record<string, string> = {}) =>
    open ? <CellInput label={label} name={name} defaultValue={value ?? ""} className="-mx-1.5" {...extra} /> : <span>{value || "—"}</span>;

  return (
    <div className="space-y-6">
      <Link href="/sales-orders" className={`text-sm ${link}`}>← Sales orders</Link>

      {/* Header: the order as a whole */}
      <RecordHeaderCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {o.label}
            <span className="rounded-full bg-slate-100 px-3 py-0.5 text-sm font-medium text-slate-700" data-testid="so-status">{o.statusLabel}</span>
            {o.late && <span className="rounded bg-red-100 px-2 py-0.5 text-sm font-semibold text-red-800">Late</span>}
          </h1>
          <div className="flex flex-wrap items-start gap-2">
            <Link href={`/sales-orders/${o.id}/print`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
              Print acknowledgment
            </Link>
            {open && o.lines.some((l) => l.toRelease > 0 && l.progress !== "SHIPPED") && <CreateJobsButton id={o.id} />}
            <CancelReopenButton id={o.id} cancelled={!open} />
          </div>
        </div>
        {!open && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">This order is cancelled. Reopen it to change it or make jobs.</p>}
        <AutoSaveForm action={updateSalesOrderAction.bind(null, o.id)} testId="so-header-form" className="space-y-1">
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <HeaderField label="Customer"><Link href={`/customers/${o.customer.id}`} className={link}>{o.customer.name}</Link></HeaderField>
            <HeaderField label="Customer PO">{box("Customer PO", "customerPo", o.customerPo)}</HeaderField>
            <HeaderField label="Entered"><span data-testid="so-dates">{fmt(o.enteredAt)}{o.enteredByName ? ` by ${o.enteredByName}` : ""}</span></HeaderField>
            <HeaderField label="Order total"><span className="font-semibold" data-testid="so-total">{formatMoney(o.total)}</span></HeaderField>
            <HeaderField label="Need-by date">{box("Need-by date", "needBy", dateValue(o.needBy), { type: "date" })}</HeaderField>
            <HeaderField label="Promise date">{box("Promise date", "promiseDate", dateValue(o.promiseDate), { type: "date" })}</HeaderField>
            <HeaderField label="Payment terms">
              {open ? <CellSelect label="Payment terms" name="paymentTerms" defaultValue={o.paymentTerms} options={terms} className="-mx-1.5" /> : PAYMENT_TERMS_LABELS[o.paymentTerms]}
            </HeaderField>
            <HeaderField label="From quote">{o.quote ? <Link href={`/quotes/${o.quote.id}`} className={link}>{quoteNumberLabel(o.quote.number)}</Link> : "—"}</HeaderField>
            <HeaderField label="Ship to" wide>
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
                {box("Ship to", "shipToName", s.name)}
                {box("Address line 1", "shipToLine1", s.line1)}
                {box("Address line 2", "shipToLine2", s.line2, { placeholder: open ? "Address line 2" : "" })}
                <div className="grid grid-cols-[2fr_1fr_1fr] gap-1">
                  {box("City", "shipToCity", s.city, { placeholder: open ? "City" : "" })}
                  {box("State", "shipToState", s.state, { placeholder: open ? "State" : "" })}
                  {box("Postal code", "shipToPostal", s.postal, { placeholder: open ? "Postal" : "" })}
                </div>
                {box("Country", "shipToCountry", s.country, { placeholder: open ? "Country" : "" })}
              </div>
            </HeaderField>
            <HeaderField label="Notes" wide>
              {open ? <CellTextArea label="Notes" name="notes" defaultValue={o.notes ?? ""} className="-mx-1.5" /> : <span className="whitespace-pre-line">{o.notes || "—"}</span>}
            </HeaderField>
          </div>
          {open && <p className="text-xs text-steel">Fields save when you leave them. A new customer PO is copied onto this order&apos;s jobs.</p>}
        </AutoSaveForm>
      </RecordHeaderCard>

      {/* Lines */}
      <section className="scroll-mt-14 space-y-2" id="sec-lines" data-jump="Lines">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Lines</h2>
          {open && <p className="text-sm text-steel">Type in a cell and press Enter or Tab to save. Blank dates use the order&apos;s. Make jobs and add charges under “Jobs & charges”.</p>}
        </div>
        <LineGrid columns={columns} testId="so-lines">
          {o.lines.length === 0 && !open && (
            <tbody><tr><td colSpan={columns.length} className="px-3 py-3 text-slate-600">No lines.</td></tr></tbody>
          )}
          {o.lines.map((l) => {
            const detail = (
              <div className="space-y-4">
                {open ? (
                  <AutoSaveForm action={updateSalesOrderLineAction.bind(null, o.id, l.id)} className="max-w-2xl">
                    <input type="hidden" name="quantity" value={String(l.quantity)} readOnly />
                    <input type="hidden" name="unitPrice" value={l.unitPrice} readOnly />
                    <input type="hidden" name="needBy" value={dateValue(l.ownNeedBy)} readOnly />
                    <input type="hidden" name="promiseDate" value={dateValue(l.ownPromiseDate)} readOnly />
                    <HeaderField label="Line notes"><CellInput label="Line notes" name="notes" defaultValue={l.notes ?? ""} className="-mx-1.5" /></HeaderField>
                  </AutoSaveForm>
                ) : (
                  l.notes && <p className="text-sm text-slate-600">{l.notes}</p>
                )}
                <LineCharges
                  editable={open}
                  total={l.chargesTotal}
                  options={chargeOptions}
                  add={addOrderChargeAction.bind(null, o.id, l.id)}
                  charges={l.charges.map((c) => ({
                    ...c,
                    update: updateOrderChargeAction.bind(null, o.id, c.id),
                    remove: removeOrderChargeAction.bind(null, o.id, c.id),
                  }))}
                />
                {open && (
                  <div className="space-y-1 border-t border-slate-200 pt-3">
                    <h4 className="font-semibold">Make a job</h4>
                    <ReleaseForm id={o.id} lineId={l.id} toRelease={l.toRelease} promiseDate={l.promiseDate}
                      stock={l.partId ? (stockSuggestions.get(l.id) ?? { quantity: 0, reason: "" }) : null}
                      isAssembly={l.partId !== null && assemblies.has(l.partId)} />
                  </div>
                )}
              </div>
            );
            return (
              <EditableRow
                key={l.id}
                testId="so-line"
                values={{
                  "#": l.lineNumber, Item: `${partLabel(l.item)} ${l.item.description ?? ""}`.trim(), Qty: l.quantity, "Unit price ($)": l.unitPrice,
                  Total: l.total, "Need by": dateValue(l.needBy), Promised: dateValue(l.promiseDate), Progress: LINE_PROGRESS_LABELS[l.progress],
                  Jobs: l.jobs.map((j) => j.label).join(", "),
                }}
                colSpan={columns.length}
                action={open ? updateSalesOrderLineAction.bind(null, o.id, l.id) : undefined}
                detail={detail}
                detailLabel="Jobs & charges"
                actions={open && l.jobs.length === 0 ? <RemoveLineButton id={o.id} lineId={l.id} /> : undefined}
                cells={
                  <>
                    <td className="px-2 py-1.5 text-steel">{l.lineNumber}</td>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{partLabel(l.item)}
                        {l.freeform && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">Quick item</span>}
                      </div>
                      <div className="text-xs text-slate-600">{l.item.description}</div>
                      <NewerRevisionNote newer={l.partId ? newer.get(l.partId) : undefined} />
                      {open && <CellHidden name="notes" value={l.notes ?? ""} />}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {open ? <CellInput label="Quantity" name="quantity" inputMode="numeric" defaultValue={String(l.quantity)} className="w-20 text-right" /> : l.quantity}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {open ? <CellInput label="Unit price ($)" name="unitPrice" inputMode="decimal" defaultValue={priceText(l.unitPrice)} className="w-24 text-right" /> : formatMoney(l.unitPrice)}
                    </td>
                    <td className="px-2 py-1.5 text-right" data-testid="so-line-total">
                      <div className="font-medium">{formatMoney(l.total)}</div>
                      {l.charges.length > 0 && <div className="text-xs text-slate-600">{formatMoney(l.partsTotal)} + charges {formatMoney(l.chargesTotal)}</div>}
                    </td>
                    <td className="px-2 py-1.5">
                      {open ? <CellInput label="Need by" name="needBy" type="date" defaultValue={dateValue(l.ownNeedBy)} className="w-36" /> : fmt(l.needBy)}
                      {open && !l.ownNeedBy && <div className="px-1.5 text-xs text-steel">Order&apos;s: {fmt(l.needBy)}</div>}
                    </td>
                    <td className="px-2 py-1.5" data-testid="so-line-promised">
                      {open ? <CellInput label="Promise date" name="promiseDate" type="date" defaultValue={dateValue(l.ownPromiseDate)} className="w-36" /> : fmt(l.promiseDate)}
                      {open && !l.ownPromiseDate && <div className="px-1.5 text-xs text-steel">Order&apos;s: {fmt(l.promiseDate)}</div>}
                      {l.late && <span className="ml-1 rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800">Late</span>}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="font-medium" data-testid="so-line-progress">{LINE_PROGRESS_LABELS[l.progress]}</div>
                      <div className="text-xs text-slate-600">Released {l.released} of {l.quantity} · shipped {l.shipped}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      {l.jobs.length > 0 ? (
                        <ul className="space-y-0.5 text-xs" data-testid="so-line-jobs">
                          {l.jobs.map((j) => (
                            <li key={j.id}>
                              <Link href={`/jobs/${j.id}`} className={link}>{j.label}</Link>{" "}
                              <span className="text-slate-600">× {j.quantity}{j.stockQuantity > 0 ? ` (+${j.stockQuantity} for stock)` : ""} · {JOB_STATUS_LABELS[j.status]} · due {fmt(j.dueDate)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : <span className="text-xs text-steel">None yet</span>}
                    </td>
                  </>
                }
              />
            );
          })}
          {open && <SoAddRow id={o.id} />}
        </LineGrid>
        {open && (
          <div className="flex flex-wrap items-center gap-3" data-testid="so-add">
            <PartSearchButton
              big
              startOpen={!!started}
              initialQuery={started?.partNumber}
              purpose="SELL"
              customerId={o.customer.id}
              customerName={o.customer.name}
              productClasses={productClasses.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }))}
              intro={`Parts that can go on this order: ${o.customer.name}’s parts and shop parts, active revisions only. Type the quantity and price first; each Add makes a line.`}
              quantityLabel="Quantity"
              priceLabel="Unit price ($)"
              addedTo="the order"
              emptyHint="Try fewer words or another filter, or type a quick item in the last row."
              onAdd={addSalesOrderPartAction.bind(null, o.id)}
            />
          </div>
        )}
      </section>
    </div>
  );
}
