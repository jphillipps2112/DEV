import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getPurchaseOrder, PO_STATUS_LABELS } from "@/server/services/purchasing";
import { partLabel } from "@/server/services/parts";
import { listJobs } from "@/server/services/jobs";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney, priceText } from "@/lib/money";
import { Badge, NoAccess } from "@/components/ui";
import { AutoSaveForm, CellInput, CellTextArea, EditableRow, HeaderField, LineGrid } from "@/components/line-grid";
import { AddAllocationForm, PoStatusButtons, ReceiveLineForm, RemoveAllocationButton, RemovePoLineButton } from "../po-forms";
import { updatePoLineAction, updatePurchaseOrderAction } from "../actions";
import { PoAddButtons } from "./po-add-buttons";
import { requirementOptions } from "../requirement-options";
import { listProductClasses } from "@/server/services/product-classes";
import { startingPart } from "../../parts/starting-part";

export const metadata = { title: "Purchase order — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

export default async function PurchaseOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ part?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  const { part: startPart } = await searchParams;
  let po;
  try {
    po = await getPurchaseOrder(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Purchase order not found. <Link href="/purchasing" className={link}>Back to purchasing</Link></p>;
    throw e;
  }
  const draft = po.status === "DRAFT";
  const receiving = po.status === "ORDERED" || po.status === "PARTIAL";
  const finished = po.status === "RECEIVED" || po.status === "CLOSED" || po.status === "CANCELLED";
  const [productClasses, jobs, started, requirements] = await Promise.all([
    draft ? listProductClasses(auth) : [],
    finished ? [] : listJobs(auth, { status: "ACTIVE" }),
    draft ? startingPart(auth, startPart) : null,
    draft ? requirementOptions(auth) : [],
  ]);
  const jobOptions = jobs.map((j) => ({ value: j.id, label: `${j.label} · ${partLabel(j.part)} · ${j.customer?.name ?? "For stock"}` }));

  const dateInput = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
  const columns = [
    { label: "#" }, { label: "Item" }, { label: "Qty", right: true }, { label: "Unit" }, { label: "Price ($)", right: true },
    { label: "Total", right: true }, { label: "Due" }, { label: "For jobs / stock" },
    ...(draft ? [] : [{ label: "Received" }]),
    { label: "" },
  ];

  return (
    <div className="space-y-6">
      <Link href="/purchasing" className={`text-sm ${link}`}>← Purchasing</Link>

      {/* Header: the order as a whole */}
      <RecordHeaderCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {po.label} <Badge tone={receiving ? "amber" : "slate"}>{PO_STATUS_LABELS[po.status]}</Badge>
          </h1>
          <div className="flex flex-wrap items-start gap-2">
            {receiving && (
              <Link href={`/receiving/new?po=${po.id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">Create receiver</Link>
            )}
            <Link href={`/purchasing/${po.id}/print`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Print PO</Link>
            <PoStatusButtons id={po.id} status={po.status} />
          </div>
        </div>
        <AutoSaveForm action={updatePurchaseOrderAction.bind(null, po.id)} testId="po-header" className="space-y-1">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <HeaderField label="Supplier"><Link href={`/suppliers/${po.supplier.id}`} className={link}>{po.supplier.name}</Link></HeaderField>
            <HeaderField label="Ordered">{fmt(po.orderedAt)}</HeaderField>
            <HeaderField label="Due date">
              {finished ? fmt(po.dueDate) : <CellInput label="Due date" name="dueDate" type="date" defaultValue={dateInput(po.dueDate)} className="-mx-1.5 max-w-44" />}
            </HeaderField>
            <HeaderField label="Total"><span className="font-semibold" data-testid="po-total">{formatMoney(po.total)}</span></HeaderField>
            <HeaderField label="Notes (printed on the PO)" wide>
              {finished ? <span className="whitespace-pre-line">{po.notes ?? "—"}</span> : <CellTextArea label="Notes (printed on the PO)" name="notes" defaultValue={po.notes ?? ""} className="-mx-1.5" />}
            </HeaderField>
          </div>
        </AutoSaveForm>
      </RecordHeaderCard>

      {/* Lines */}
      <section className="scroll-mt-14 space-y-2" id="sec-lines" data-jump="Lines">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Lines <span className="text-base font-normal text-slate-600">· total {formatMoney(po.total)}</span></h2>
          {draft && <p className="text-sm text-steel">Type in a cell and press Enter or Tab to save. When it’s sent to the supplier, use “Mark as ordered”.</p>}
        </div>
        <LineGrid columns={columns} testId="po-lines">
          {po.lines.length === 0 && (
            <tbody><tr><td colSpan={columns.length} className="px-3 py-3 text-slate-600">{draft ? "No lines yet. Add them with the buttons below." : "No lines."}</td></tr></tbody>
          )}
          {po.lines.map((l) => {
            const stocked = l.part !== null;
            const jobsCell = (
              <td className="px-2 py-1.5">
                {l.forJobs.length > 0 ? (
                  <ul className="space-y-0.5" data-testid="po-line-jobs">
                    {l.forJobs.map((j) => (
                      <li key={j.id} className="flex flex-wrap items-center gap-1">
                        <span>
                          For <Link href={`/jobs/${j.jobId}`} className={link}>{j.label}</Link>: {j.quantity} {l.unit}
                          {!draft && ` (received ${j.received})`}
                        </span>
                        {!finished && j.received === "0" && <RemoveAllocationButton id={po.id} allocationId={j.id} />}
                      </li>
                    ))}
                    <li data-testid="po-line-stock">For stock: {l.forStock} {l.unit}</li>
                  </ul>
                ) : (
                  <span className="text-steel">{stocked ? "Stock" : "Not stocked"}</span>
                )}
              </td>
            );
            const detail = (
              <div className="space-y-3">
                {l.stockPerUnit && <p className="text-sm text-slate-600">{l.stockPerUnit} per {l.unit}</p>}
                {!finished && jobOptions.length > 0 && <AddAllocationForm id={po.id} lineId={l.id} unit={l.unit} jobs={jobOptions} />}
                {l.receipts.length > 0 && (
                  <ul className="text-sm text-slate-700">
                    {l.receipts.map((r) => (
                      <li key={r.id}>
                        {r.receiver && <><Link href={`/receiving/${r.receiver.id}`} className={link}>{r.receiver.label}</Link>{" · "}</>}
                        {fmt(r.receivedAt)}: {r.quantity} {l.unit} at ${priceText(r.unitPrice)}
                        {r.lotNumber && ` · lot/heat ${r.lotNumber}`}
                        {r.location && ` · bin ${r.location}`}
                        {r.byName && ` · ${r.byName}`}
                        {r.distribution && <span className="block text-steel">→ {r.distribution}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {receiving && <ReceiveLineForm id={po.id} lineId={l.id} unit={l.unit} remaining={l.remaining} stocked={stocked} forJobs={l.forJobs.length > 0} />}
              </div>
            );
            return (
              <EditableRow
                key={l.id}
                testId="po-line"
                values={{
                  "#": l.sequence, Item: l.description, Qty: l.quantity, Unit: l.unit, "Price ($)": l.unitPrice, Total: l.total,
                  Due: dateInput(l.dueDate), "For jobs / stock": l.forJobs.map((j) => j.label).join(", ") || "Stock", Received: l.received,
                }}
                colSpan={columns.length}
                action={draft ? updatePoLineAction.bind(null, po.id, l.id) : undefined}
                detail={detail}
                detailLabel={receiving ? "Receive" : "Details"}
                detailOpen={receiving && l.remaining !== "0"}
                actions={draft ? <RemovePoLineButton id={po.id} lineId={l.id} /> : undefined}
                cells={
                  <>
                    <td className="px-2 py-1.5 text-steel">{l.sequence}</td>
                    <td className="px-2 py-1.5">
                      {l.part ? (
                        <Link href={`/parts/${l.part.id}`} className={link}>{l.description}</Link>
                      ) : draft ? (
                        <CellInput label="Description" name="description" defaultValue={l.description} className="min-w-48" />
                      ) : (
                        l.description
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {draft ? <CellInput label={`Quantity (${l.unit})`} name="quantity" inputMode="decimal" defaultValue={l.quantity} className="w-20 text-right" /> : l.quantity}
                    </td>
                    <td className="px-2 py-1.5">{l.unit}</td>
                    <td className="px-2 py-1.5 text-right">
                      {draft ? <CellInput label={`Price per ${l.unit} ($)`} name="unitPrice" inputMode="decimal" defaultValue={priceText(l.unitPrice)} className="w-24 text-right" /> : priceText(l.unitPrice)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-medium">{formatMoney(l.total)}</td>
                    <td className="px-2 py-1.5">
                      {draft ? <CellInput label="Line due date" name="dueDate" type="date" defaultValue={dateInput(l.dueDate)} className="w-36" /> : fmt(l.dueDate)}
                    </td>
                    {jobsCell}
                    {!draft && <td className="whitespace-nowrap px-2 py-1.5" data-testid="po-line-received">Received {l.received} of {l.quantity} {l.unit}</td>}
                  </>
                }
              />
            );
          })}
        </LineGrid>
        {draft && (
          <PoAddButtons
            poId={po.id}
            supplierId={po.supplier.id}
            requirements={requirements}
            jobs={jobOptions}
            productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))}
            startPartSearch={!!started}
            startQuery={started?.partNumber}
          />
        )}
      </section>
    </div>
  );
}
