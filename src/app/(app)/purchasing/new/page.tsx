import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listSuppliers } from "@/server/services/suppliers";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewPoForm } from "../po-forms";

export const metadata = { title: "New purchase order — WorkingMan ERP" };

export default async function NewPoPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { supplier } = await searchParams;
  const suppliers = await listSuppliers(auth);
  return (
    <div className="max-w-md space-y-5">
      <PageHeader title="New purchase order" />
      {suppliers.length === 0 ? (
        <p><Link href="/suppliers/new?then=po" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Add a supplier first.</Link></p>
      ) : (
        <NewPoForm key={supplier ?? ""} suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))} defaultSupplier={supplier} />
      )}
    </div>
  );
}
