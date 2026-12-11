import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { getPart, partLabel, PART_TYPE_LABELS } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { formatQty } from "@/lib/quantity";
import { PartStructure } from "./part-structure";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { PartForm, RevisionForm } from "../part-form";
import { createRevisionAction, setPartActiveAction, updatePartAction } from "../actions";

export const metadata = { title: "Part — WorkingMan ERP" };

const dec = (v: { toString(): string } | null) => (v === null ? null : formatQty(v));

export default async function PartPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let part;
  try {
    part = await getPart(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) {
      return (
        <p>
          Part not found. <Link href="/parts" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Back to parts</Link>
        </p>
      );
    }
    throw e;
  }
  const customers = await listCustomers(auth, { includeArchived: true });

  return (
    <div className="max-w-5xl space-y-6">
      <Link href="/parts" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Parts</Link>
      <PageHeader
        title={partLabel(part)}
        actions={
          <form action={setPartActiveAction.bind(null, id, !part.active)}>
            {!part.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
            <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
              {part.active ? "Archive" : "Restore"}
            </button>
          </form>
        }
      />
      <p className="text-slate-600">
        {PART_TYPE_LABELS[part.type]} part ·{" "}
        {part.customer ? (
          <>
            Customer:{" "}
            <Link href={`/customers/${part.customer.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{part.customer.name}</Link>
          </>
        ) : part.type === "PURCHASED" ? (
          "Bought in"
        ) : (
          "Shop part (no customer)"
        )}
      </p>
      {part.otherRevisions.length > 0 && (
        <p className="text-sm text-slate-700">
          Other revisions:{" "}
          {part.otherRevisions.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ", "}
              <Link href={`/parts/${r.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{r.revision || "(none)"}</Link>
              {!r.active && " (archived)"}
            </span>
          ))}
        </p>
      )}
      <section className="max-w-2xl rounded-lg border border-slate-200 bg-white p-5">
        <PartForm
          action={updatePartAction.bind(null, id)}
          customers={customers.map((c) => ({ id: c.id, name: c.name }))}
          values={{
            type: part.type,
            customerId: part.customerId,
            partNumber: part.partNumber,
            revision: part.revision,
            description: part.description,
            material: part.material,
            notes: part.notes,
            stockUnit: part.stockUnit,
            buyUnit: part.buyUnit,
            buyToStockFactor: dec(part.buyToStockFactor),
            minOrderQty: dec(part.minOrderQty),
            makeLotQty: dec(part.makeLotQty),
            reorderPoint: dec(part.reorderPoint),
            unitCost: dec(part.unitCost),
          }}
          submitLabel="Save changes"
        />
      </section>
      <div className="max-w-2xl"><RevisionForm action={createRevisionAction.bind(null, id)} /></div>
      <PartStructure auth={auth} part={part} />
    </div>
  );
}
