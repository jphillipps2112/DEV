import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listWorkCenters } from "@/server/services/work-centers";
import { getLetterhead } from "@/server/services/company";
import { Barcode } from "@/components/barcode";
import { barcodeText } from "@/lib/barcodes";
import { PrintButton } from "../../print-button";

export const metadata = { title: "Work center barcodes — print" };

// Posted on the shop floor: operators scan a work center for unplanned work (step 0).
export default async function WorkCenterBarcodesPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>Only Admin and Office users can print this list.</p>;
  const [centers, letterhead] = await Promise.all([listWorkCenters(auth), getLetterhead(auth)]);
  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      <header className="border-b-2 border-slate-800 pb-3">
        <p className="text-sm text-slate-600">{letterhead.name}</p>
        <h1 className="text-3xl font-bold">Work centers</h1>
        <p className="text-slate-600">Scan a work center when logging unplanned work (step 0).</p>
      </header>
      {centers.length === 0 ? (
        <p>No work centers yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {centers.map((w) => (
            <div key={w.id} className="break-inside-avoid rounded border border-slate-400 p-3" data-testid="wc-barcode">
              <p className="text-lg font-semibold">{w.name}</p>
              {w.description && <p className="text-xs text-slate-600">{w.description}</p>}
              <Barcode text={barcodeText.workCenter(w.code)} height={12} className="mt-2" label={`work center ${w.name}`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
