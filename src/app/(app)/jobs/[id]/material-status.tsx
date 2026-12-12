import Link from "next/link";
import { MATERIAL_STATE_LABELS, type MaterialState, type MaterialStatus } from "@/server/services/job-material-status";

/** Colours per headline: red = someone has to act, amber = waiting on a supplier, blue = on the shelf, green = done. */
const TONE: Record<MaterialState, string> = {
  NEEDS_ACTION: "bg-red-100 text-red-800 ring-red-300",
  TO_BUY: "bg-orange-100 text-orange-900 ring-orange-300",
  ON_ORDER: "bg-amber-100 text-amber-900 ring-amber-300",
  READY: "bg-sky-100 text-sky-900 ring-sky-300",
  ISSUED: "bg-green-100 text-green-800 ring-green-300",
};

export function StateBadge({ state, testId = "material-state" }: { state: MaterialState; testId?: string }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${TONE[state]}`} data-testid={testId}>
      {MATERIAL_STATE_LABELS[state]}
    </span>
  );
}

function PoLinks({ pos, linked }: { pos: { id: string; label: string }[]; linked: boolean }) {
  return (
    <>
      {" "}(
      {pos.map((p, i) => (
        <span key={p.id}>
          {i > 0 && ", "}
          {linked ? <Link href={`/purchasing/${p.id}`} className="underline">{p.label}</Link> : p.label}
        </span>
      ))}
      )
    </>
  );
}

/** The Status cell of one material line: the headline, then every quantity that applies. */
export function MaterialStatusCell({ s, unit, canManage }: { s: MaterialStatus; unit: string; canManage: boolean }) {
  const row = (testId: string, text: React.ReactNode, cls = "text-slate-700") => (
    <li className={cls} data-testid={testId}>{text}</li>
  );
  return (
    <div className="space-y-1" data-testid="material-supply">
      <StateBadge state={s.state} />
      <ul className="space-y-0.5 text-xs tabular-nums">
        {s.notCovered !== "0" && row("material-uncovered", <>Not covered: {s.notCovered} {unit}</>, "font-medium text-red-700")}
        {s.reserved !== "0" && row("material-reserved", <>Reserved: {s.reserved} {unit}</>)}
        {s.toBuy !== "0" && row("material-to-buy", <>To buy: {s.toBuy} {unit}{canManage && <> (<Link href="/purchasing/requirements" className="underline">requirements</Link>)</>}</>)}
        {s.onOrder !== "0" && row("material-on-order", <>On order: {s.onOrder} {unit}<PoLinks pos={s.pos} linked={canManage} /></>)}
        {s.received !== "0" && row("material-received", <>Received: {s.received} {unit}<PoLinks pos={s.receivedPos} linked={canManage} /></>)}
        {s.issued !== "0" && row("material-issued-qty", <>Issued: {s.issued} {unit}</>)}
      </ul>
    </div>
  );
}

/** Above the grid: how many lines are in each state, with what each one means. */
export function MaterialSummary({ statuses }: { statuses: MaterialStatus[] }) {
  if (!statuses.length) return null;
  const order: MaterialState[] = ["NEEDS_ACTION", "TO_BUY", "ON_ORDER", "READY", "ISSUED"];
  const count = (st: MaterialState) => statuses.filter((s) => s.state === st).length;
  const meaning: Record<MaterialState, string> = {
    NEEDS_ACTION: "not reserved or requested yet: press Reserve stock & request the rest, or Ask Purchasing to buy on the line",
    TO_BUY: "a job requirement Purchasing still has to put on a PO",
    ON_ORDER: "bought on a PO, waiting for it to arrive",
    READY: "reserved on the shelf or received, ready to issue",
    ISSUED: "everything needed is on the job",
  };
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm" data-testid="material-summary">
      <ul className="flex flex-wrap gap-x-5 gap-y-1">
        {order.map((st) => (
          <li key={st} className="flex items-center gap-1.5" title={meaning[st]}>
            <StateBadge state={st} testId="material-legend" />
            <span className="tabular-nums" data-testid={`material-count-${st.toLowerCase()}`}>{count(st)}</span>
            <span className="hidden text-xs text-steel lg:inline">{meaning[st]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
