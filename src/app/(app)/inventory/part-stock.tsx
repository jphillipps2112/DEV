import { hasRole } from "@/server/auth/permissions";
import type { requireAuth } from "@/server/auth/current";
import { getPartStock } from "@/server/services/inventory";
import { formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/quantity";
import { Badge } from "@/components/ui";
import { AdjustStockForm, ReceiveStockForm, StandardCostForm } from "./stock-forms";

const th = "px-4 py-2 font-medium";
const td = "px-4 py-2";
const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const MOVE_LABELS = { RECEIPT: "Received", ISSUE: "Issued", RETURN: "Returned", ADJUST: "Adjusted", PRODUCED: "Made on a job" } as const;

/** Stock section of the part page: on hand, lots with heat numbers, receive/adjust, history. */
export async function PartStock({
  auth, part,
}: {
  auth: Awaited<ReturnType<typeof requireAuth>>;
  part: { id: string; stockUnit: string; buyUnit: string | null; buyToStockFactor: { toString(): string }; active: boolean };
}) {
  const s = await getPartStock(auth, part.id);
  const canManage = hasRole(auth, "ADMIN", "OFFICE");
  return (
    <section className="scroll-mt-14 space-y-4" data-testid="part-stock" id="sec-stock" data-jump="Stock">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Stock</h2>
        {canManage && (
          <a href={`/parts/${part.id}/tags`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100" data-testid="print-part-tags">
            Print part tags
          </a>
        )}
      </div>
      <dl className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-4">
        <div>
          <dt className="text-sm text-slate-500">On hand</dt>
          <dd className="text-lg font-semibold" data-testid="on-hand">
            {s.onHand} {s.unit} {s.belowReorder && <Badge tone="amber">Reorder</Badge>}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">Reserved for jobs</dt>
          <dd className="text-lg tabular-nums" data-testid="reserved">{s.reserved} {s.unit}</dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">Available</dt>
          <dd className="text-lg tabular-nums" data-testid="available">{s.available} {s.unit}</dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">Reorder point</dt>
          <dd className="text-lg">{s.reorderPoint ? `${s.reorderPoint} ${s.unit}` : "—"}</dd>
        </div>
        {canManage && (
          <>
            <div>
              <dt className="text-sm text-slate-500">Value</dt>
              <dd className="text-lg font-semibold" data-testid="stock-value">{formatMoney(s.value!)}</dd>
            </div>
            <div>
              <dt className="text-sm text-slate-500">Cost per {s.unit}</dt>
              <dd className="text-lg">{s.unitCost ? `$${s.unitCost}` : "—"}</dd>
            </div>
          </>
        )}
      </dl>
      {canManage && s.method === "STANDARD" && <StandardCostForm partId={part.id} stockUnit={s.unit} value={s.standardCost} />}
      {s.lots.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className={th}>Lot / heat</th>
                <th className={th}>Cert</th>
                <th className={th}>Location</th>
                <th className={th}>Received</th>
                <th className={`${th} text-right`}>Left</th>
                {canManage && <th className={`${th} text-right`}>Paid per {s.unit}</th>}
              </tr>
            </thead>
            <tbody>
              {s.lots.map((l) => (
                <tr key={l.id} className="border-t border-slate-100" data-testid="lot-row">
                  <td className={td}>
                    {l.lotNumber ?? "—"}
                    {canManage && <a href={`/parts/${part.id}/tags?lot=${l.id}`} target="_blank" className="ml-2 text-xs underline decoration-steel/50">Tag</a>}
                  </td>
                  <td className={td}>{l.certNote ?? "—"}</td>
                  <td className={td}>{l.location ?? "—"}</td>
                  <td className={td}>{fmtDate(l.receivedAt)}</td>
                  <td className={`${td} text-right tabular-nums`}>{l.quantityRemaining} of {l.quantityReceived}</td>
                  {canManage && <td className={`${td} text-right tabular-nums`}>${l.unitCost}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canManage && part.active && (
        <div className="grid gap-4 lg:grid-cols-2">
          <ReceiveStockForm partId={part.id} stockUnit={part.stockUnit} buyUnit={part.buyUnit} factor={formatQty(part.buyToStockFactor)} />
          <AdjustStockForm
            partId={part.id}
            stockUnit={part.stockUnit}
            lots={s.lots.map((l) => ({ value: l.id, label: `${l.lotNumber ?? "No lot no."} · ${l.quantityRemaining} left` }))}
          />
        </div>
      )}
      {s.moves.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-medium">History (latest {s.moves.length})</summary>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-slate-600">
              <tr>
                <th className={th}>Date</th>
                <th className={th}>What</th>
                <th className={`${th} text-right`}>Qty</th>
                <th className={th}>Lot</th>
                {canManage && <th className={`${th} text-right`}>Value</th>}
                <th className={th}>Note</th>
              </tr>
            </thead>
            <tbody>
              {s.moves.map((m) => (
                <tr key={m.id} className="border-t border-slate-100" data-testid="move-row">
                  <td className={td}>{fmtDate(m.createdAt)}</td>
                  <td className={td}>{MOVE_LABELS[m.kind]}</td>
                  <td className={`${td} text-right tabular-nums`}>{m.quantity}</td>
                  <td className={td}>{m.lotNumber ?? ""}</td>
                  {canManage && (
                    <td className={`${td} text-right tabular-nums`}>
                      {m.value}
                      {m.variance && <span className="block text-xs text-steel">variance {m.variance}</span>}
                    </td>
                  )}
                  <td className={td}>{[m.note, m.byName].filter(Boolean).join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
