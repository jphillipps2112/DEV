import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { createRevision, partLabel } from "./parts";
import { materialRowsFromPart } from "./quote-materials";
import { quoteNumberLabel } from "./quotes";
import { formatQty } from "@/lib/quantity";

/**
 * Quotes vs the part master (owner 2026-12-11, "Quote copy + send back"). A quote line holds its own copy of the part's
 * routing (in-house steps and outside services) and materials; editing it never changes the part. Here:
 * - `partMasterDiff` lists what a line's copy changed compared with its part as it is now ("differs from part master");
 * - `updatePartFromQuote` (won quotes) makes a new DRAFT revision of the part with the quote's routing and its top-level
 *   materials, for review and "Make active". Materials inside sub-assemblies and typed-in materials aren't sent back
 *   (they belong to other parts, or aren't parts); the diff says so.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_USE = ["ADMIN", "OFFICE"] as const;
const D = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);

export type PartMasterDiff = {
  /** Changes that "Update part master" carries to the new revision. */
  routing: string[];
  materials: string[];
  /** Differences that stay on the quote only. */
  notSentBack: string[];
};

type Step = {
  kind: "WORK_CENTER" | "OUTSIDE";
  workCenterId: string | null;
  workCenter: string;
  description: string;
  setupHours: Prisma.Decimal;
  runMinutesPerPiece: Prisma.Decimal;
  vendor: string;
  costPerPiece: Prisma.Decimal;
  lotCharge: Prisma.Decimal;
};

const stepName = (s: Step) => (s.kind === "OUTSIDE" ? `outside: ${s.description || "service"}` : `${s.workCenter}${s.description ? `: ${s.description}` : ""}`);
const n = (d: Prisma.Decimal) => formatQty(d);

/** Step-by-step (by position) comparison of the part's routing with the quote's. */
export function diffRouting(part: Step[], quote: Step[]): string[] {
  const out: string[] = [];
  const len = Math.max(part.length, quote.length);
  for (let i = 0; i < len; i++) {
    const p = part[i];
    const q = quote[i];
    const no = `Step ${(i + 1) * 10}`;
    if (!p) { out.push(`${no} added: ${stepName(q)}`); continue; }
    if (!q) { out.push(`${no} removed: ${stepName(p)}`); continue; }
    if (p.kind !== q.kind || (p.kind === "WORK_CENTER" && p.workCenterId !== q.workCenterId)) {
      out.push(`${no}: ${stepName(p)} → ${stepName(q)}`);
      continue;
    }
    const changes: string[] = [];
    if ((p.description ?? "") !== (q.description ?? "")) changes.push(`description “${p.description || "—"}” → “${q.description || "—"}”`);
    if (p.kind === "WORK_CENTER") {
      if (!p.setupHours.eq(q.setupHours)) changes.push(`setup ${n(p.setupHours)} → ${n(q.setupHours)} h`);
      if (!p.runMinutesPerPiece.eq(q.runMinutesPerPiece)) changes.push(`run ${n(p.runMinutesPerPiece)} → ${n(q.runMinutesPerPiece)} min/pc`);
    } else {
      if ((p.vendor ?? "") !== (q.vendor ?? "")) changes.push(`vendor “${p.vendor || "—"}” → “${q.vendor || "—"}”`);
      if (!p.costPerPiece.eq(q.costPerPiece)) changes.push(`cost $${n(p.costPerPiece)} → $${n(q.costPerPiece)}/pc`);
      if (!p.lotCharge.eq(q.lotCharge)) changes.push(`lot charge $${n(p.lotCharge)} → $${n(q.lotCharge)}`);
    }
    if (changes.length) out.push(`${no} (${q.kind === "OUTSIDE" ? "outside" : q.workCenter}): ${changes.join(", ")}`);
  }
  return out;
}

type Mat = { partId: string | null; description: string; quantityPer: Prisma.Decimal; unit: string; level: number; forPart: string | null };

