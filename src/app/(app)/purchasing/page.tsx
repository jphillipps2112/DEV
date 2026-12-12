import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listPurchaseOrders, poNumberLabel, PO_STATUS_LABELS } from "@/server/services/purchasing";
import type { PurchaseOrderStatus } from "@/generated/prisma/client";
import { ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Purchasing — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function PurchasingPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", status = "OPEN" } = await searchParams;
  const valid = status === "OPEN" || status in PO_STATUS_LABELS;
  const orders = await listPurchaseOrders(auth, { search: q, status: status === "ALL" || !valid ? undefined : (status as PurchaseOrderStatus | "OPEN") });
  return (
    <div className="space-y-5">
      <PageHeader title="Purchasing" actions={<ButtonLink href="/purchasing/new">New purchase order</ButtonLink>} />
      <p className="flex gap-4 text-sm"><Link href="/purchasing/requirements" className={link}>Job requirements to buy</Link><Link href="/suppliers" className={link}>Suppliers</Link></p>
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="PO number, supplier or item" aria-label="Search purchase orders" className="w-72 rounded-md border border-slate-300 bg-white px-3 py-2" />
        <select name="status" defaultValue={status} aria-label="Status" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="OPEN">Open (draft, ordered, partly received)</option>
          <option value="ALL">All</option>
          {Object.entries(PO_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      {orders.length === 0 ? (
        <p className="text-slate-600">No purchase orders here.</p>
      ) : (
        <DataTable
          id="purchase-orders"
          columns={[
            { key: "po", label: "PO" },
            { key: "supplier", label: "Supplier" },
            { key: "status", label: "Status" },
            { key: "ordered", label: "Ordered", kind: "date" },
            { key: "due", label: "Due", kind: "date" },
            { key: "total", label: "Total", kind: "money", total: true },
          ]}
          rows={orders.map((o) => ({
            id: o.id,
            testId: "po-row",
            values: {
              po: poNumberLabel(o.number),
              supplier: o.supplier.name,
              status: PO_STATUS_LABELS[o.status],
              ordered: o.orderedAt?.toISOString().slice(0, 10) ?? null,
              due: o.dueDate?.toISOString().slice(0, 10) ?? null,
              total: o.total,
            },
            cells: { po: <Link href={`/purchasing/${o.id}`} className={`font-medium ${link}`}>{poNumberLabel(o.number)}</Link> },
          }))}
        />
      )}
    </div>
  );
}
