"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "./form";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** A one-button form (remove, status change) that shows its own error. */
export function ActionButton({
  action, children, confirmText, tone = "plain",
}: { action: Action; children: ReactNode; confirmText?: string; tone?: "plain" | "danger" | "primary" }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const cls = {
    plain: "border border-slate-300 bg-white hover:bg-slate-100",
    danger: "text-red-700 hover:bg-red-50",
    primary: "bg-safety font-medium text-charcoal hover:bg-safety-dark",
  }[tone];
  return (
    <form
      action={formAction}
      onSubmit={(e) => { if (confirmText && !confirm(confirmText)) e.preventDefault(); }}
      className="inline-block"
    >
      <button disabled={pending} className={`rounded-md px-3 py-1.5 text-sm disabled:opacity-60 ${cls}`}>{children}</button>
      {state?.error && <p role="alert" className="mt-1 text-sm text-red-700">{state.error}</p>}
    </form>
  );
}