/** Compares material rows by part (or typed description) and where they go; quantities are summed per key. */
export function diffMaterials(part: Mat[], quote: Mat[]): PartMasterDiff {
  const key = (m: Mat) => `${m.partId ?? `typed:${m.description.toLowerCase()}`}|${m.level}|${m.forPart ?? ""}`;
  const sum = (rows: Mat[]) => {
    const map = new Map<string, Mat>();
    for (const m of rows) {
      const k = key(m);
      const cur = map.get(k);
      map.set(k, cur ? { ...cur, quantityPer: cur.quantityPer.add(m.quantityPer) } : m);
    }
    return map;
  };
  const p = sum(part);
  const q = sum(quote);
  const out: PartMasterDiff = { routing: [], materials: [], notSentBack: [] };
  const where = (m: Mat) => (m.forPart ? ` (goes into ${m.forPart})` : "");
  const push = (m: Mat, text: string) => {
    if (m.partId === null) out.notSentBack.push(`${text} (typed in, not a part: add it as a part to send it back)`);
    else if (m.level > 1) out.notSentBack.push(`${text}: change ${m.forPart} itself`);
    else out.materials.push(text);
  };
  for (const [k, qm] of q) {
    const pm = p.get(k);
    if (!pm) push(qm, `Added: ${qm.description} ${n(qm.quantityPer)} ${qm.unit} per piece${where(qm)}`);
    else if (!pm.quantityPer.eq(qm.quantityPer)) push(qm, `${qm.description}${where(qm)}: ${n(pm.quantityPer)} → ${n(qm.quantityPer)} ${qm.unit} per piece`);
  }
  for (const [k, pm] of p) if (!q.has(k)) push(pm, `Removed: ${pm.description}${where(pm)}`);
  return out;
}

async function loadLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).quoteLine.findFirst({
    where: { id: lineId },
    include: {
      quote: true,
      part: true,
      operations: { include: { workCenter: { select: { name: true } } } },
      outside: true,
      materials: { orderBy: { sequence: "asc" } },
    },
  });
  if (!line) throw new UserFacingError("Quote line not found.");
  return line;
}

type LoadedLine = Awaited<ReturnType<typeof loadLine>>;

function quoteSteps(line: LoadedLine): Step[] {
  return [
    ...line.operations.map((o) => ({
      seq: o.sequence, at: o.createdAt, kind: "WORK_CENTER" as const, workCenterId: o.workCenterId, workCenter: o.workCenter.name,
      description: o.description ?? "", setupHours: o.setupHours, runMinutesPerPiece: o.runMinutesPerPiece, vendor: "", costPerPiece: D(0), lotCharge: D(0),
    })),
    ...line.outside.map((o) => ({
      seq: o.sequence, at: o.createdAt, kind: "OUTSIDE" as const, workCenterId: null, workCenter: "", description: o.description,
      setupHours: D(0), runMinutesPerPiece: D(0), vendor: o.vendor ?? "", costPerPiece: o.costPerPiece, lotCharge: o.lotCharge,
    })),
  ]
    .sort((a, b) => a.seq - b.seq || a.at.getTime() - b.at.getTime())
    .map(({ seq: _s, at: _a, ...s }) => s);
}

async function partSteps(ctx: Ctx, partId: string): Promise<Step[]> {
  const ops = await tenantDb(ctx.companyId).partOperation.findMany({
    where: { partId },
    include: { workCenter: { select: { name: true } } },
    orderBy: { sequence: "asc" },
  });
  return ops.map((o) => ({
    kind: o.kind, workCenterId: o.workCenterId, workCenter: o.workCenter?.name ?? "", description: o.description ?? "",
    setupHours: o.setupHours, runMinutesPerPiece: o.runMinutesPerPiece, vendor: o.vendor ?? "", costPerPiece: o.costPerPiece, lotCharge: o.lotCharge,
  }));
}

async function diffOf(ctx: Ctx, line: LoadedLine): Promise<PartMasterDiff | null> {
  if (!line.partId) return null;
  const routing = diffRouting(await partSteps(ctx, line.partId), quoteSteps(line));
  // Older lines without their own materials list carry no material changes.
  const mats = line.materialsListed ? diffMaterials(await materialRowsFromPart(ctx, line.partId), line.materials) : { routing: [], materials: [], notSentBack: [] };
  return { routing, materials: mats.materials, notSentBack: mats.notSentBack };
}

