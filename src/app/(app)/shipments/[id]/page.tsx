import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { jobNumberLabel } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { getShipment, shipmentNumberLabel } from "@/server/services/shipping";
import { UserFacingError } from "@/server/services/errors";
import { ActionButton } from "@/components/action-button";
import { fmtDue } from "../../jobs/job-badges";
import { voidShipmentAction } from "../actions";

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
  return (
    <div className="space-y-6">
      <Link href="/shipments" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Shipping</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-3 text-2xl font-semibold">
            {shipmentNumberLabel(s.number)}
            {voided && <span className="rounded bg-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700">Void</span>}
          </h1>
          <p className="text-slate-600">
            {s.customer.name} · shipped {fmtDue(s.shipDate)}{s.createdByName ? ` by ${s.createdByName}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {!voided && (
            <Link href={`/shipments/${s.id}/print`} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
              Print packing slip
            </Link>
          )}
          {!voided && hasRole(auth, "ADMIN", "OFFICE") && (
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
      <dl className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-3">
        <div><dt className="text-sm text-slate-500">Ship to</dt><dd className="whitespace-pre-line">{s.shipTo.join("\n")}</dd></div>
        <div><dt className="text-sm text-slate-500">Carrier</dt><dd>{s.carrier ?? "—"}</dd></div>
        <div><dt className="text-sm text-slate-500">Tracking</dt><dd>{s.trackingNumber ?? "—"}</dd></div>
        {s.notes && <div className="sm:col-span-3"><dt className="text-sm text-slate-500">Notes</dt><dd className="whitespace-pre-line">{s.notes}</dd></div>}
      </dl>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Job</th>
              <th className="px-4 py-2 font-medium">Part</th>
              <th className="px-4 py-2 font-medium">PO</th>
              <th className="px-4 py-2 text-right font-medium">Ordered</th>
              <th className="px-4 py-2 text-right font-medium">Shipped before</th>
              <th className="px-4 py-2 text-right font-medium">This shipment</th>
              <th className="px-4 py-2 text-right font-medium">Backordered</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={l.id} className="border-t border-slate-100" data-testid="shipment-line">
                <td className="px-4 py-2"><Link href={`/jobs/${l.job.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{jobNumberLabel(l.job.number)}</Link></td>
                <td className="px-4 py-2">{partLabel(l.job.part)} — {l.job.part.description}</td>
                <td className="px-4 py-2">{l.job.customerPo ?? "—"}</td>
                <td className="px-4 py-2 text-right tabular-nums">{l.ordered}</td>
                <td className="px-4 py-2 text-right tabular-nums">{l.shippedBefore}</td>
                <td className="px-4 py-2 text-right font-semibold tabular-nums">{l.quantity}</td>
                <td className="px-4 py-2 text-right tabular-nums">{l.finalShipment ? "0 (final)" : l.backordered}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
