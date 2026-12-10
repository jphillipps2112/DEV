import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { NoAccess, PageHeader } from "@/components/ui";
import { CustomerForm } from "../customer-form";
import { createCustomerAction } from "../actions";

export const metadata = { title: "New customer — WorkingMan ERP" };

export default async function NewCustomerPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  return (
    <div className="space-y-5">
      <PageHeader title="New customer" />
      <CustomerForm action={createCustomerAction} submitLabel="Create customer" />
    </div>
  );
}
