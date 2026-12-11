"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SubmitButton, type FormState } from "@/components/form";
import { WEEKDAYS, WEEKDAY_LABELS, type Week } from "@/server/services/calendar-math";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Hours available on each day of the week. */
export function WeekForm({ action, week, submitLabel, readOnly }: { action: Action; week: Week; submitLabel: string; readOnly?: boolean }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" data-testid="week-form">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <fieldset disabled={readOnly} className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {WEEKDAYS.map((d) => (
          <Field
            key={d}
            label={WEEKDAY_LABELS[d]}
            name={d}
            inputMode="decimal"
            defaultValue={week[d]}
            error={state?.fields?.[d]}
          />
        ))}
      </fieldset>
      <p className="text-sm text-slate-600">Hours available that day (0 = closed). Up to 24, e.g. 7.5 or 16 for two shifts.</p>
      {!readOnly && <div className="max-w-xs"><SubmitButton pending={pending}>{submitLabel}</SubmitButton></div>}
    </form>
  );
}

/** A date or a range of dates with different hours (holiday, shutdown, maintenance, extra day). */
export function DayChangeForm({ action, submitLabel, notePlaceholder }: { action: Action; submitLabel: string; notePlaceholder: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} key={state?.ok} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" data-testid="day-form">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Date" name="from" type="date" required error={state?.fields?.from} />
        <Field label="Through (optional)" name="to" type="date" error={state?.fields?.to} />
        <Field label="Hours available" name="hours" inputMode="decimal" defaultValue="0" error={state?.fields?.hours} />
        <Field label="Note" name="note" placeholder={notePlaceholder} error={state?.fields?.note} />
      </div>
      <p className="text-sm text-slate-600">0 hours = closed. Fill in “Through” to set several days at once (up to 62).</p>
      <div className="max-w-xs"><SubmitButton pending={pending}>{submitLabel}</SubmitButton></div>
    </form>
  );
}
