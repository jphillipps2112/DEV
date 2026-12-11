import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { jobNumberLabel } from "@/server/services/jobs";
import { listShipments, shipmentNumberLabel } from "@/server/services/shipping";
import { ButtonLink, PageHeader } from "@/components/ui";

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
        <DataTable
          id="shipments"
          columns={[
            { key: "shipment", label: "Shipment" },
            { key: "date", label: "Ship date", kind: "date" },
            { key: "customer", label: "Customer" },
            { key: "jobs", label: "Jobs" },
            { key: "pieces", label: "Pieces", kind: "number", total: true },
            { key: "carrier", label: "Carrier / tracking" },
            { key: "status", label: "Status" },
          ]}
          rows={rows.map((s) => ({
            id: s.id,
            testId: "shipment-row",
            values: {
              shipment: shipmentNumberLabel(s.number),
              date: s.shipDate.toISOString().slice(0, 10),
              customer: s.customer.name,
              jobs: s.jobs.map((n) => jobNumberLabel(n)).join(", "),
              pieces: s.pieces,
              carrier: [s.carrier, s.trackingNumber].filter(Boolean).join(" · ") || null,
              status: s.status === "VOIDED" ? "Void" : "Shipped",
            },
            cells: {
              shipment: (
                <>
                  <Link href={`/shipments/${s.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{shipmentNumberLabel(s.number)}</Link>
                  {s.status === "VOIDED" && <span className="ml-2 rounded bg-slate-300 px-2 py-0.5 text-xs text-slate-700">Void</span>}
                </>
              ),
            },
          }))}
        />
      )}
    </div>
  );
}
