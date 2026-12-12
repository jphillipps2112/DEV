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
import { ContactsGrid } from "./contacts";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { LocationsGrid } from "./locations";
import { addressSummary } from "@/server/services/customer-locations";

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
  const { contacts, locations, createdAt, updatedAt, active, companyId, ...values } = customer;
  const locationOptions = locations.map((l) => ({ value: l.id, label: [l.name, addressSummary(l)].filter(Boolean).join(" — ") }));
  const contactCount = (locId: string) => contacts.filter((c) => c.locationId === locId).length;
  void createdAt; void updatedAt; void active; void companyId;

  return (
    <div className="space-y-6">
      <Link href="/customers" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Customers</Link>
      <RecordHeaderCard>
        <PageHeader
          title={customer.name}
          picture={<RecordPicture image={picture} alt={`${customer.name} logo`} placeholder="No logo" edit={canEditImage(auth, "CUSTOMER") ? { kind: "customers", recordId: id, path: `/customers/${id}` } : undefined} />}
          actions={
            <div className="flex items-center gap-2">
              {customer.active && (
                <Link href={`/quotes/new?customer=${id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
                  New quote
                </Link>
              )}
              {customer.active && (
                <Link href={`/sales-orders/new?customer=${id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
                  New sales order
                </Link>
              )}
              {customer.active && (
                <Link href={`/jobs/new?customer=${id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
                  New job
                </Link>
              )}
              <form action={setCustomerActiveAction.bind(null, id, !customer.active)}>
                {!customer.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
                <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
                  {customer.active ? "Archive" : "Restore"}
                </button>
              </form>
            </div>
          }
        />
        <CustomerForm
          action={updateCustomerAction.bind(null, id)}
          values={values}
          submitLabel="Save changes"
          showShipping={false}
        />
      </RecordHeaderCard>
      <RecordSection title="Locations">
        <LocationsGrid customerId={id} locations={locations.map((l) => ({ ...l, contacts: contactCount(l.id) }))} />
      </RecordSection>
      <RecordSection title="Contacts">
        <ContactsGrid customerId={id} contacts={contacts} locations={locationOptions} />
      </RecordSection>
      <RecordSection
        title="Parts"
        tools={
          <Link href={`/parts/new?customer=${id}`} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
            Add part
          </Link>
        }
      >
        {parts.length === 0 ? <p className="text-sm text-slate-600">No parts yet.</p> : <PartsTable parts={parts} pictures={Object.fromEntries(await imagesFor(auth, "PART", parts.map((p) => p.id)))} />}
      </RecordSection>
    </div>
  );
}
