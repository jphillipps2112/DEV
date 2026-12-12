import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listStock, VALUATION_LABELS } from "@/server/services/inventory";
import { partLabel } from "@/server/services/parts";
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
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      {stock.rows.length === 0 ? (
        <p className="text-slate-600">
          {q || low ? "Nothing matches." : "No stock yet. Open a part and use “Receive stock”, or set a reorder point on it."}
        </p>
      ) : (
        <DataTable
          id="inventory"
          columns={[
            { key: "part", label: "Part" },
            { key: "description", label: "Description" },
            { key: "unit", label: "Unit" },
            { key: "onHand", label: "On hand", kind: "number" },
            { key: "reserved", label: "Reserved for jobs", kind: "number" },
            { key: "available", label: "Available", kind: "number" },
            { key: "reorder", label: "Reorder at", kind: "number" },
            { key: "flag", label: "Reorder?" },
            { key: "lots", label: "Lots", kind: "number" },
            ...(canManage ? [{ key: "value", label: "Value", kind: "money" as const, total: true }] : []),
          ]}
          rows={stock.rows.map((r) => ({
            id: r.id,
            testId: "stock-row",
            values: { part: partLabel(r), description: r.description, unit: r.unit, onHand: r.onHand, reserved: r.reserved, available: r.available, reorder: r.reorderPoint, flag: r.belowReorder ? "Reorder" : "OK", lots: r.lots, value: r.value },
            cells: {
              part: canManage ? <Link href={`/parts/${r.id}`} className={link}>{partLabel(r)}</Link> : partLabel(r),
              onHand: <>{r.onHand} {r.unit}</>,
              reorder: r.reorderPoint ? `${r.reorderPoint} ${r.unit}` : "—",
              flag: r.belowReorder ? <Badge tone="amber">Reorder</Badge> : "",
            },
          }))}
        />
      )}
    </div>
  );
}
