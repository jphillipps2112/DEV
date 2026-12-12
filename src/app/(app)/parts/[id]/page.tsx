import Link from "next/link";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { listProductClasses } from "@/server/services/product-classes";
import { getPart, partLabel, PART_TYPE_LABELS } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { formatQty } from "@/lib/quantity";
import { PartStructure } from "./part-structure";
import { getPartStructure } from "@/server/services/bom";
import { PartStock } from "../../inventory/part-stock";
import { getQuote, quoteNumberLabel } from "@/server/services/quotes";
import { ActionButton } from "@/components/action-button";
import { addPartToQuoteAction } from "../../quotes/actions";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { PartForm, RevisionForm } from "../part-form";
import { activateRevisionAction, createRevisionAction, setPartActiveAction, updatePartAction } from "../actions";
import { MakeActiveButton } from "./revision-controls";
import { PartCreateButtons } from "./part-create-buttons";
import { REVISION_STATUS_LABELS } from "@/server/services/revision-rules";

export const metadata = { title: "Part — WorkingMan ERP" };

const day = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).format(d);

const STATUS_STYLE = {
  DRAFT: "bg-sky-100 text-sky-900",
  ACTIVE: "bg-green-100 text-green-900",
  INACTIVE: "bg-slate-200 text-slate-700",
} as const;

