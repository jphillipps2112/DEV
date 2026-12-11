import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listEmployees } from "@/server/services/employees";
import { getLetterhead } from "@/server/services/company";
import { Barcode } from "@/components/barcode";
import { barcodeText } from "@/lib/barcodes";
import { PrintButton } from "../../print-button";

export const metadata = { title: "Employee badges — print" };

// Badge cards: operators scan their badge at the shop floor station, then type their PIN. No pay.
export default async function BadgesPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>Only Admin and Office users can print badges.</p>;
  const { id } = await searchParams;
  const [all, letterhead] = await Promise.all([listEmployees(auth), getLetterhead(auth)]);
  const employees = id ? all.filter((e) => e.id === id) : all;
  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      {employees.length === 0 ? (
        <p>No active employees.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {employees.map((e) => (
            <div key={e.id} className="break-inside-avoid rounded-lg border-2 border-slate-700 p-4" data-testid="badge-card">
              <p className="text-xs text-slate-600">{letterhead.name}</p>
              <p className="text-xl font-bold">{e.name}</p>
              <Barcode text={barcodeText.badge(e.number)} height={12} className="mt-2" label={`badge ${e.number}`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