/** What a quote line changed compared with its part master as it is now (null for lines with no part). */
export async function partMasterDiff(ctx: Ctx, lineId: string) {
  return diffOf(ctx, await loadLine(ctx, lineId));
}

/** The differences for every line of a quote that has a part, keyed by line id; lines with none are left out. */
export async function partMasterDiffs(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_USE);
  const lines = await tenantDb(ctx.companyId).quoteLine.findMany({ where: { quoteId, partId: { not: null } }, select: { id: true } });
  const out = new Map<string, PartMasterDiff>();
  for (const { id } of lines) {
    const d = await partMasterDiff(ctx, id);
    if (d && (d.routing.length || d.materials.length || d.notSentBack.length)) out.set(id, d);
  }
  return out;
}

/** The next free revision after the part's: B after A, 3 after 2, A after none. */
export async function suggestRevision(ctx: Ctx, partId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id: partId } });
  if (!part) throw new UserFacingError("Part not found.");
  const taken = new Set(
    (await db.part.findMany({ where: { partNumber: { equals: part.partNumber, mode: "insensitive" }, customerId: part.customerId }, select: { revision: true } }))
      .map((p) => p.revision.toUpperCase()),
  );
  const next = (r: string) => {
    if (/^\d+$/.test(r)) return String(Number(r) + 1);
    if (/^[A-Y]$/i.test(r)) return String.fromCharCode(r.toUpperCase().charCodeAt(0) + 1);
    return r ? `${r}-1` : "A";
  };
  let r = next(part.revision);
  for (let i = 0; taken.has(r.toUpperCase()) && i < 50; i++) r = next(r);
  return r;
}

/**
 * "Update part master from this quote" (won quotes): a new draft revision of the line's part with the quote's routing
 * (in-house steps and outside services, in order) and its top-level materials (quantities per piece; components that
 * aren't listed on the quote any more are removed; sub-assemblies stay as they are). Materials linked to a routing
 * step keep the step with the same number when it still exists. Returns the new revision.
 */
