import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { listParts, partLabel } from "@/server/services/parts";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewJobForm } from "./new-job-form";

export const metadata = { title: "New job — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function NewJobPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const [customers, parts] = await Promise.all([listCustomers(auth), listParts(auth, { type: "MANUFACTURED" })]);
  return (
    <div className="max-w-xl space-y-5">
      <PageHeader title="New job" />
      <p className="text-slate-600">
        For a repeat order or work without a quote. To make a job from a quote, open the won quote and use “Create jobs”.
      </p>
      {customers.length === 0 ? (
        <p><Link href="/customers/new" className={link}>Add a customer first.</Link></p>
      ) : parts.length === 0 ? (
        <p><Link href="/parts/new" className={link}>Add a manufactured part first.</Link></p>
      ) : (
        <NewJobForm
          customers={customers.map((c) => ({ id: c.id, name: c.name }))}
          parts={parts.map((p) => ({ id: p.id, customerId: p.customerId, label: `${partLabel(p)} — ${p.description}` }))}
        />
      )}
    </div>
  );
}
