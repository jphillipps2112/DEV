import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getPurchaseOrder, PO_STATUS_LABELS } from "@/server/services/purchasing";
import { listParts, partLabel } from "@/server/services/parts";
import { listJobs } from "@/server/services/jobs";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/quantity";
import { Badge, NoAccess } from "@/components/ui";
import { AddAllocationForm, AddPoLineForm, EditPoLineForm, PoDetailsForm, PoStatusButtons, ReceiveLineForm, RemoveAllocationButton, RemovePoLineButton } from "../po-forms";

export const metadata = { title: "Purchase order — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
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
  const [parts, jobs] = await Promise.all([draft ? listParts(auth, { usableOnly: true }) : [], finished ? [] : listJobs(auth, { status: "ACTIVE" })]);
  const jobOptions = jobs.map((j) => ({ value: j.id, label: `${j.label} · ${partLabel(j.part)} · ${j.customer?.name ?? "For stock"}` }));

  return (
    <div className="space-y-6">
      <Link href="/purchasing" className={`text-sm ${link}`}>← Purchasing</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {po.label} <Badge tone={receiving ? "amber" : "slate"}>{PO_STATUS_LABELS[po.status]}</Badge>
          </h1>
          <p className="text-lg"><Link href={`/suppliers/${po.supplier.id}`} className={link}>{po.supplier.name}</Link></p>
          <p className="text-sm text-slate-600">Ordered {fmt(po.orderedAt)} · due {fmt(po.dueDate)}</p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Link href={`/purchasing/${po.id}/print`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Print PO</Link>
          <PoStatusButtons id={po.id} status={po.status} />
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Lines <span className="text-base font-normal text-slate-600">· total {formatMoney(po.total)}</span></h2>
        {po.lines.length === 0 ? (
          <p className="text-slate-600">No lines yet.</p>
        ) : (
          <div className="space-y-3">
            {po.lines.map((l) => (
              <div key={l.id} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" data-testid="po-line">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {l.part ? <Link href={`/parts/${l.part.id}`} className={link}>{l.description}</Link> : l.description}
                    </p>
                    <p className="text-sm text-slate-600">
                      {l.quantity} {l.unit} × ${l.unitPrice} = {formatMoney(l.total)}
                      {l.stockPerUnit && ` · ${l.stockPerUnit} per ${l.unit}`}
                      {l.dueDate && ` · due ${fmt(l.dueDate)}`}
                      {!l.part && " · not stocked"}
                    </p>
                    {!draft && <p className="text-sm" data-testid="po-line-received">Received {l.received} of {l.quantity} {l.unit}</p>}
                  </div>
                  {draft && <RemovePoLineButton id={po.id} lineId={l.id} />}
                </div>
                {l.forJobs.length > 0 && (
                  <ul className="space-y-1 text-sm" data-testid="po-line-jobs">
                    {l.forJobs.map((j) => (
                      <li key={j.id} className="flex flex-wrap items-center gap-2">
                        <span>
                          For <Link href={`/jobs/${j.jobId}`} className={link}>{j.label}</Link>: {j.quantity} {l.unit}
                          {!draft && ` (received ${j.received})`}
                        </span>
                        {!finished && j.received === "0" && <RemoveAllocationButton id={po.id} allocationId={j.id} />}
                      </li>
                    ))}
                    <li data-testid="po-line-stock">For stock: {l.forStock} {l.unit}</li>
                  </ul>
                )}
                {draft && <EditPoLineForm id={po.id} lineId={l.id} unit={l.unit} quantity={l.quantity} unitPrice={l.unitPrice} />}
                {!finished && jobOptions.length > 0 && <AddAllocationForm id={po.id} lineId={l.id} unit={l.unit} jobs={jobOptions} />}
                {l.receipts.length > 0 && (
                  <ul className="text-sm text-slate-700">
                    {l.receipts.map((r) => (
                      <li key={r.id}>
                        {fmt(r.receivedAt)}: {r.quantity} {l.unit} at ${r.unitPrice}
                        {r.lotNumber && ` · lot/heat ${r.lotNumber}`}
                        {r.byName && ` · ${r.byName}`}
                      </li>
                    ))}
                  </ul>
                )}
                {receiving && <ReceiveLineForm id={po.id} lineId={l.id} unit={l.unit} remaining={l.remaining} stocked={l.part !== null} forJobs={l.forJobs.length > 0} />}
              </div>
            ))}
          </div>
        )}
        {draft && (
          <AddPoLineForm
            id={po.id}
            parts={parts.map((p) => ({
              id: p.id,
              label: `${partLabel(p)} — ${p.description}`,
              unit: p.buyUnit ?? p.stockUnit,
              price: p.unitCost === null ? null : formatQty(p.unitCost),
            }))}
            jobs={jobOptions}
          />
        )}
        {draft && po.lines.length > 0 && <p className="text-sm text-steel">When it’s sent to the supplier, use “Mark as ordered”; then you can receive against it.</p>}
      </section>

      {!finished ? (
        <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold">Details</h2>
          <PoDetailsForm id={po.id} dueDate={po.dueDate ? po.dueDate.toISOString().slice(0, 10) : ""} notes={po.notes ?? ""} />
        </section>
      ) : (
        po.notes && <p className="whitespace-pre-line"><span className="font-medium">Notes:</span> {po.notes}</p>
      )}
    </div>
  );
}