function StatusBadge({ status }: { status: keyof typeof STATUS_STYLE }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status]}`} data-testid="revision-status">
      {REVISION_STATUS_LABELS[status]}
    </span>
  );
}

const dec = (v: { toString(): string } | null) => (v === null ? null : formatQty(v));

/** Shown when the part was started from a quote or a new job: the way back. */
async function NextStep({
  auth, part, quoteId, jobCustomerId,
}: {
  auth: Awaited<ReturnType<typeof requireAuth>>;
  part: { id: string; type: string; active: boolean; partNumber: string; revision: string; revisionStatus: string };
  quoteId?: string;
  jobCustomerId?: string;
}) {
  if (part.type !== "MANUFACTURED" || !part.active || part.revisionStatus !== "ACTIVE") return null;
  const box = "flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-safety bg-safety/10 p-4";
  if (quoteId) {
    const quote = await getQuote(auth, quoteId).catch(() => null);
    if (!quote || quote.status !== "DRAFT") return null;
    const already = quote.lines.some((l) => l.part.id === part.id);
    return (
      <div className={box} data-testid="next-step">
        <p className="text-sm">
          {already
            ? `${partLabel(part)} is on ${quoteNumberLabel(quote.number)}.`
            : `Set up the routing and bill of materials below, then add ${partLabel(part)} to ${quoteNumberLabel(quote.number)}. Its routing and materials are copied in.`}
        </p>
        {already ? (
          <Link href={`/quotes/${quote.id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
            Back to {quoteNumberLabel(quote.number)}
          </Link>
        ) : (
          <ActionButton action={addPartToQuoteAction.bind(null, quote.id, part.id)} tone="primary">
            Add to {quoteNumberLabel(quote.number)}
          </ActionButton>
        )}
      </div>
    );
  }
  if (jobCustomerId !== undefined) {
    const q = new URLSearchParams({ part: part.id });
    if (jobCustomerId) q.set("customer", jobCustomerId);
    return (
      <div className={box} data-testid="next-step">
        <p className="text-sm">Set up the routing and bill of materials below, then start the job. The routing is copied in as the job’s steps.</p>
        <Link href={`/jobs/new?${q}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
          Start a job for this part
        </Link>
      </div>
    );
  }
  return null;
}

export default async function PartPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ quote?: string; job?: string; make?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let part;
  try {
    part = await getPart(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) {
      return (
        <p>
          Part not found. <Link href="/parts" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Back to parts</Link>
        </p>
      );
    }
    throw e;
  }
  const customers = await listCustomers(auth, { includeArchived: true });
  const productClasses = (await listProductClasses(auth, { includeInactive: true })).filter(
    (c) => c.active || c.id === part.productClassId,
  );
  const { quote: quoteId, job: jobCustomerId, make } = await searchParams;
  const picture = await imageFor(auth, "PART", id);
  // A "manufactured" part with no routing or BOM that goes into other parts is usually bought in
  // (bar stock, hardware) and left on the default type.
  const shape = await getPartStructure(auth, id);
  const looksBought = part.type === "MANUFACTURED" && shape.operations.length === 0 && shape.bomLines.length === 0 && shape.usedIn.length > 0;

  return (
    <div className="space-y-6">
      <Link href="/parts" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Parts</Link>
      {/* Header: the part's own details */}
      <RecordHeaderCard>
        <PageHeader
          title={partLabel(part)}
          picture={<RecordPicture image={picture} alt={`${partLabel(part)} picture`} edit={canEditImage(auth, "PART") ? { kind: "parts", recordId: id, path: `/parts/${id}` } : undefined} />}
          actions={
            <form action={setPartActiveAction.bind(null, id, !part.active)} className="flex flex-wrap items-center justify-end gap-2">
              <StatusBadge status={part.revisionStatus} />
              {!part.active && <Badge tone="amber">Archived</Badge>}
                    <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
                {part.active ? "Archive" : "Restore"}
              </button>
            </form>
          }
        />
        <p className="text-slate-600">
          {PART_TYPE_LABELS[part.type]} part ·{" "}
          {part.customer ? (
            <>
              Customer:{" "}
              <Link href={`/customers/${part.customer.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{part.customer.name}</Link>
            </>
          ) : part.type === "PURCHASED" ? (
            "Bought in"
          ) : (
            "Shop part (no customer)"
          )}
          {part.productClass && (
            <>
              {" · "}Product class:{" "}
              <Link href={`/parts?class=${part.productClass.id}`} data-testid="part-class" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">
                {part.productClass.name}
              </Link>
            </>
          )}
        </p>
        <PartCreateButtons part={part} hasRouting={shape.operations.length > 0} />
        {looksBought && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="looks-bought">
            This part is set as <strong>Manufactured</strong> but has no routing or bill of materials of its own. If it is bought in
            (bar stock, sheet, hardware), change the part type below to <strong>Purchased</strong> and give it a cost, so quotes and
            jobs cost it as material. Until then quotes list it as a material with no cost.
          </p>
        )}
        <NextStep auth={auth} part={part} quoteId={quoteId} jobCustomerId={jobCustomerId} />
        {part.revisionStatus === "INACTIVE" && (
          <div className="rounded-lg border-2 border-slate-300 bg-slate-100 p-4 text-sm" data-testid="read-only-banner">
            <p className="font-medium">{partLabel(part)} is inactive and kept for history; it can’t be changed.</p>
            <p className="mt-1">
              {part.activeRevision ? (
                <>
                  <Link href={`/parts/${part.activeRevision.id}`} className="underline">{partLabel({ partNumber: part.partNumber, revision: part.activeRevision.revision })}</Link>{" "}
                  is the active revision. Quotes, orders and jobs already made with this revision keep it.
                </>
              ) : (
                "No revision of this part number is active."
              )}
            </p>
          </div>
        )}
        {part.revisionStatus === "DRAFT" && (
          <div className="space-y-2 rounded-lg border-2 border-sky-300 bg-sky-50 p-4 text-sm" data-testid="draft-banner">
            <p>
              <strong>Draft revision.</strong> Make the changes it needs (details, routing, bill of materials, picture), then make it
              active. It can’t go on quotes, sales orders or jobs until then
              {part.activeRevision ? <>; {partLabel({ partNumber: part.partNumber, revision: part.activeRevision.revision })} stays in use</> : null}.
            </p>
          </div>
        )}
        <MakeActiveButton action={activateRevisionAction.bind(null, id)} show={part.revisionStatus === "DRAFT" && part.active} />
      </RecordHeaderCard>
      <RecordSection title="Details" testId="part-details" card>
          <fieldset disabled={part.revisionStatus === "INACTIVE"} className="max-w-3xl disabled:opacity-70">
          <PartForm
            action={updatePartAction.bind(null, id)}
            customers={customers.map((c) => ({ id: c.id, name: c.name }))}
            productClasses={productClasses}
            values={{
              type: part.type,
              customerId: part.customerId,
              partNumber: part.partNumber,
              revision: part.revision,
              description: part.description,
              productClassId: part.productClassId,
              notes: part.notes,
              stockUnit: part.stockUnit,
              buyUnit: part.buyUnit,
              buyToStockFactor: dec(part.buyToStockFactor),
              minOrderQty: dec(part.minOrderQty),
              makeLotQty: dec(part.makeLotQty),
              reorderPoint: dec(part.reorderPoint),
              issueMethod: part.issueMethod,
              unitCost: dec(part.unitCost),
            }}
            submitLabel="Save changes"
          />
          </fieldset>
      </RecordSection>
      <section className="scroll-mt-14 space-y-3" data-testid="part-revisions" id="sec-revisions" data-jump="Revisions">
        <h2 className="text-lg font-semibold">Revisions</h2>
        <p className="text-sm text-steel">
          One revision is active at a time: it’s the one new quotes, sales orders and jobs use. Inactive revisions are kept,
          read-only, for the work already made with them.
        </p>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Revision</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Created</th>
                <th className="px-4 py-2 font-medium">Made active</th>
                <th className="px-4 py-2 font-medium">What changed</th>
                <th className="px-4 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {part.revisions.map((r) => (
                <tr key={r.id} className={`border-t border-slate-100 align-top ${r.id === id ? "bg-safety/10" : ""}`} data-testid="revision-row">
                  <td className="px-4 py-2">
                    {r.id === id ? (
                      <strong>{r.revision || "(none)"}</strong>
                    ) : (
                      <Link href={`/parts/${r.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{r.revision || "(none)"}</Link>
                    )}
                    {!r.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                  </td>
                  <td className="px-4 py-2"><StatusBadge status={r.revisionStatus} /></td>
                  <td className="px-4 py-2 tabular-nums">{day(r.createdAt, auth.timeZone)}</td>
                  <td className="px-4 py-2">
                    {r.activatedAt ? `${day(r.activatedAt, auth.timeZone)}${r.activatedByName ? ` · ${r.activatedByName}` : ""}` : "—"}
                  </td>
                  <td className="px-4 py-2 whitespace-pre-line">{r.revisionNote ?? "—"}</td>
                  <td className="px-4 py-2 text-right">
                    <MakeActiveButton
                      action={activateRevisionAction.bind(null, r.id)}
                      label="Make active again"
                      show={r.revisionStatus === "INACTIVE" && r.active}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="max-w-2xl"><RevisionForm action={createRevisionAction.bind(null, id)} /></div>
      </section>
      <PartStructure auth={auth} part={part} makeOpen={make === "1"} />
      <PartStock auth={auth} part={part} />
    </div>
  );
}
