import { requireAuth } from "@/server/auth/current";
import { getJob } from "@/server/services/jobs";
import { getPullTicket } from "@/server/services/job-pull";
import { partLabel } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { PrintButton } from "../../../print-button";
import { getLetterhead } from "@/server/services/company";

export const metadata = { title: "Pull ticket — print" };

const fmt = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });

// For the operator pulling material: what has gone to this job, from which lot and bin. No prices.
export default async function PullTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  let job, ticket;
  try {
    [job, ticket] = await Promise.all([getJob(auth, id), getPullTicket(auth, id)]);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Job not found.</p>;
    throw e;
  }
  const letterhead = await getLetterhead(auth);
  const cell = "border border-slate-400 px-2 py-2 align-top";
  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      <header className="flex items-start justify-between border-b-2 border-slate-800 pb-3">
        <div>
          <p className="text-sm text-slate-600">{letterhead.name} · Pull ticket</p>
          <p className="text-4xl font-bold" data-testid="pull-ticket-job">{job.label}</p>
          <p>{partLabel(job.part)} · {job.part.description}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold">Due {fmt(job.dueDate)}</p>
          <p>Qty <span className="text-2xl font-bold">{job.quantity.toLocaleString("en-US")}</span></p>
          <p className="text-xs text-slate-600">Printed {fmt(new Date())}</p>
        </div>
      </header>
      <table className="w-full border-collapse text-left">
        <thead className="bg-slate-100">
          <tr>
            <th className={cell}>Material</th>
            <th className={`${cell} text-right`}>Needed</th>
            <th className={cell}>Pull from (lot / heat · bin)</th>
            <th className={`${cell} text-right`}>Qty</th>
            <th className={`${cell} w-16`}>Pulled ✓</th>
            <th className={cell}>Still to come</th>
          </tr>
        </thead>
        <tbody>
          {ticket.lines.map((l) => {
            const rows = l.lots.length ? l.lots : [null];
            return rows.map((lot, i) => (
              <tr key={`${l.id}-${i}`} data-testid="pull-ticket-row">
                {i === 0 && (
                  <>
                    <td className={cell} rowSpan={rows.length}>
                      {l.description}
                      {l.backflush && <span className="block text-xs text-slate-600">backflushed at its step</span>}
                    </td>
                    <td className={`${cell} text-right`} rowSpan={rows.length}>{l.needed} {l.unit}</td>
                  </>
                )}
                <td className={cell}>
                  {lot ? (
                    <>Lot {lot.lotNumber ?? "—"} · bin {lot.location ?? "—"}{lot.certNote && <span className="block text-xs text-slate-600">{lot.certNote}</span>}</>
                  ) : (
                    <span className="text-slate-500">{l.stocked ? "Nothing issued yet" : "Not stocked"}</span>
                  )}
                </td>
                <td className={`${cell} text-right`}>{lot ? `${lot.quantity} ${l.unit}` : ""}</td>
                <td className={cell} />
                {i === 0 && (
                  <td className={cell} rowSpan={rows.length}>
                    {l.reserved && (
                      <span className="block" data-testid="pull-ticket-reserved">
                        {l.reserved} {l.unit} reserved, to pull:
                        {l.reservedLots.map((r, k) => (
                          <span key={k} className="block text-xs">{r.quantity} {l.unit} · lot {r.lotNumber ?? "—"} · bin {r.location ?? "—"}</span>
                        ))}
                      </span>
                    )}
                    {l.coming && <span className="block">{l.coming} {l.unit} {l.pos.length > 0 ? `on order (${l.pos.join(", ")})` : "requested from purchasing"}</span>}
                    {l.left && <span className="block font-semibold">{l.left} {l.unit} not yet covered</span>}
                  </td>
                )}
              </tr>
            ));
          })}
        </tbody>
      </table>
      {ticket.lines.length === 0 && <p>This job has no bought-in materials.</p>}
    </div>
  );
}
