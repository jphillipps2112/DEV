import type { ReactNode } from "react";
import { JumpBar } from "./jump-bar";

const slug = (t: string) => `sec-${t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

/**
 * The header card at the top of every record screen (quote, order, job, part, PO, shipment, customer,
 * supplier, work center, employee): number or name, status, buttons, then the record's own fields.
 */
export function RecordHeaderCard({ children, jumpBar = true }: { children: ReactNode; jumpBar?: boolean }) {
  return (
    <>
      <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm" data-testid="record-header">
        {children}
      </section>
      {jumpBar && <JumpBar />}
    </>
  );
}

/**
 * A section under the header card (lines, routing, contacts…): the same heading everywhere, with optional tools on the
 * right. `card` puts the content in a white box, for sections that hold a form rather than a grid; `hint` is a line
 * under the heading.
 */
export function RecordSection({
  title, tools, children, testId, card = false, hint, jump,
}: {
  title: string;
  tools?: ReactNode;
  children: ReactNode;
  testId?: string;
  card?: boolean;
  hint?: ReactNode;
  /** The name in the jump bar (defaults to the title); false leaves the section out. */
  jump?: string | false;
}) {
  const jumpTitle = jump === false ? undefined : (jump ?? title);
  return (
    <section className="scroll-mt-14 space-y-2" data-testid={testId} id={jumpTitle ? slug(jumpTitle) : undefined} data-jump={jumpTitle}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {hint && <p className="text-sm text-steel">{hint}</p>}
        </div>
        {tools}
      </div>
      {card ? <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">{children}</div> : children}
    </section>
  );
}
