import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listSuppliers } from "@/server/services/suppliers";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewRfqForm } from "./new-rfq-form";

export const metadata = { title: "New RFQ — WorkingMan ERP" };

export default async function NewRfqPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { supplier } = await searchParams;
  const suppliers = (await listSuppliers(auth)).filter((s) => s.active);
  return (
    <div className="max-w-xl space-y-5">
      <Link href="/rfqs" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2">← RFQs</Link>
      <PageHeader title="New request for quote" />
      <p className="text-sm text-steel">An RFQ goes to one supplier. Add what you want prices for; then “Ask another supplier” on the RFQ makes a linked RFQ with the same lines for each other supplier, so their prices can be compared side by side.</p>
      <NewRfqForm suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))} defaultSupplier={supplier} />
    </div>
  );
}
