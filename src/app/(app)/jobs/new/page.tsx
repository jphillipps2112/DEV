import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listParts, partLabel } from "@/server/services/parts";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewJobForm } from "./new-job-form";

export const metadata = { title: "New job — WorkingMan ERP" };

export default async function NewJobPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const parts = await listParts(auth);
  return (
    <div className="max-w-xl space-y-5">
      <PageHeader title="New job" />
      <p className="text-slate-600">
        For a repeat order or work without a quote. To make a job from a quote, open the won quote and use “Create jobs”.
      </p>
      {parts.length === 0 ? (
        <p><Link href="/parts/new" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Add a part first.</Link></p>
      ) : (
        <NewJobForm
          parts={parts
            .slice()
            .sort((a, b) => a.customer.name.localeCompare(b.customer.name) || a.partNumber.localeCompare(b.partNumber))
            .map((p) => ({ value: `${p.customer.id}|${p.id}`, label: `${p.customer.name} — ${partLabel(p)} — ${p.description}` }))}
        />
      )}
    </div>
  );
}
