import Link from "next/link";
import { imagesFor } from "@/server/services/images";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getCustomer } from "@/server/services/customers";
import { listParts } from "@/server/services/parts";
import { PartsTable } from "../../parts/parts-table";
import { UserFacingError } from "@/server/services/errors";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { CustomerForm } from "../customer-form";
import { setCustomerActiveAction, updateCustomerAction } from "../actions";
import { AddContactForm, ContactRow } from "./contacts";

export const metadata = { title: "Customer — WorkingMan ERP" };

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
          Customer not found. <Link href="/customers" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Back to customers</Link>
        </p>
      );
    }
    throw e;
  }
  const parts = await listParts(auth, { customerId: id, includeArchived: true });
  const picture = await imageFor(auth, "CUSTOMER", id);
  const { contacts, createdAt, updatedAt, active, companyId, ...values } = customer;
  void createdAt; void updatedAt; void active; void companyId;

  return (
    <div className="space-y-8">
      <Link href="/customers" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Customers</Link>
      <PageHeader
        title={customer.name}
        picture={<RecordPicture image={picture} alt={`${customer.name} logo`} placeholder="No logo" edit={canEditImage(auth, "CUSTOMER") ? { kind: "customers", recordId: id, path: `/customers/${id}` } : undefined} />}
        actions={
          <div className="flex items-center gap-2">
          {customer.active && (
            <Link href={`/quotes/new?customer=${id}`} className="rounded-md bg-safety px-3 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark">
              New quote
            </Link>
          )}
          {customer.active && (
            <Link href={`/sales-orders/new?customer=${id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
              New sales order
            </Link>
          )}
          {customer.active && (
            <Link href={`/jobs/new?customer=${id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
              New job
            </Link>
          )}
          <form action={setCustomerActiveAction.bind(null, id, !customer.active)}>
            {!customer.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
            <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
              {customer.active ? "Archive" : "Restore"}
            </button>
          </form>
          </div>
        }
      />
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <CustomerForm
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
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Parts</h2>
          <Link href={`/parts/new?customer=${id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
            Add part
          </Link>
        </div>
        {parts.length === 0 ? <p className="text-sm text-slate-600">No parts yet.</p> : <PartsTable parts={parts} pictures={Object.fromEntries(await imagesFor(auth, "PART", parts.map((p) => p.id)))} />}
      </section>
    </div>
  );
}
