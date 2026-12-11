import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listSalesOrders } from "@/server/services/sales-orders";
import { formatMoney } from "@/lib/money";
import { ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Sales orders — WorkingMan ERP" };

const FILTERS = [
  ["OPEN", "Open"],
  ["LATE", "Late"],
  ["ALL", "All"],
  ["CANCELLED", "Cancelled"],
] as const;
type Filter = (typeof FILTERS)[number][0];

const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { timeZone: "UTC" }) : "—");

export default async function SalesOrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const sp = await searchParams;
  const status: Filter = FILTERS.some(([v]) => v === sp.status) ? (sp.status as Filter) : "OPEN";
  const orders = await listSalesOrders(auth, { status, search: sp.q });
  return (
    <div className="space-y-6">
      <PageHeader title="Sales orders" actions={<ButtonLink href="/sales-orders/new">New sales order</ButtonLink>} />
      <p className="max-w-3xl text-slate-600">
        Customer orders: their PO, when they need it, what you promised, and the lines that become jobs. Create one
        from a won quote, or enter it here for repeat orders.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <nav className="flex gap-2 text-sm">
          {FILTERS.map(([v, label]) => (
            <Link
              key={v}
              href={`/sales-orders?status=${v}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}`}
              className={`rounded-full px-3 py-1 ${status === v ? "bg-charcoal text-offwhite" : "bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <form className="flex gap-2">
          <input type="hidden" name="status" value={status} />
          <input name="q" defaultValue={sp.q ?? ""} placeholder="SO number, customer, PO, part" aria-label="Search sales orders"
            className="w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm" />
          <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
        </form>
      </div>
      {orders.length === 0 ? (
        <p className="text-slate-600">No sales orders here.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Order</th>
                <th className="px-4 py-2 font-medium">Entered</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Customer PO</th>
                <th className="px-4 py-2 font-medium">Need by</th>
                <th className="px-4 py-2 font-medium">Promised</th>
                <th className="px-4 py-2 text-right font-medium">Lines</th>
                <th className="px-4 py-2 text-right font-medium">Total</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const promised = o.lines.map((l) => l.promiseDate).filter((d): d is Date => d !== null).sort((a, b) => +a - +b)[0] ?? o.promiseDate;
                return (
                  <tr key={o.id} className="border-t border-slate-100" data-testid="so-row">
                    <td className="px-4 py-2 font-medium">
                      <Link href={`/sales-orders/${o.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{o.label}</Link>
                    </td>
                    <td className="px-4 py-2">{fmt(o.enteredAt)}</td>
                    <td className="px-4 py-2">{o.customer.name}</td>
                    <td className="px-4 py-2">{o.customerPo ?? "—"}</td>
                    <td className="px-4 py-2">{fmt(o.needBy)}</td>
                    <td className="px-4 py-2">{fmt(promised)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{o.lines.length}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(o.total)}</td>
                    <td className="px-4 py-2">
                      {o.statusLabel}
                      {o.late && <span className="ml-2 rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Late</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