export async function updatePartFromQuote(ctx: Ctx, lineId: string, input: { revision: string; note?: string }) {
  const line = await loadLine(ctx, lineId);
  if (line.quote.status !== "WON") throw new UserFacingError("Win the quote first: only a won quote can update the part master.");
  if (!line.partId || !line.part) throw new UserFacingError("This line isn't a part from the part master.");
  if (line.sentToPartId) {
    const sent = await tenantDb(ctx.companyId).part.findFirst({ where: { id: line.sentToPartId } });
    if (sent) throw new UserFacingError(`Already sent to the part master as ${partLabel(sent)}.`);
  }
  const diff = await diffOf(ctx, line);
  if (!diff || (diff.routing.length === 0 && diff.materials.length === 0)) throw new UserFacingError("Nothing on this line differs from the part master.");
  const revision = input.revision.trim();
  if (!revision) throw new UserFacingError("Enter the new revision.");
  const note = input.note?.trim() || `From quote ${quoteNumberLabel(line.quote.number)}`;
  const created = await createRevision(ctx, line.partId, revision, note);

  const steps = quoteSteps(line);
  const topRows = line.materialsListed ? line.materials.filter((m) => m.level === 1 && m.partId) : null;
  const db = tenantDb(ctx.companyId);
  const listedBefore = topRows ? new Set((await materialRowsFromPart(ctx, created.id)).filter((m) => m.level === 1).map((m) => m.partId)) : new Set<string | null>();
  await db.$transaction(async (tx) => {
    const c = ctx.companyId;
    // Routing: the quote's steps replace the copy; material links follow the step number.
    const oldOps = await tx.partOperation.findMany({ where: { companyId: c, partId: created.id }, select: { id: true, sequence: true } });
    const seqOf = new Map(oldOps.map((o) => [o.id, o.sequence]));
    const lines = await tx.bomLine.findMany({ where: { companyId: c, parentPartId: created.id } });
    await tx.bomLine.updateMany({ where: { companyId: c, parentPartId: created.id }, data: { operationId: null } });
    await tx.partOperation.deleteMany({ where: { companyId: c, partId: created.id } });
    const newOpAt = new Map<number, string>();
    for (const [i, s] of steps.entries()) {
      const sequence = (i + 1) * 10;
      const op = await tx.partOperation.create({
        data: {
          companyId: c, partId: created.id, sequence, kind: s.kind, workCenterId: s.workCenterId, vendor: s.vendor || null,
          description: s.description || null, setupHours: s.setupHours, runMinutesPerPiece: s.runMinutesPerPiece,
          costPerPiece: s.costPerPiece, lotCharge: s.lotCharge,
        },
      });
      newOpAt.set(sequence, op.id);
    }
    for (const l of lines) {
      const seq = l.operationId ? seqOf.get(l.operationId) : undefined;
      const opId = seq !== undefined ? newOpAt.get(seq) : undefined;
      if (opId) await tx.bomLine.update({ where: { id: l.id }, data: { operationId: opId } });
    }
    if (!topRows) return;
    // Materials: the quote's top-level parts, quantities summed per part.
    const want = new Map<string, Prisma.Decimal>();
    for (const m of topRows) want.set(m.partId!, (want.get(m.partId!) ?? D(0)).add(m.quantityPer));
    let sequence = lines.reduce((s, l) => Math.max(s, l.sequence), 0);
    for (const [componentPartId, quantityPer] of want) {
      if (componentPartId === created.id || componentPartId === line.partId) continue; // never a part inside itself
      const existing = lines.find((l) => l.componentPartId === componentPartId);
      if (existing) await tx.bomLine.update({ where: { id: existing.id }, data: { quantityPer } });
      else {
        sequence += 10;
        await tx.bomLine.create({ data: { companyId: c, parentPartId: created.id, componentPartId, sequence, quantityPer } });
      }
    }
    // Listed (bottom-level) components the quote dropped; sub-assemblies (opened up on the quote) stay.
    for (const l of lines) {
      if (listedBefore.has(l.componentPartId) && !want.has(l.componentPartId)) await tx.bomLine.delete({ where: { id: l.id } });
    }
    await tx.quoteLine.update({ where: { id: line.id }, data: { sentToPartId: created.id } });
  });
  if (!topRows) await db.quoteLine.update({ where: { id: line.id }, data: { sentToPartId: created.id } });
  return { id: created.id, label: partLabel(created) };
}

export type PartMasterStatus = {
  diff: PartMasterDiff | null;
  /** The draft revision this line was sent to, with its status now. */
  sent: { id: string; label: string; status: string } | null;
  /** For won quotes not yet sent: the revision to suggest. */
  suggestedRevision: string | null;
};

/** Per quote line (with a part): what differs, where it was sent, and the revision to suggest. Lines with nothing to show are left out. */
export async function partMasterStatus(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const quote = await db.quote.findFirst({ where: { id: quoteId }, select: { status: true } });
  const diffs = await partMasterDiffs(ctx, quoteId);
  const lines = await db.quoteLine.findMany({ where: { quoteId, partId: { not: null } }, select: { id: true, partId: true, sentToPartId: true } });
  const sentIds = lines.flatMap((l) => (l.sentToPartId ? [l.sentToPartId] : []));
  const sentParts = new Map((await db.part.findMany({ where: { id: { in: sentIds } } })).map((p) => [p.id, p]));
  const out: Record<string, PartMasterStatus> = {};
  for (const l of lines) {
    const diff = diffs.get(l.id) ?? null;
    const sp = l.sentToPartId ? sentParts.get(l.sentToPartId) : undefined;
    const sent = sp ? { id: sp.id, label: partLabel(sp), status: sp.revisionStatus } : null;
    if (!diff && !sent) continue;
    const canSend = quote?.status === "WON" && !sent && !!diff && (diff.routing.length > 0 || diff.materials.length > 0);
    out[l.id] = { diff, sent, suggestedRevision: canSend ? await suggestRevision(ctx, l.partId!) : null };
  }
  return out;
}
