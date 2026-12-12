import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { jobCostReport } from "@/server/services/job-cost-report";
import { partLabel } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { getLetterhead } from "@/server/services/company";
import { formatMoney } from "@/lib/money";
import { PrintButton } from "../../../print-button";

export const metadata = { title: "Job cost summary — print" };

const fmt = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
const signed = (v: string) => (Number(v) > 0 ? `+${formatMoney(v)}` : formatMoney(v));
const varianceClass = (v: string) => (Number(v) > 0 ? "text-red-700" : Number(v) < 0 ? "text-green-800" : "");

// Estimate against actual for one job, and its profit. Admin + Office (it shows costs and prices).
export default async function JobCostPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <p>Only Admin and Office users can see job costs.</p>;
  const { id } = await params;
  let r;
  try {
    r = await jobCostReport(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Job not found.</p>;
    throw e;
  }
  const letterhead = await getLetterhead(auth);
  const cell = "border border-slate-300 px-2 py-1.5 align-top";
  const num = `${cell} text-right tabular-nums`;
  const profitClass = (v: string) => (Number(v) < 0 ? "text-red-700" : "text-green-800");

  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      <header className="flex items-start justify-between border-b-2 border-slate-800 pb-3">
        <div>
          <p className="text-sm text-slate-600">{letterhead.name} · Job cost summary</p>
          <p className="text-3xl font-bold" data-testid="cost-job">{r.job.label}</p>
          <p>{partLabel(r.job.part)} · {r.job.part.description}</p>
          <p className="text-slate-600">
            {r.job.customer}
            {r.job.salesOrder ? ` · ${r.job.salesOrder}` : ""}
            {r.job.customerPo ? ` · PO ${r.job.customerPo}` : ""}
          </p>
        </div>
        <div className="text-right">
          <p>Qty <span className="text-2xl font-bold">{r.job.quantity.toLocaleString("en-US")}</span> · {formatMoney(r.job.unitPrice!)} each</p>
          <p>Due {fmt(r.job.dueDate)} · <span className="font-semibold">{r.job.status.replace("_", " ").toLowerCase()}</span></p>
          <p className="text-xs text-slate-600">Printed {fmt(new Date())}</p>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-4" data-testid="cost-headline">
        <div className="rounded border border-slate-300 p-3">
          <p className="text-xs text-slate-600">Revenue ({r.revenue.basis === "shipped" ? `${r.revenue.shipped} shipped` : "order, nothing shipped yet"})</p>
          <p className="text-xl font-semibold tabular-nums" data-testid="cost-revenue">{formatMoney(r.revenue.revenue)}</p>
          {r.revenue.charges.length > 0 && (
            <p className="text-xs text-slate-600" data-testid="cost-charges">
              incl. {r.revenue.charges.map((c) => `${c.description} ${formatMoney(c.amount)}`).join(", ")}
            </p>
          )}
        </div>
        <div className="rounded border border-slate-300 p-3">
          <p className="text-xs text-slate-600">Estimated cost → actual</p>
          <p className="text-xl font-semibold tabular-nums">
            {formatMoney(r.totals.estimate)} → <span data-testid="cost-actual-total">{formatMoney(r.totals.actual)}</span>
          </p>
        </div>
        <div className="rounded border border-slate-300 p-3">
          <p className="text-xs text-slate-600">Estimated profit</p>
          <p className={`text-xl font-semibold tabular-nums ${profitClass(r.revenue.estimatedProfit)}`}>
            {formatMoney(r.revenue.estimatedProfit)}{r.revenue.estimatedMargin !== null ? ` (${r.revenue.estimatedMargin}%)` : ""}
          </p>
        </div>
        <div className="rounded border-2 border-slate-800 p-3">
          <p className="text-xs text-slate-600">Actual profit</p>
          <p className={`text-xl font-bold tabular-nums ${profitClass(r.revenue.actualProfit)}`} data-testid="cost-actual-profit">
            {formatMoney(r.revenue.actualProfit)}{r.revenue.actualMargin !== null ? ` (${r.revenue.actualMargin}%)` : ""}
          </p>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Cost: estimate against actual</h2>
        <table className="w-full border-collapse" data-testid="cost-summary">
          <thead className="bg-slate-100">
            <tr>
              <th className={cell}>Cost</th>
              <th className={`${cell} text-right`}>Estimate</th>
              <th className={`${cell} text-right`}>Actual</th>
              <th className={`${cell} text-right`}>Over (+) / under (−)</th>
              <th className={`${cell} text-right`}>Committed (on order)</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.key} data-testid={`cost-row-${row.key}`}>
                <td className={cell}>
                  {row.label}
                  {row.key === "inHouse" && (
                    <span className="block text-xs text-slate-600">
                      actual = labor {formatMoney(r.actualSplit.labor)} + machine {formatMoney(r.actualSplit.machine)}
                    </span>
                  )}
                </td>
                <td className={num}>{formatMoney(row.estimate)}</td>
                <td className={num}>{formatMoney(row.actual)}</td>
                <td className={`${num} ${varianceClass(row.variance)}`}>{signed(row.variance)}</td>
                <td className={num} data-testid={`cost-committed-${row.key}`}>{row.committed === "0.00" ? "—" : formatMoney(row.committed)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={cell}>Total</td>
              <td className={num}>{formatMoney(r.totals.estimate)}</td>
              <td className={num}>{formatMoney(r.totals.actual)}</td>
              <td className={`${num} ${varianceClass(r.totals.variance)}`} data-testid="cost-total-variance">{signed(r.totals.variance)}</td>
              <td className={num} data-testid="cost-committed-total">{r.totals.committed === "0.00" ? "—" : formatMoney(r.totals.committed)}</td>
            </tr>
            <tr>
              <td className={cell}>Cost per piece</td>
              <td className={num}>{formatMoney(r.revenue.perPieceEstimate)}</td>
              <td className={num}>{r.revenue.perPieceActual ? formatMoney(r.revenue.perPieceActual) : "—"}</td>
              <td className={cell} colSpan={2} />
            </tr>
          </tbody>
        </table>
        <p className="text-xs text-slate-600">
          Order value {formatMoney(r.revenue.orderValue)}. Good pieces off the last step: {r.pieces.good.toLocaleString("en-US")}; scrapped on all steps: {r.pieces.scrap.toLocaleString("en-US")}
          {r.job.short > 0 ? ` · short ${r.job.short} pcs` : ""}.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Steps</h2>
        <table className="w-full border-collapse" data-testid="cost-steps">
          <thead className="bg-slate-100">
            <tr>
              <th className={cell}>Step</th>
              <th className={cell}>Where</th>
              <th className={`${cell} text-right`}>Planned h</th>
              <th className={`${cell} text-right`}>Setup h</th>
              <th className={`${cell} text-right`}>Run h</th>
              <th className={`${cell} text-right`}>Good / scrap</th>
              <th className={`${cell} text-right`}>Estimate</th>
              <th className={`${cell} text-right`}>Actual</th>
              <th className={`${cell} text-right`}>Over / under</th>
            </tr>
          </thead>
          <tbody>
            {r.steps.map((s) => (
              <tr key={s.sequence} data-testid="cost-step">
                <td className={cell}>{s.sequence}</td>
                <td className={cell}>
                  {s.where}
                  {s.noTime && <span className="block text-xs text-amber-700">finished without time entries</span>}
                  {s.committed && s.committed !== "0.00" && <span className="block text-xs text-slate-600">on order: {formatMoney(s.committed)}</span>}
                  {s.notBought && <span className="block text-xs text-amber-700">nothing received or ordered on a PO yet</span>}
                </td>
                <td className={num}>{s.plannedHours ?? "—"}</td>
                <td className={num}>{s.actualSetupHours ?? "—"}</td>
                <td className={num}>{s.actualRunHours ?? "—"}</td>
                <td className={num}>{s.good} / {s.scrap}</td>
                <td className={num}>{formatMoney(s.estimate)}</td>
                <td className={num}>{formatMoney(s.actual)}</td>
                <td className={`${num} ${varianceClass(s.variance)}`}>{signed(s.variance)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={cell} colSpan={2}>In-house hours</td>
              <td className={num}>{r.totals.plannedHours}</td>
              <td className={num} colSpan={2} data-testid="cost-actual-hours">{r.totals.actualHours} actual</td>
              <td className={cell} colSpan={4} />
            </tr>
          </tbody>
        </table>
      </section>

      {r.subJobs.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">Sub-jobs</h2>
          <table className="w-full border-collapse">
            <tbody>
              {r.subJobs.map((s) => (
                <tr key={s.label}>
                  <td className={cell}>{s.label} · {partLabel(s.part)}</td>
                  <td className={num}>estimate {formatMoney(s.estimate)}</td>
                  <td className={num}>actual {formatMoney(s.actual)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {r.warnings.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-amber-800" data-testid="cost-warnings">
          {r.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <p className="text-xs text-slate-600">
        Estimate: planned hours × the work center&apos;s all-in rate copied onto each step, planned outside cost, and planned
        material. Actual, counted when it happens: labor and machine when time is stopped on the shop floor (pay × pay class ×
        burden, plus machine rate); material when it is issued to the job (reserved stock is still inventory) or received for
        it; outside services when their purchase order line is received, at the price paid. Committed: sent purchase orders for
        the job not yet received. Over (+) means it cost more than estimated.
      </p>
    </div>
  );
}
