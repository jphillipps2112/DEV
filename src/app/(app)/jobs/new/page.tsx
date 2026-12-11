import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { listParts, partLabel } from "@/server/services/parts";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewJobForm } from "./new-job-form";
import { assemblyPartIds } from "@/server/services/job-plan";

export const metadata = { title: "New job — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function NewJobPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; part?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer, part } = await searchParams;
  const [customers, parts] = await Promise.all([listCustomers(auth), listParts(auth, { type: "MANUFACTURED", usableOnly: true })]);
  const assemblies = await assemblyPartIds(auth, parts.map((p) => p.id));
  return (
    <div className="max-w-xl space-y-5">
      <PageHeader title="New job" />
      <p className="text-slate-600">
        A quick way to start a job for a repeat order: it also writes a one-line sales order for it. For an order with several lines, use a 
        <Link href="/sales-orders/new" className={link}>sales order</Link>; for a quote, open the won quote and use “Create sales order”.
      </p>
      {customers.length === 0 ? (
        <p><Link href="/customers/new?then=job" className={link}>Add a customer first.</Link></p>
      ) : (
        <NewJobForm
          key={`${customer ?? ""}|${part ?? ""}`}
          customers={customers.map((c) => ({ id: c.id, name: c.name }))}
          parts={parts.map((p) => ({
            id: p.id,
            customerId: p.customerId,
            label: `${partLabel(p)} — ${p.description}`,
            hasRouting: p._count.operations > 0,
            isAssembly: assemblies.has(p.id),
          }))}
          initial={{ customerId: customer, partId: part }}
        />
      )}
    </div>
  );
}
