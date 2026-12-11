import Link from "next/link";
import { imagesFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listSuppliers } from "@/server/services/suppliers";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { Badge, ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Suppliers — WorkingMan ERP" };

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ q?: string; archived?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", archived } = await searchParams;
  const suppliers = await listSuppliers(auth, { search: q, includeArchived: archived === "1" });
  const pictures = await imagesFor(auth, "SUPPLIER", suppliers.map((s) => s.id));
  return (
    <div className="space-y-5">
      <PageHeader title="Suppliers" actions={<ButtonLink href="/suppliers/new">New supplier</ButtonLink>} />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="Search by name" aria-label="Search suppliers" className="w-64 rounded-md border border-slate-300 bg-white px-3 py-2" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived === "1"} /> Show archived
        </label>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">Search</button>
      </form>
      {suppliers.length === 0 ? (
        <p className="text-slate-600">{q ? "No suppliers match that search." : "No suppliers yet. Add the companies you buy from."}</p>
      ) : (
        <DataTable
          id="suppliers"
          columns={[
            { key: "pic", label: "", plain: true, className: "w-12" },
            { key: "name", label: "Name" },
            { key: "contact", label: "Contact" },
            { key: "phone", label: "Phone" },
            { key: "terms", label: "Terms" },
            { key: "state", label: "Status" },
          ]}
          rows={suppliers.map((s) => ({
            id: s.id,
            testId: "supplier-row",
            values: { pic: null, name: s.name, contact: s.contacts[0]?.name ?? s.contactName ?? null, phone: s.phone ?? null, terms: PAYMENT_TERMS_LABELS[s.paymentTerms], state: s.active ? "Active" : "Archived" },
            cells: {
              pic: pictures.get(s.id) ? <RecordPicture image={pictures.get(s.id)!} alt={`${s.name} logo`} size="xs" /> : null,
              name: (
                <>
                  <Link href={`/suppliers/${s.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{s.name}</Link>
                  {!s.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                </>
              ),
            },
          }))}
        />
      )}
    </div>
  );
}
