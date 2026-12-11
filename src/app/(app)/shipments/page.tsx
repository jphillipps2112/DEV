import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { jobNumberLabel } from "@/server/services/jobs";
import { listShipments, shipmentNumberLabel } from "@/server/services/shipping";
import { ButtonLink, PageHeader } from "@/components/ui";
import { fmtDue } from "../jobs/job-badges";

export const metadata = { title: "Shipping — WorkingMan ERP" };

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const auth = await requireAuth();
  const canShip = hasRole(auth, "ADMIN", "OFFICE");
  const { q = "" } = await searchParams;
  const rows = await listShipments(auth, { search: q });
  return (
    <div className="space-y-5">
      <PageHeader title="Shipping" actions={canShip ? <ButtonLink href="/shipments/new">New shipment</ButtonLink> : undefined} />
      <form role="search" className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Shipment #, job #, customer, PO, part or tracking" aria-label="Search shipments" className="w-96 max-w-full rounded-md border border-slate-300 bg-white px-3 py-1.5" />
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      {rows.length === 0 ? (
        <p className="text-slate-600">No shipments{q ? " match that search" : " yet"}.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Shipment</th>
                <th className="px-4 py-2 font-medium">Ship date</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Jobs</th>
                <th className="px-4 py-2 text-right font-medium">Pieces</th>
                <th className="px-4 py-2 font-medium">Carrier / tracking</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="border-t border-slate-100" data-testid="shipment-row">
                  <td className="px-4 py-2">
                    <Link href={`/shipments/${s.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{shipmentNumberLabel(s.number)}</Link>
                    {s.status === "VOIDED" && <span className="ml-2 rounded bg-slate-300 px-2 py-0.5 text-xs text-slate-700">Void</span>}
                  </td>
                  <td className="px-4 py-2">{fmtDue(s.shipDate)}</td>
                  <td className="px-4 py-2">{s.customer.name}</td>
                  <td className="px-4 py-2">{s.jobs.map((n) => jobNumberLabel(n)).join(", ")}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{s.pieces.toLocaleString("en-US")}</td>
                  <td className="px-4 py-2">{[s.carrier, s.trackingNumber].filter(Boolean).join(" · ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
