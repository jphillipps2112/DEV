import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getSalesOrder, LINE_PROGRESS_LABELS } from "@/server/services/sales-orders";
import { listParts, newerRevisions, partLabel } from "@/server/services/parts";
import { NewerRevisionNote } from "@/components/revision-note";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { assemblyPartIds } from "@/server/services/job-plan";
import { JOB_STATUS_LABELS, suggestedStockQuantity } from "@/server/services/jobs";
import { quoteNumberLabel } from "@/server/services/quotes";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { NoAccess } from "@/components/ui";
import { LineCharges } from "@/components/line-charges";
import { listMiscCharges } from "@/server/services/misc-charges";
import { addOrderChargeAction, removeOrderChargeAction, updateOrderChargeAction } from "../actions";
import { AddLineForm, CancelReopenButton, EditLineForm, HeaderForm, ReleaseForm, RemoveLineButton } from "../so-forms";

export const metadata = { title: "Sales order — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { timeZone: "UTC" }) : "—");

export default async function SalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let o;
  try {
    o = await getSalesOrder(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Sales order not found. <Link href="/sales-orders" className={link}>Back to sales orders</Link></p>;
    throw e;
  }
  const open = o.status === "OPEN";
  const newer = await newerRevisions(auth, o.lines.map((l) => l.partId));
  const [parts, assemblies] = await Promise.all([
    open ? listParts(auth, { customerId: o.customer.id, includeShopParts: true, type: "MANUFACTURED", usableOnly: true }) : Promise.resolve([]),
    assemblyPartIds(auth, o.lines.flatMap((l) => (l.partId ? [l.partId] : []))),
  ]);
  const chargeOptions = open ? await listMiscCharges(auth) : [];
  // Suggested extra for stock when releasing a part line (from its make quantity and reorder point).
  const stockSuggestions = new Map(
    await Promise.all(
      (open ? o.lines.filter((l) => l.partId && l.toRelease > 0) : []).map(
        async (l) => [l.id, await suggestedStockQuantity(auth, l.partId!, l.toRelease)] as const,
      ),
    ),
  );
  const terms = Object.entries(PAYMENT_TERMS_LABELS).map(([value, label]) => ({ value, label }));

  return (
    <div className="space-y-6">
      <Link href="/sales-orders" className={`text-sm ${link}`}>← Sales orders</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {o.label}
            <span className="rounded-full bg-slate-100 px-3 py-0.5 text-sm font-medium text-slate-700" data-testid="so-status">{o.statusLabel}</span>
            {o.late && <span className="rounded bg-red-100 px-2 py-0.5 text-sm font-semibold text-red-800">Late</span>}
          </h1>
          <p className="text-slate-600">
            For <Link href={`/customers/${o.customer.id}`} className={link}>{o.customer.name}</Link>
            {o.customerPo && <> · PO <span className="font-medium text-slate-900">{o.customerPo}</span></>}
            {o.quote && <> · from <Link href={`/quotes/${o.quote.id}`} className={link}>{quoteNumberLabel(o.quote.number)}</Link></>}
          </p>
          <p className="text-sm text-slate-600" data-testid="so-dates">
            Entered {fmt(o.enteredAt)}{o.enteredByName ? ` by ${o.enteredByName}` : ""} · Need by {fmt(o.needBy)} · Promised {fmt(o.promiseDate)} ·{" "}
            {PAYMENT_TERMS_LABELS[o.paymentTerms]}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Link href={`/sales-orders/${o.id}/print`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
            Print acknowledgment
          </Link>
          <CancelReopenButton id={o.id} cancelled={!open} />
        </div>
      </div>
      {!open && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">This order is cancelled. Reopen it to change it or make jobs.</p>}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Lines</h2>
        {o.lines.length === 0 && <p className="text-slate-600">No lines yet. Add what the customer ordered below.</p>}
        {o.lines.map((l) => (
          <article key={l.id} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" data-testid="so-line">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">
                  {l.lineNumber}. {partLabel(l.item)}
                  <span className="ml-2 font-normal text-slate-600">{l.item.description}</span>
                  {l.freeform && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Quick item</span>}
                </h3>
                <NewerRevisionNote newer={l.partId ? newer.get(l.partId) : undefined} />
                <p className="text-sm text-slate-600" data-testid="so-line-summary">
                  {l.quantity} × {formatMoney(l.unitPrice)} = <span className="font-medium text-slate-900">{formatMoney(l.partsTotal)}</span>
                  {l.charges.length > 0 && <> + charges {formatMoney(l.chargesTotal)} = <span className="font-medium text-slate-900">{formatMoney(l.total)}</span></>}
                  {" · "}Need by {fmt(l.needBy)} · Promised {fmt(l.promiseDate)}
                  {l.late && <span className="ml-2 rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Late</span>}
                </p>
                {l.notes && <p className="text-sm text-slate-600">{l.notes}</p>}
              </div>
              <div className="text-right text-sm">
                <p className="font-medium" data-testid="so-line-progress">{LINE_PROGRESS_LABELS[l.progress]}</p>
                <p className="text-slate-600">Released {l.released} of {l.quantity} · shipped {l.shipped}</p>
              </div>
            </div>
            {l.jobs.length > 0 && (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="so-line-jobs">
                {l.jobs.map((j) => (
                  <li key={j.id}>
                    <Link href={`/jobs/${j.id}`} className={link}>{j.label}</Link>{" "}
                    <span className="text-slate-600">× {j.quantity}{j.stockQuantity > 0 ? ` (+${j.stockQuantity} for stock)` : ""} · {JOB_STATUS_LABELS[j.status]} · due {fmt(j.dueDate)}</span>
                  </li>
                ))}
              </ul>
            )}
            <LineCharges
              editable={open}
              total={l.chargesTotal}
              options={chargeOptions}
              add={addOrderChargeAction.bind(null, o.id, l.id)}
              charges={l.charges.map((c) => ({
                ...c,
                update: updateOrderChargeAction.bind(null, o.id, c.id),
                remove: removeOrderChargeAction.bind(null, o.id, c.id),
              }))}
            />
            {open && (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <ReleaseForm id={o.id} lineId={l.id} toRelease={l.toRelease} promiseDate={l.promiseDate}
                  stock={l.partId ? (stockSuggestions.get(l.id) ?? { quantity: 0, reason: "" }) : null}
                  isAssembly={l.partId !== null && assemblies.has(l.partId)} />
                <div className="flex flex-wrap items-center gap-4">
                  <EditLineForm id={o.id} line={l} />
                  {l.jobs.length === 0 && <RemoveLineButton id={o.id} lineId={l.id} />}
                </div>
              </div>
            )}
          </article>
        ))}
        {o.lines.length > 0 && <p className="text-right font-semibold" data-testid="so-total">Order total {formatMoney(o.total)}</p>}
        {open && (
          <AddLineForm id={o.id} parts={parts.map((p) => ({ value: p.id, label: `${partLabel(p)} — ${p.description}` }))} />
        )}
      </section>

      {open && (
        <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold">Order details</h2>
          <HeaderForm id={o.id} header={o} terms={terms} />
        </section>
      )}
    </div>
  );
}
