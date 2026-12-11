"use client";

import { useActionState } from "react";
import type { FormState } from "@/components/form";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** "Make active", then what changed and anything to look at (old stock, assemblies, open work). */
/**
 * Kept on the page after the click (with `show` false) so the result stays visible once the page
 * refreshes and the button is no longer needed.
 */
export function MakeActiveButton({ action, label = "Make active", show = true }: { action: Action; label?: string; show?: boolean }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  if (!show && !state) return null;
  return (
    <form action={formAction} className="space-y-2" data-testid="make-active">
      {show && (
        <button disabled={pending} className="rounded-md bg-safety px-3 py-1.5 text-sm text-charcoal hover:bg-safety-dark disabled:opacity-60">
          {label}
        </button>
      )}
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state?.ok && (
        <div role="status" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="activation-result">
          {state.ok.split("\n").map((line, i) => (
            <p key={i} className={i === 0 ? "font-medium" : ""}>{i === 0 ? line : `⚠ ${line}`}</p>
          ))}
        </div>
      )}
    </form>
  );
}
