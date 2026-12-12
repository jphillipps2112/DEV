"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormError, type FormState } from "@/components/form";
import type { PartMasterStatus } from "@/server/services/quote-part-master";
import { updatePartFromQuoteAction } from "../actions";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const STATUS: Record<string, string> = { DRAFT: "draft", ACTIVE: "active", INACTIVE: "inactive" };

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ul className="ml-4 list-disc">
        {items.map((t) => <li key={t}>{t}</li>)}
      </ul>
    </div>
  );
}

/** Under a quote line made from a part: what the quote changed compared with the part master, and (won quotes) sending it back. */
export function PartMasterNote({ quoteId, lineId, quoteLabel, status }: { quoteId: string; lineId: string; quoteLabel: string; status?: PartMasterStatus }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updatePartFromQuoteAction.bind(null, quoteId, lineId), undefined);
  if (!status) return null;
  const { diff, sent, suggestedRevision } = status;
  const count = diff ? diff.routing.length + diff.materials.length + diff.notSentBack.length : 0;
  return (
    <div className="mt-1 space-y-1 text-sm" data-testid="part-master-note">
      {sent && (
        <p className="text-steel" data-testid="sent-to-part-master">
          Sent to the part master as <Link href={`/parts/${sent.id}`} className={link}>{sent.label}</Link> ({STATUS[sent.status] ?? sent.status}).
        </p>
      )}
      {diff && count > 0 && (
        <details className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-950" data-testid="differs-from-part-master">
          <summary className="cursor-pointer font-medium">
            Differs from part master ({count} {count === 1 ? "change" : "changes"})
          </summary>
          <div className="mt-1 space-y-1.5 pb-1">
            <List title="Routing" items={diff.routing} />
            <List title="Materials" items={diff.materials} />
            <List title="Stays on the quote only" items={diff.notSentBack} />
            {suggestedRevision && (
              <form action={action} className="mt-2 space-y-2 rounded-md border border-amber-200 bg-white p-3 text-charcoal" data-testid="update-part-master">
                <p className="text-sm">
                  Make a new <strong>draft revision</strong> of the part with this quote’s routing and materials. The active revision
                  doesn’t change until someone checks the draft and clicks “Make active”.
                </p>
                <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
                  <Field label="New revision" name="revision" defaultValue={suggestedRevision} required maxLength={20} error={state?.fields?.revision} />
                  <Field label="What changed" name="note" defaultValue={`From quote ${quoteLabel}`} maxLength={500} error={state?.fields?.note} />
                </div>
                <FormError message={state?.error} />
                <button type="submit" disabled={pending} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">
                  {pending ? "Please wait…" : "Update part master from this quote"}
                </button>
              </form>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
