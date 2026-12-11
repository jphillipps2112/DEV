import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewSalesOrderForm } from "../so-forms";

export const metadata = { title: "New sales order — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function NewSalesOrderPage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer } = await searchParams;
  const customers = await listCustomers(auth);
  return (
    <div className="max-w-xl space-y-5">
      <Link href="/sales-orders" className={`text-sm ${link}`}>← Sales orders</Link>
      <PageHeader title="New sales order" />
      <p className="text-slate-600">
        Enter the customer&apos;s PO and dates, then add the lines on the next page. For a won quote, open the quote and
        use “Create sales order” instead, so its prices and steps come along.
      </p>
      {customers.length === 0 ? (
        <p><Link href="/customers/new?then=so" className={link}>Add a customer first.</Link></p>
      ) : (
        <NewSalesOrderForm key={customer ?? ""} customers={customers.map((c) => ({ value: c.id, label: c.name }))} customerId={customer} />
      )}
    </div>
  );
}
