import { requireAuth } from "@/server/auth/current";
import { jobNumberLabel } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { getShipment, shipmentNumberLabel } from "@/server/services/shipping";
import { UserFacingError } from "@/server/services/errors";
import { PrintButton } from "../../../print-button";
import { getLetterhead } from "@/server/services/company";
import { Letterhead, PrintFooter } from "@/components/print-footer";


export const metadata = { title: "Packing slip — print" };

const fmt = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });

// Goes in the box with the parts. No prices.
export default async function PackingSlipPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  let s;
  try {
    s = await getShipment(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Shipment not found.</p>;
    throw e;
  }
  if (s.status === "VOIDED") return <p>This shipment was voided; there is no packing slip.</p>;
  const cell = "border border-slate-400 px-2 py-2";
  const letterhead = await getLetterhead(auth);
  return (
    <div className="space-y-6 text-sm text-slate-900">
      <div className="flex justify-end"><PrintButton /></div>
      <header className="flex items-start justify-between border-b-2 border-slate-800 pb-3">
        <div>
          <Letterhead letterhead={letterhead} />
          <p className="mt-3 text-3xl font-bold">Packing slip</p>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 text-right">
          <dt className="font-semibold">Shipment</dt><dd data-testid="slip-number">{shipmentNumberLabel(s.number)}</dd>
          <dt className="font-semibold">Ship date</dt><dd>{fmt(s.shipDate)}</dd>
          {s.carrier && <><dt className="font-semibold">Carrier</dt><dd>{s.carrier}</dd></>}
          {s.trackingNumber && <><dt className="font-semibold">Tracking</dt><dd>{s.trackingNumber}</dd></>}
        </dl>
      </header>
      <div>
        <p className="font-semibold">Ship to</p>
        <p className="whitespace-pre-line" data-testid="slip-ship-to">{s.shipTo.join("\n")}</p>
      </div>
      <table className="w-full border-collapse text-left">
        <thead className="bg-slate-100">
          <tr>
            <th className={cell}>Part</th><th className={cell}>Description</th><th className={cell}>Your PO</th><th className={cell}>Our job</th>
            <th className={`${cell} text-right`}>Ordered</th><th className={`${cell} text-right`}>Shipped before</th>
            <th className={`${cell} text-right`}>This shipment</th><th className={`${cell} text-right`}>Backordered</th>
          </tr>
        </thead>
        <tbody>
          {s.lines.map((l) => (
            <tr key={l.id} data-testid="slip-row">
              <td className={cell}>{partLabel(l.job.part)}</td>
              <td className={cell}>{l.job.part.description}</td>
              <td className={cell}>{l.job.customerPo ?? ""}</td>
              <td className={cell}>{jobNumberLabel(l.job.number)}</td>
              <td className={`${cell} text-right`}>{l.ordered}</td>
              <td className={`${cell} text-right`}>{l.shippedBefore}</td>
              <td className={`${cell} text-right font-bold`}>{l.quantity}</td>
              <td className={`${cell} text-right`}>{l.backordered}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.notes && <p className="whitespace-pre-line rounded border border-slate-400 p-2"><span className="font-semibold">Notes: </span>{s.notes}</p>}
      <p className="pt-8">Received by: ______________________________ &nbsp; Date: ____________</p>
      <PrintFooter letterhead={letterhead} />
    </div>
  );
}
