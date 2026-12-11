import { ActionButton } from "@/components/action-button";
import type { FormState } from "@/components/form";
import { SOURCE_LABELS, WEEKDAY_LABELS, weekdayOf } from "@/server/services/calendar-math";
import type { AvailabilityDay } from "@/server/services/calendar";

const fmt = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(d);
const dayName = (d: Date) => WEEKDAY_LABELS[weekdayOf(d)].slice(0, 3);

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Dates that differ from the usual week, with a Remove button for Admins. */
export function DayChangeList({
  days, remove, empty,
}: { days: { id: string; date: Date; hours: string; note: string | null }[]; remove?: (id: string) => Action; empty: string }) {
  if (days.length === 0) return <p className="text-sm text-slate-600">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="px-4 py-2 font-medium">Date</th>
            <th className="px-4 py-2 text-right font-medium">Hours</th>
            <th className="px-4 py-2 font-medium">Note</th>
            {remove && <th className="px-4 py-2" />}
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.id} className="border-t border-slate-100" data-testid="day-change-row">
              <td className="px-4 py-2">{dayName(d.date)} {fmt(d.date)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{d.hours === "0" ? "Closed" : d.hours}</td>
              <td className="px-4 py-2">{d.note ?? "—"}</td>
              {remove && <td className="px-4 py-2 text-right"><ActionButton action={remove(d.id)} tone="danger">Remove</ActionButton></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The next days with the hours available and why. */
export function AvailabilityPreview({ days }: { days: AvailabilityDay[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white" data-testid="availability">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="px-4 py-2 font-medium">Day</th>
            <th className="px-4 py-2 text-right font-medium">Hours</th>
            <th className="px-4 py-2 font-medium">From</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date.toISOString()} className={`border-t border-slate-100 ${d.hours === "0" ? "text-slate-500" : ""}`} data-testid="availability-row">
              <td className="px-4 py-2">{dayName(d.date)} {fmt(d.date)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{d.hours === "0" ? "Closed" : d.hours}</td>
              <td className="px-4 py-2">{SOURCE_LABELS[d.source]}{d.note ? ` · ${d.note}` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
