import Link from "next/link";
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
    <div className="space-y-8">
      <Link href="/suppliers" className={`text-sm ${link}`}>← Suppliers</Link>
      <PageHeader
        title={s.name}
        picture={<RecordPicture image={picture} alt={`${s.name} logo`} placeholder="No logo" edit={canEditImage(auth, "SUPPLIER") ? { kind: "suppliers", recordId: id, path: `/suppliers/${id}` } : undefined} />}
        actions={
          <div className="flex items-center gap-2">
            {s.active && (
              <Link href={`/purchasing/new?supplier=${id}`} className="rounded-md bg-safety px-3 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark">
                New purchase order
              </Link>
            )}
            <form action={setSupplierActiveAction.bind(null, id, !s.active)}>
              {!s.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
              <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">{s.active ? "Archive" : "Restore"}</button>
            </form>
          </div>
        }
      />
      <section className="max-w-3xl rounded-lg border border-slate-200 bg-white p-5">
        <SupplierForm
          action={updateSupplierAction.bind(null, id)}
          submitLabel="Save changes"
          values={{
            name: s.name, contactName: v(s.contactName), phone: v(s.phone), email: v(s.email), website: v(s.website),
            addressLine1: v(s.addressLine1), addressLine2: v(s.addressLine2), city: v(s.city), state: v(s.state),
            postalCode: v(s.postalCode), country: v(s.country), paymentTerms: s.paymentTerms, notes: v(s.notes),
          }}
        />
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Purchase orders</h2>
        {orders.length === 0 ? (
          <p className="text-slate-600">None yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={`/purchasing/${o.id}`} className={link}>{poNumberLabel(o.number)}</Link> · {PO_STATUS_LABELS[o.status]} · due {fmt(o.dueDate)} · {formatMoney(o.total)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
