import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listStock, VALUATION_LABELS } from "@/server/services/inventory";
import { partLabel } from "@/server/services/parts";
import { formatMoney } from "@/lib/money";
import { Badge, PageHeader } from "@/components/ui";

export const metadata = { title: "Inventory — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ q?: string; low?: string }> }) {
  const auth = await requireAuth();
  const { q = "", low } = await searchParams;
  const canManage = hasRole(auth, "ADMIN", "OFFICE");
  const stock = await listStock(auth, { search: q, low: low === "1" });
  return (
    <div className="space-y-5">
      <PageHeader title="Inventory" />
      <p className="text-slate-600">
        Parts with stock or a reorder point. Receive and adjust stock on each part’s page.
        {canManage && <> Valued at {VALUATION_LABELS[stock.method].toLowerCase()}.</>}
      </p>
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="Part number or description" aria-label="Search inventory" className="w-80 rounded-md border border-slate-300 bg-white px-3 py-2" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="low" value="1" defaultChecked={low === "1"} /> At or below reorder point only
        </label>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">Search</button>
      </form>
      {stock.rows.length === 0 ? (
        <p className="text-slate-600">
          {q || low ? "Nothing matches." : "No stock yet. Open a part and use “Receive stock”, or set a reorder point on it."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Part</th>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 text-right font-medium">On hand</th>
                <th className="px-4 py-2 text-right font-medium">Reorder at</th>
                <th className="px-4 py-2 text-right font-medium">Lots</th>
                {canManage && <th className="px-4 py-2 text-right font-medium">Value</th>}
              </tr>
            </thead>
            <tbody>
              {stock.rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100" data-testid="stock-row">
                  <td className="px-4 py-2">
                    {canManage ? <Link href={`/parts/${r.id}`} className={link}>{partLabel(r)}</Link> : partLabel(r)}
                  </td>
                  <td className="px-4 py-2">{r.description}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {r.belowReorder && <span className="mr-2"><Badge tone="amber">Reorder</Badge></span>}
                    {r.onHand} {r.unit}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{r.reorderPoint ? `${r.reorderPoint} ${r.unit}` : "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{r.lots}</td>
                  {canManage && <td className="px-4 py-2 text-right tabular-nums">{formatMoney(r.value!)}</td>}
                </tr>
              ))}
            </tbody>
            {canManage && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-semibold">
                  <td className="px-4 py-2" colSpan={5}>Total</td>
                  <td className="px-4 py-2 text-right tabular-nums" data-testid="stock-total">{formatMoney(stock.total!)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
