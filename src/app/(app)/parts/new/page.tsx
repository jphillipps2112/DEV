import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { listProductClasses } from "@/server/services/product-classes";
import { NoAccess, PageHeader } from "@/components/ui";
import { PartForm } from "../part-form";
import { createPartAction } from "../actions";

export const metadata = { title: "New part — WorkingMan ERP" };

export default async function NewPartPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; type?: string; quote?: string; job?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer, type, quote, job } = await searchParams;
  const hidden: Record<string, string> = {};
  if (quote) hidden.quote = quote;
  if (job) hidden.job = job;
  const [customers, productClasses] = await Promise.all([listCustomers(auth), listProductClasses(auth)]);
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader title="New part" />
      <section className="rounded-lg border border-slate-200 bg-white p-5">
          <PartForm
            action={createPartAction}
            customers={customers.map((c) => ({ id: c.id, name: c.name }))}
            productClasses={productClasses}
            values={{ customerId: customer, type: type === "PURCHASED" ? "PURCHASED" : "MANUFACTURED" }}
            submitLabel="Create part"
            hidden={hidden}
          />
        </section>
    </div>
  );
}
