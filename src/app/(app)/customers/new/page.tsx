import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { NoAccess, PageHeader } from "@/components/ui";
import { CustomerForm } from "../customer-form";
import { createCustomerAction } from "../actions";

export const metadata = { title: "New customer — WorkingMan ERP" };

export default async function NewCustomerPage({ searchParams }: { searchParams: Promise<{ then?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { then } = await searchParams;
  const next = then === "quote" || then === "job" || then === "so" ? then : undefined;
  const what = next === "so" ? "sales order" : next;
  return (
    <div className="space-y-5">
      <PageHeader title="New customer" />
      {next && <p className="text-slate-600">After saving you’ll go straight back to the new {what}.</p>}
      <CustomerForm
        action={createCustomerAction.bind(null, next)}
        submitLabel={next ? `Create customer and start ${what}` : "Create customer"}
      />
    </div>
  );
}
