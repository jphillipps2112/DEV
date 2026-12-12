import Link from "next/link";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { EditableRow, LineGrid } from "@/components/line-grid";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getSupplier } from "@/server/services/suppliers";
import { listPurchaseOrders, poNumberLabel, PO_STATUS_LABELS } from "@/server/services/purchasing";
import { listRfqs, RFQ_STATUS_LABELS } from "@/server/services/rfqs";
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
  const [orders, rfqs] = await Promise.all([listPurchaseOrders(auth, { supplierId: id }), listRfqs(auth, { supplierId: id })]);
  const won = rfqs.filter((r) => r.status === "ACCEPTED").length;
  const lost = rfqs.filter((r) => r.status === "NOT_CHOSEN").length;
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
              <Link href={`/purchasing/new?supplier=${id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
                Create PO
              </Link>
            )}
            {s.active && (
              <Link href={`/rfqs/new?supplier=${id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
                Create RFQ
              </Link>
            )}
            <Link href={`/suppliers/${id}/receive`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
              Receive material
            </Link>
            <form action={setSupplierActiveAction.bind(null, id, !s.active)}>
              {!s.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
              <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">{s.active ? "Archive" : "Restore"}</button>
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
        <LineGrid columns={[{ label: "PO" }, { label: "Status" }, { label: "Due" }, { label: "Total", right: true }, { label: "" }]} testId="supplier-pos">
          {orders.map((o) => (
            <EditableRow
              key={o.id}
              testId="supplier-po-row"
              colSpan={5}
              values={{ PO: poNumberLabel(o.number), Status: PO_STATUS_LABELS[o.status], Due: o.dueDate ? o.dueDate.toISOString().slice(0, 10) : null, Total: o.total }}
              cells={
                <>
                  <td className="px-2 py-1.5"><Link href={`/purchasing/${o.id}`} className={link}>{poNumberLabel(o.number)}</Link></td>
                  <td className="px-2 py-1.5">{PO_STATUS_LABELS[o.status]}</td>
                  <td className="px-2 py-1.5">{fmt(o.dueDate)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(o.total)}</td>
                </>
              }
            />
          ))}
          {orders.length === 0 && (
            <tbody><tr><td colSpan={5} className="px-3 py-2 text-sm text-slate-600">None yet.</td></tr></tbody>
          )}
        </LineGrid>
      </RecordSection>
      <RecordSection title="RFQs" hint={won + lost > 0 ? `Accepted ${won} · not chosen ${lost}` : undefined}>
        <LineGrid columns={[{ label: "RFQ" }, { label: "Status" }, { label: "Sent" }, { label: "Priced" }, { label: "Total", right: true }, { label: "" }]} testId="supplier-rfqs">
          {rfqs.map((r) => (
            <EditableRow
              key={r.id}
              testId="supplier-rfq-row"
              colSpan={6}
              values={{ RFQ: r.label, Status: RFQ_STATUS_LABELS[r.status], Sent: r.sentAt ? r.sentAt.toISOString().slice(0, 10) : null, Priced: r.priced, Total: r.total }}
              cells={
                <>
                  <td className="px-2 py-1.5"><Link href={`/rfqs/${r.id}`} className={link}>{r.label}</Link></td>
                  <td className="px-2 py-1.5">{RFQ_STATUS_LABELS[r.status]}</td>
                  <td className="px-2 py-1.5">{fmt(r.sentAt)}</td>
                  <td className="px-2 py-1.5">{r.priced} of {r.lines} lines</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(r.total)}</td>
                </>
              }
            />
          ))}
          {rfqs.length === 0 && (
            <tbody><tr><td colSpan={6} className="px-3 py-2 text-sm text-slate-600">None yet.</td></tr></tbody>
          )}
        </LineGrid>
      </RecordSection>
    </div>
  );
}
