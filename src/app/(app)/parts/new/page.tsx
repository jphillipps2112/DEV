import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { NoAccess, PageHeader } from "@/components/ui";
import { PartForm } from "../part-form";
import { createPartAction } from "../actions";

export const metadata = { title: "New part — WorkingMan ERP" };

export default async function NewPartPage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer } = await searchParams;
  const customers = await listCustomers(auth);
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader title="New part" />
      {customers.length === 0 ? (
        <p className="text-slate-600">
          Parts belong to a customer. <Link href="/customers/new" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Add a customer first.</Link>
        </p>
      ) : (
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <PartForm
            action={createPartAction}
            customers={customers.map((c) => ({ id: c.id, name: c.name }))}
            values={{ customerId: customer }}
            submitLabel="Create part"
          />
        </section>
      )}
    </div>
  );
}
