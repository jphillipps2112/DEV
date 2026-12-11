"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { FormError, SubmitButton } from "@/components/form";
import { pullMaterialsAction } from "../../actions";

type Line = {
  id: string;
  description: string;
  unit: string;
  stocked: boolean;
  backflush: boolean;
  needed: string;
  issued: string;
  pending: string;
  reserved: string;
  left: string;
  toPull: string;
  onHand: string | null;
  defaultAction: "TAKE" | "BUY" | "LEAVE" | null;
  preview: { lotNumber: string | null; location: string | null; quantity: string }[];
  short: string | null;
};

export function PullForm({ jobId, lines }: { jobId: string; lines: Line[] }) {
  const [state, action, pending] = useActionState(pullMaterialsAction.bind(null, jobId), undefined);
  const [choice, setChoice] = useState<Record<string, string>>(
    Object.fromEntries(lines.map((l) => [l.id, l.defaultAction ?? "LEAVE"])),
  );
  const todo = lines.filter((l) => l.defaultAction !== null);
  return (
    <form action={action} className="space-y-4">
      <FormError message={state?.error} />
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Material</th>
              <th className="px-3 py-2 text-right font-medium">Needed</th>
              <th className="px-3 py-2 text-right font-medium">Issued</th>
              <th className="px-3 py-2 text-right font-medium">Coming</th>
              <th className="px-3 py-2 text-right font-medium">Reserved</th>
              <th className="px-3 py-2 text-right font-medium">Still needed</th>
              <th className="px-3 py-2 text-right font-medium">In stock</th>
              <th className="px-3 py-2 font-medium">Do</th>
              <th className="px-3 py-2 font-medium">Quantity</th>
              <th className="px-3 py-2 font-medium">From lot · bin</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-t border-slate-100 align-top" data-testid="pull-row">
                <td className="px-3 py-2">
                  {l.description}
                  {l.backflush && <span className="block text-xs text-slate-500">backflushed when its step is done</span>}
                  {!l.stocked && <span className="block text-xs text-slate-500">typed in (not stocked)</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{l.needed} {l.unit}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.issued}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.pending}</td>
                <td className="px-3 py-2 text-right tabular-nums" data-testid="pull-reserved">{l.reserved}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums" data-testid="pull-left">{l.left}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.onHand ?? "—"}</td>
                {l.defaultAction === null ? (
                  <td colSpan={3} className="px-3 py-2 text-slate-500">Nothing more needed</td>
                ) : (
                  <>
                    <td className="px-3 py-2">
                      <input type="hidden" name="materialId" value={l.id} />
                      <select name={`action_${l.id}`} aria-label={`What to do with ${l.description}`} value={choice[l.id]}
                        onChange={(e) => setChoice({ ...choice, [l.id]: e.target.value })}
                        className="rounded-md border border-slate-300 bg-white px-2 py-1">
                        {l.stocked && <option value="TAKE">Take from stock</option>}
                        <option value="BUY">Buy it (job requirement)</option>
                        <option value="LEAVE">Leave for now</option>
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input key={choice[l.id]} name={`qty_${l.id}`} defaultValue={choice[l.id] === "TAKE" ? l.toPull : l.left} inputMode="decimal" aria-label={`Quantity of ${l.description}`}
                        disabled={choice[l.id] === "LEAVE"}
                        className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums disabled:opacity-50" />
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {choice[l.id] === "TAKE" && (
                        <>
                          {l.preview.map((p, i) => (
                            <span key={i} className="block">{p.quantity} {l.unit} · lot {p.lotNumber ?? "—"} · bin {p.location ?? "—"}</span>
                          ))}
                          {l.short && <span className="block text-amber-700">Short {l.short} {l.unit}: goes to Purchasing</span>}
                        </>
                      )}
                      {choice[l.id] === "BUY" && <span className="text-slate-600">Added to <Link href="/purchasing/requirements" className="underline">job requirements</Link></span>}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {todo.length > 0 ? (
        <div className="w-56"><SubmitButton pending={pending}>Pull material</SubmitButton></div>
      ) : (
        <p className="text-slate-600">Everything this job needs is issued or on its way.</p>
      )}
    </form>
  );
}
