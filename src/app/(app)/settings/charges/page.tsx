import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listMiscCharges } from "@/server/services/misc-charges";
import { NoAccess, PageHeader } from "@/components/ui";
import { AddMiscChargeForm, MiscChargeRow } from "./charge-forms";

export const metadata = { title: "Miscellaneous charges — WorkingMan ERP" };

export default async function MiscChargesPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const charges = await listMiscCharges(auth, { includeInactive: true });
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Miscellaneous charges" />
      <p className="text-slate-600">
        Flat charges you add to quote and sales order lines, such as one-time tooling or a handling fee. Each is charged
        once per line, whatever the quantity, and prints on the quote and the order acknowledgment. The usual amount fills
        in when you pick one; you can change it on each line.
      </p>
      {charges.length === 0 ? (
        <p className="text-slate-600">No charges yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <tbody>{charges.map((c) => <MiscChargeRow key={c.id} {...c} canEdit={isAdmin} />)}</tbody>
          </table>
        </div>
      )}
      {isAdmin && <AddMiscChargeForm />}
    </div>
  );
}
