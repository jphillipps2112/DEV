import Link from "next/link";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { getPart, partLabel, PART_TYPE_LABELS } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { formatQty } from "@/lib/quantity";
import { PartStructure } from "./part-structure";
import { PartStock } from "../../inventory/part-stock";
import { getQuote, quoteNumberLabel } from "@/server/services/quotes";
import { ActionButton } from "@/components/action-button";
import { addPartToQuoteAction } from "../../quotes/actions";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { PartForm, RevisionForm } from "../part-form";
import { createRevisionAction, setPartActiveAction, updatePartAction } from "../actions";

export const metadata = { title: "Part — WorkingMan ERP" };

const dec = (v: { toString(): string } | null) => (v === null ? null : formatQty(v));

/** Shown when the part was started from a quote or a new job: the way back. */
async function NextStep({
  auth, part, quoteId, jobCustomerId,
}: {
  auth: Awaited<ReturnType<typeof requireAuth>>;
  part: { id: string; type: string; active: boolean; partNumber: string; revision: string };
  quoteId?: string;
  jobCustomerId?: string;
}) {
  if (part.type !== "MANUFACTURED" || !part.active) return null;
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
            : `Set up the routing and bill of materials below, then add ${partLabel(part)} to ${quoteNumberLabel(quote.number)}. Its routing and material cost are copied in.`}
        </p>
        {already ? (
          <Link href={`/quotes/${quote.id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm text-charcoal hover:bg-safety-dark">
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
        <Link href={`/jobs/new?${q}`} className="rounded-md bg-safety px-3 py-1.5 text-sm text-charcoal hover:bg-safety-dark">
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
  searchParams: Promise<{ quote?: string; job?: string }>;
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
  const { quote: quoteId, job: jobCustomerId } = await searchParams;
  const picture = await imageFor(auth, "PART", id);

  return (
    <div className="max-w-5xl space-y-6">
      <Link href="/parts" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Parts</Link>
      <PageHeader
        title={partLabel(part)}
        picture={<RecordPicture image={picture} alt={`${partLabel(part)} picture`} edit={canEditImage(auth, "PART") ? { kind: "parts", recordId: id, path: `/parts/${id}` } : undefined} />}
        actions={
          <form action={setPartActiveAction.bind(null, id, !part.active)}>
            {!part.active && <span className="mr-3"><Badge tone="amber">Archived</Badge></span>}
            <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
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
      </p>
      <NextStep auth={auth} part={part} quoteId={quoteId} jobCustomerId={jobCustomerId} />
      {part.otherRevisions.length > 0 && (
        <p className="text-sm text-slate-700">
          Other revisions:{" "}
          {part.otherRevisions.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ", "}
              <Link href={`/parts/${r.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{r.revision || "(none)"}</Link>
              {!r.active && " (archived)"}
            </span>
          ))}
        </p>
      )}
      <section className="max-w-2xl rounded-lg border border-slate-200 bg-white p-5">
        <PartForm
          action={updatePartAction.bind(null, id)}
          customers={customers.map((c) => ({ id: c.id, name: c.name }))}
          values={{
            type: part.type,
            customerId: part.customerId,
            partNumber: part.partNumber,
            revision: part.revision,
            description: part.description,
            material: part.material,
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
      </section>
      <div className="max-w-2xl"><RevisionForm action={createRevisionAction.bind(null, id)} /></div>
      <PartStructure auth={auth} part={part} />
      <PartStock auth={auth} part={part} />
    </div>
  );
}
