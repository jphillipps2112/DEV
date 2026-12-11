import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { NoAccess, PageHeader } from "@/components/ui";
import { SupplierForm } from "../supplier-form";
import { createSupplierAction } from "../actions";

export const metadata = { title: "New supplier — WorkingMan ERP" };

export default async function NewSupplierPage({ searchParams }: { searchParams: Promise<{ then?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { then } = await searchParams;
  const toPo = then === "po";
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="New supplier" />
      {toPo && <p className="text-slate-600">After saving you’ll go straight back to the new purchase order.</p>}
      <SupplierForm
        adding
        action={createSupplierAction.bind(null, toPo ? "po" : undefined)}
        submitLabel={toPo ? "Create supplier and start PO" : "Create supplier"}
      />
    </div>
  );
}
