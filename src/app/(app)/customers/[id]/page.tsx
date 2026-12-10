import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getCustomer } from "@/server/services/customers";
import { UserFacingError } from "@/server/services/errors";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { CustomerForm } from "../customer-form";
import { setCustomerActiveAction, updateCustomerAction } from "../actions";
import { AddContactForm, ContactRow } from "./contacts";

export const metadata = { title: "Customer — Job Shop ERP" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let customer;
  try {
    customer = await getCustomer(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) {
      return (
        <p>
          Customer not found. <Link href="/customers" className="text-blue-700 hover:underline">Back to customers</Link>
        </p>
      );
    }
    throw e;
  }
  const { contacts, createdAt, updatedAt, active, companyId, ...values } = customer;
  void createdAt; void active; void companyId;

  return (
    <div className="space-y-8">
      <Link href="/customers" className="text-sm text-blue-700 hover:underline">← Customers</Link>
      <PageHeader
        title={customer.name}
        actions={
          <form action={setCustomerActiveAction.bind(null, id, !customer.active)}>
            {!customer.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
            <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
              {customer.active ? "Archive" : "Restore"}
            </button>
          </form>
        }
      />
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <CustomerForm
          key={updatedAt.toISOString()}
          action={updateCustomerAction.bind(null, id)}
          values={values}
          submitLabel="Save changes"
        />
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Contacts</h2>
        {contacts.length === 0 && <p className="text-sm text-slate-600">No contacts yet.</p>}
        <ul className="space-y-2">
          {contacts.map((c) => (
            <ContactRow key={`${c.id}-${c.updatedAt.toISOString()}`} customerId={id} contact={c} />
          ))}
        </ul>
        <AddContactForm customerId={id} />
      </section>
    </div>
  );
}
