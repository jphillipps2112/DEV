import Link from "next/link";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { LineGrid } from "@/components/line-grid";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getSupplier } from "@/server/services/suppliers";
import { listPurchaseOrders, poNumberLabel, PO_STATUS_LABELS } from "@/server/services/purchasing";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { SupplierForm } from "../supplier-form";
import { SupplierContactsGrid } from "./contacts";
import { setSupplierActiveAction, updateSupplierAction } from "../actions";

export const metadata = { title: "Supplier — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let s;
  try {
    s = await getSupplier(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Supplier not found. <Link href="/suppliers" className={link}>Back to suppliers</Link></p>;
    throw e;
  }
  const orders = await listPurchaseOrders(auth, { supplierId: id });
  const picture = await imageFor(auth, "SUPPLIER", id);
  const v = (x: string | null) => x ?? "";
  return (
    <div className="space-y-6">
      <Link href="/suppliers" className={`text-sm ${link}`}>← Suppliers</Link>
      <RecordHeaderCard>
      <PageHeader
        title={s.name}
        picture={<RecordPicture image={picture} alt={`${s.name} logo`} placeholder="No logo" edit={canEditImage(auth, "SUPPLIER") ? { kind: "suppliers", recordId: id, path: `/suppliers/${id}` } : undefined} />}
        actions={
          <div className="flex items-center gap-2">
            {s.active && (
              <Link href={`/purchasing/new?supplier=${id}`} className="rounded-md bg-safety px-3 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark">
                Create PO
              </Link>
            )}
            {s.active && (
              <Link href={`/rfqs/new?supplier=${id}`} className="rounded-md bg-safety px-3 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark">
                Create RFQ
              </Link>
            )}
            <Link href={`/suppliers/${id}/receive`} className="rounded-md bg-safety px-3 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark">
              Receive material
            </Link>
            <form action={setSupplierActiveAction.bind(null, id, !s.active)}>
              {!s.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
              <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">{s.active ? "Archive" : "Restore"}</button>
            </form>
          </div>
        }
      />
      <div>
        <SupplierForm
          action={updateSupplierAction.bind(null, id)}
          submitLabel="Save changes"
          values={{
            name: s.name, phone: v(s.phone), email: v(s.email), website: v(s.website),
            addressLine1: v(s.addressLine1), addressLine2: v(s.addressLine2), city: v(s.city), state: v(s.state),
            postalCode: v(s.postalCode), country: v(s.country), paymentTerms: s.paymentTerms, notes: v(s.notes),
          }}
        />
      </div>
      </RecordHeaderCard>
      <RecordSection title="Contacts">
        <SupplierContactsGrid
          supplierId={id}
          contacts={s.contacts.map((c) => ({ id: c.id, name: c.name, title: c.title, email: c.email, phone: c.phone, isPrimary: c.isPrimary }))}
        />
      </RecordSection>
      <RecordSection title="Purchase orders">
        <LineGrid columns={[{ label: "PO" }, { label: "Status" }, { label: "Due" }, { label: "Total", right: true }]} testId="supplier-pos">
          {orders.map((o) => (
            <tbody key={o.id} className="border-b border-slate-200 last:border-b-0" data-testid="supplier-po-row">
              <tr className="hover:bg-offwhite/60">
                <td className="px-2 py-1.5"><Link href={`/purchasing/${o.id}`} className={link}>{poNumberLabel(o.number)}</Link></td>
                <td className="px-2 py-1.5">{PO_STATUS_LABELS[o.status]}</td>
                <td className="px-2 py-1.5">{fmt(o.dueDate)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(o.total)}</td>
              </tr>
            </tbody>
          ))}
          {orders.length === 0 && (
            <tbody><tr><td colSpan={4} className="px-3 py-2 text-sm text-slate-600">None yet.</td></tr></tbody>
          )}
        </LineGrid>
      </RecordSection>
    </div>
  );
}
