import type { ReactNode } from "react";

/**
 * The header card at the top of every record screen (quote, order, job, part, PO, shipment, customer,
 * supplier, work center, employee): number or name, status, buttons, then the record's own fields.
 */
export function RecordHeaderCard({ children }: { children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm" data-testid="record-header">
      {children}
    </section>
  );
}

/** A section under the header card (lines, routing, contacts…): the same heading everywhere, with optional tools on the right. */
export function RecordSection({ title, tools, children, testId }: { title: string; tools?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {tools}
      </div>
      {children}
    </section>
  );
}
