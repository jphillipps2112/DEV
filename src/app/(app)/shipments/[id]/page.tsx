import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { jobNumberLabel } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { getShipment, shipmentNumberLabel } from "@/server/services/shipping";
import { UserFacingError } from "@/server/services/errors";
import { ActionButton } from "@/components/action-button";
import { fmtDue } from "../../jobs/job-badges";
import { updateShipmentDetailsAction, voidShipmentAction } from "../actions";
import { AutoSaveForm, CellInput, CellTextArea, EditableRow, HeaderField, LineGrid, type GridColumn } from "@/components/line-grid";

export const metadata = { title: "Shipment — WorkingMan ERP" };

export default async function ShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  let s;
  try {
    s = await getShipment(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) {
      return <p>Shipment not found. <Link href="/shipments" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Back to shipping</Link></p>;
    }
    throw e;
  }
  const voided = s.status === "VOIDED";
  const canEdit = !voided && hasRole(auth, "ADMIN", "OFFICE");
  const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
  const columns: GridColumn[] = [
    { label: "Job" }, { label: "Part" }, { label: "PO" }, { label: "Ordered", right: true }, { label: "Shipped before", right: true },
    { label: "This shipment", right: true }, { label: "Backordered", right: true }, { label: "" },
  ];
  const fields = (
    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
      <HeaderField label="Customer">{s.customer.name}</HeaderField>
      <HeaderField label="Shipped">{fmtDue(s.shipDate)}{s.createdByName ? ` by ${s.createdByName}` : ""}</HeaderField>
      <HeaderField label="Carrier">
        {canEdit ? <CellInput label="Carrier" name="carrier" defaultValue={s.carrier ?? ""} placeholder="e.g. UPS Ground" className="-mx-1.5" /> : (s.carrier ?? "—")}
      </HeaderField>
      <HeaderField label="Tracking number">
        {canEdit ? <CellInput label="Tracking number" name="trackingNumber" defaultValue={s.trackingNumber ?? ""} className="-mx-1.5" /> : (s.trackingNumber ?? "—")}
      </HeaderField>
      <HeaderField label="Ship to"><span className="whitespace-pre-line">{s.shipTo.join("\n")}</span></HeaderField>
      <HeaderField label="Notes (printed on the packing slip)" wide>
        {canEdit ? <CellTextArea label="Notes (printed on the packing slip)" name="notes" defaultValue={s.notes ?? ""} className="-mx-1.5" />
          : <span className="whitespace-pre-line">{s.notes ?? "—"}</span>}
      </HeaderField>
    </div>
  );
  return (
    <div className="space-y-6">
      <Link href="/shipments" className={`text-sm ${link}`}>← Shipping</Link>

      {/* Header: the shipment as a whole */}
      <RecordHeaderCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="flex items-center gap-3 text-2xl font-semibold">
            {shipmentNumberLabel(s.number)}
            {voided && <span className="rounded bg-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700">Void</span>}
          </h1>
          <div className="flex gap-2">
            {!voided && (
              <Link href={`/shipments/${s.id}/print`} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
                Print packing slip
              </Link>
            )}
            {canEdit && (
              <ActionButton action={voidShipmentAction.bind(null, s.id)} tone="danger" confirmText="Void this shipment? Its quantities will no longer count as shipped.">
                Void shipment
              </ActionButton>
            )}
          </div>
        </div>
        {voided && (
          <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">
            This shipment was voided{s.voidedAt ? ` on ${fmtDue(s.voidedAt)}` : ""}. Its quantities don’t count as shipped.
          </p>
        )}
        {canEdit ? <AutoSaveForm action={updateShipmentDetailsAction.bind(null, s.id)} testId="shipment-header" className="space-y-1">{fields}</AutoSaveForm> : fields}
      </RecordHeaderCard>

      <section className="scroll-mt-14 space-y-2" id="sec-what-shipped" data-jump="What shipped">
        <h2 className="text-lg font-semibold">What shipped</h2>
        <LineGrid columns={columns} testId="shipment-lines">
          {s.lines.map((l) => (
            <EditableRow
              key={l.id}
              testId="shipment-line"
              values={{
                Job: jobNumberLabel(l.job.number), Part: `${partLabel(l.job.part)} ${l.job.part.description ?? ""}`.trim(), PO: l.job.customerPo,
                Ordered: l.ordered, "Shipped before": l.shippedBefore, "This shipment": l.quantity, Backordered: l.finalShipment ? 0 : l.backordered,
              }}
              colSpan={columns.length}
              cells={
                <>
                  <td className="px-2 py-1.5"><Link href={`/jobs/${l.job.id}`} className={link}>{jobNumberLabel(l.job.number)}</Link></td>
                  <td className="px-2 py-1.5">{partLabel(l.job.part)} — {l.job.part.description}</td>
                  <td className="px-2 py-1.5">{l.job.customerPo ?? "—"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{l.ordered}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{l.shippedBefore}</td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{l.quantity}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{l.finalShipment ? "0 (final)" : l.backordered}</td>
                </>
              }
            />
          ))}
        </LineGrid>
        <p className="text-xs text-slate-500">Quantities are fixed once shipped. To change them, void this shipment and ship again.</p>
      </section>
    </div>
  );
}
