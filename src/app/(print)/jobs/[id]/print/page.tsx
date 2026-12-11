import { requireAuth } from "@/server/auth/current";
import { getJob } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { PrintButton } from "../../../print-button";
import { getLetterhead } from "@/server/services/company";
import { PrintFooter } from "@/components/print-footer";

export const metadata = { title: "Traveler — print" };

const fmt = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });

// The paper that travels with the parts through the shop. No prices.
export default async function TravelerPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  let job;
  try {
    job = await getJob(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Job not found.</p>;
    throw e;
  }
  const cell = "border border-slate-400 px-2 py-2";
  const letterhead = await getLetterhead(auth);
  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      <header className="flex items-start justify-between border-b-2 border-slate-800 pb-3">
        <div>
          <p className="text-sm text-slate-600">{letterhead.name} · Job traveler</p>
          <p className="text-4xl font-bold" data-testid="traveler-job">{job.label}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold">Due {fmt(job.dueDate)}</p>
          <p>Qty <span className="text-2xl font-bold">{job.quantity.toLocaleString("en-US")}</span></p>
          {job.stockQuantity > 0 && (
            <p data-testid="traveler-split">
              {job.customer ? `${job.orderQuantity.toLocaleString("en-US")} for the order + ${job.stockQuantity.toLocaleString("en-US")} for stock` : "All for stock"}
            </p>
          )}
        </div>
      </header>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1">
        <dt className="font-semibold">Part</dt><dd>{partLabel(job.part)}</dd>
        <dt className="font-semibold">Description</dt><dd>{job.part.description}</dd>
        <dt className="font-semibold">Product class</dt><dd>{job.part.productClass ?? "—"}</dd>
        <dt className="font-semibold">Customer</dt><dd>{job.customer?.name ?? "For stock"}</dd>
        <dt className="font-semibold">Customer PO</dt><dd>{job.customerPo ?? "—"}</dd>
        {job.parentJob && (<><dt className="font-semibold">Sub-job of</dt><dd>{job.parentJob.label}</dd></>)}
      </dl>
      {job.notes && <p className="whitespace-pre-line rounded border border-slate-400 p-2"><span className="font-semibold">Notes: </span>{job.notes}</p>}
      <table className="w-full border-collapse text-left">
        <thead className="bg-slate-100">
          <tr>
            <th className={cell}>Seq</th><th className={cell}>Where</th><th className={cell}>Description</th>
            <th className={`${cell} text-right`}>Setup hrs</th><th className={`${cell} text-right`}>Run min/pc</th>
            <th className={`${cell} w-20`}>Qty good</th><th className={`${cell} w-28`}>Operator</th><th className={`${cell} w-24`}>Date</th>
          </tr>
        </thead>
        <tbody>
          {job.operations.map((o) => (
            <tr key={o.id} data-testid="traveler-step">
              <td className={cell}>{o.sequence}</td>
              <td className={cell}>{o.kind === "OUTSIDE" ? `Outside${o.vendor ? `: ${o.vendor}` : ""}` : o.workCenter?.name}</td>
              <td className={cell}>{o.description ?? ""}{o.forPart ? ` (for ${o.forPart})` : ""}</td>
              <td className={`${cell} text-right`}>{o.kind === "OUTSIDE" ? "" : o.setupHours}</td>
              <td className={`${cell} text-right`}>{o.kind === "OUTSIDE" ? "" : o.runMinutesPerPiece}</td>
              <td className={cell} /><td className={cell} /><td className={cell} />
            </tr>
          ))}
        </tbody>
      </table>
      {job.materials.length > 0 && (
        <table className="w-full border-collapse text-left" data-testid="traveler-materials">
          <thead className="bg-slate-100">
            <tr>
              <th className={cell}>Material</th><th className={cell}>Step</th><th className={`${cell} text-right`}>Per piece</th>
              <th className={`${cell} text-right`}>Total needed</th><th className={`${cell} w-28`}>Issued</th>
            </tr>
          </thead>
          <tbody>
            {job.materials.map((m) => (
              <tr key={m.id}>
                <td className={cell}>
                  {m.description}
                  {m.forPart ? ` (for ${m.forPart})` : ""}
                  {m.notes ? ` · ${m.notes}` : ""}
                </td>
                <td className={cell}>{m.madeInHouse ? "" : `${m.step ?? "first"}${m.issueMethod === "BACKFLUSH" ? " (auto)" : ""}`}</td>
                <td className={`${cell} text-right`}>{m.quantityPer} {m.unit}</td>
                <td className={`${cell} text-right`}>{m.required} {m.unit}</td>
                <td className={cell} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {job.subJobs.length > 0 && (
        <p>Sub-jobs: {job.subJobs.map((s) => `${s.label} (${partLabel(s.part)} × ${s.quantity})`).join(", ")}</p>
      )}
      <PrintFooter letterhead={letterhead} />
    </div>
  );
}
