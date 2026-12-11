import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewQuoteForm } from "./new-quote-form";

export const metadata = { title: "New quote — WorkingMan ERP" };

export default async function NewQuotePage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer } = await searchParams;
  const customers = await listCustomers(auth);
  return (
    <div className="max-w-md space-y-5">
      <PageHeader title="New quote" />
      {customers.length === 0 ? (
        <p className="text-slate-600">
          <Link href="/customers/new?then=quote" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Add a customer first.</Link>
        </p>
      ) : (
        <NewQuoteForm key={customer ?? ""} customers={customers.map((c) => ({ value: c.id, label: c.name }))} defaultCustomer={customer} />
      )}
    </div>
  );
}
