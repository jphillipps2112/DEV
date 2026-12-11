import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listPurchaseOrders, poNumberLabel, PO_STATUS_LABELS } from "@/server/services/purchasing";
import type { PurchaseOrderStatus } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/money";
import { ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Purchasing — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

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
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">Search</button>
      </form>
      {orders.length === 0 ? (
        <p className="text-slate-600">No purchase orders here.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">PO</th>
                <th className="px-4 py-2 font-medium">Supplier</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Ordered</th>
                <th className="px-4 py-2 font-medium">Due</th>
                <th className="px-4 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="border-t border-slate-100" data-testid="po-row">
                  <td className="px-4 py-2"><Link href={`/purchasing/${o.id}`} className={`font-medium ${link}`}>{poNumberLabel(o.number)}</Link></td>
                  <td className="px-4 py-2">{o.supplier.name}</td>
                  <td className="px-4 py-2">{PO_STATUS_LABELS[o.status]}</td>
                  <td className="px-4 py-2">{fmt(o.orderedAt)}</td>
                  <td className="px-4 py-2">{fmt(o.dueDate)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
