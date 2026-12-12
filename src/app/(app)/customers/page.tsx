import Link from "next/link";
import { imagesFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers, PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { Badge, ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Customers — WorkingMan ERP" };

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; archived?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", archived } = await searchParams;
  const customers = await listCustomers(auth, { search: q, includeArchived: archived === "1" });
  const pictures = await imagesFor(auth, "CUSTOMER", customers.map((c) => c.id));

  return (
    <div className="space-y-5">
      <PageHeader title="Customers" actions={<ButtonLink href="/customers/new">New customer</ButtonLink>} />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="Search by name"
          aria-label="Search customers"
          className="w-64 rounded-md border border-slate-300 bg-white px-3 py-2"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived === "1"} /> Show archived
        </label>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      {customers.length === 0 ? (
        <p className="text-slate-600">
          {q ? "No customers match that search." : "No customers yet. Add your first one."}
        </p>
      ) : (
        <DataTable
          id="customers"
          columns={[
            { key: "pic", label: "", plain: true, className: "w-12" },
            { key: "name", label: "Name" },
            { key: "contact", label: "Primary contact" },
            { key: "phone", label: "Phone" },
            { key: "terms", label: "Terms" },
            { key: "state", label: "Status" },
          ]}
          rows={customers.map((c) => ({
            id: c.id,
            testId: "customer-row",
            values: { pic: null, name: c.name, contact: c.contacts[0]?.name ?? null, phone: c.phone ?? null, terms: PAYMENT_TERMS_LABELS[c.paymentTerms], state: c.active ? "Active" : "Archived" },
            cells: {
              pic: pictures.get(c.id) ? <RecordPicture image={pictures.get(c.id)!} alt={`${c.name} logo`} size="xs" /> : null,
              name: (
                <>
                  <Link href={`/customers/${c.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{c.name}</Link>
                  {!c.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                </>
              ),
            },
          }))}
        />
      )}
    </div>
  );
}
