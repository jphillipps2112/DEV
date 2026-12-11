import { requireAuth } from "@/server/auth/current";
import { getPart, partLabel } from "@/server/services/parts";
import { getPartStock } from "@/server/services/inventory";
import { UserFacingError } from "@/server/services/errors";
import { ForbiddenError } from "@/server/auth/permissions";
import { Barcode } from "@/components/barcode";
import { barcodeText } from "@/lib/barcodes";
import { PrintButton } from "../../../print-button";

export const metadata = { title: "Part tags — print" };

const fmt = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });

/**
 * Part tags: one for the part itself (shelf or bin label), then one per lot in stock with the lot/heat
 * number and bin, so the shop floor can scan part + lot + bin when issuing to a job. No prices.
 * `?lot=<id>` prints just that lot's tag.
 */
export default async function PartTagsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ lot?: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  const { lot } = await searchParams;
  let part, stock;
  try {
    [part, stock] = await Promise.all([getPart(auth, id), getPartStock(auth, id)]);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return <p>Part not found.</p>;
    throw e;
  }
  const partCode = barcodeText.part(part.partNumber, part.revision);
  const lots = lot ? stock.lots.filter((l) => l.id === lot) : stock.lots;
  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      <div className="grid grid-cols-2 gap-4">
        {!lot && (
          <div className="break-inside-avoid rounded-lg border-2 border-slate-700 p-4" data-testid="part-tag">
            <p className="text-xl font-bold">{partLabel(part)}</p>
            <p>{part.description}</p>
            <Barcode text={partCode} height={12} className="mt-2" label={`part ${partLabel(part)}`} />
            <p className="mt-1 text-xs text-slate-600">Stock unit: {stock.unit}</p>
          </div>
        )}
        {lots.map((l) => (
          <div key={l.id} className="break-inside-avoid space-y-2 rounded-lg border-2 border-slate-700 p-4" data-testid="lot-tag">
            <div>
              <p className="text-xl font-bold">{partLabel(part)}</p>
              <p>{part.description}</p>
            </div>
            <Barcode text={partCode} height={9} label={`part ${partLabel(part)}`} />
            <div className="space-y-3">
              <div>
                <p className="text-xs font-semibold">Lot / heat</p>
                {l.lotNumber ? <Barcode text={barcodeText.lot(l.lotNumber)} height={9} /> : <p>—</p>}
              </div>
              <div>
                <p className="text-xs font-semibold">Bin</p>
                {l.location ? <Barcode text={barcodeText.bin(l.location)} height={9} /> : <p>—</p>}
              </div>
            </div>
            <p className="text-xs">
              Received {fmt(l.receivedAt)} · {l.quantityReceived} {stock.unit} received, {l.quantityRemaining} left
              {l.certNote ? ` · ${l.certNote}` : ""}
            </p>
          </div>
        ))}
      </div>
      {!lot && lots.length === 0 && <p className="text-slate-600">No stock on hand, so only the part tag is printed.</p>}
    </div>
  );
}
