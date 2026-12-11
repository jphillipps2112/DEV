import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listSuppliers } from "@/server/services/suppliers";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewPoForm } from "../po-forms";
import { startingPart, StartingPartNote } from "../../parts/starting-part";

export const metadata = { title: "New purchase order — WorkingMan ERP" };

export default async function NewPoPage({ searchParams }: { searchParams: Promise<{ supplier?: string; part?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { supplier, part: partId } = await searchParams;
  const part = await startingPart(auth, partId);
  const suppliers = await listSuppliers(auth);
  return (
    <div className="max-w-md space-y-5">
      <PageHeader title="New purchase order" />
      {part && <StartingPartNote part={part} what="will be ready to add on the next page: choose the supplier here, then type the quantity." />}
      {suppliers.length === 0 ? (
        <p><Link href="/suppliers/new?then=po" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Add a supplier first.</Link></p>
      ) : (
        <NewPoForm key={supplier ?? ""} suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))} defaultSupplier={supplier} partId={part?.id} />
      )}
    </div>
  );
}
