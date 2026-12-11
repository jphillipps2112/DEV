import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField } from "./validation";
import { getValuation, takeInTx } from "./inventory";
import { assertFreeForJobInTx, releaseReservationInTx } from "./job-reserve";
import { identify } from "./time-tracking";
import { badgeFrom, jobByLabel } from "./shop-scan";
import { jobNumberLabel } from "./jobs";
import { formatQty } from "@/lib/quantity";
import { parseScan } from "@/lib/barcodes";

/**
 * Issue material at the scan station (owner 2026-12-11): the operator signs in with badge + PIN, scans the
 * job (or a step) on the traveler, scans the part barcode (or picks the material), scans a lot or bin
 * barcode (or picks a lot; blank = oldest first) and types the quantity. Only material that is on the
 * job's materials list can be issued here; anything else is added by the office first, so the job's
 * plan and cost stay right. The stock move records the operator's name.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role">;
const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const ZERO = new Prisma.Decimal(0);

const qtyField = decimalField("quantity", { places: 4, max: 99_999_999 }).refine((v) => Number(v) > 0, { error: "Quantity must be more than 0." });

/** The job's stocked materials, with what is still to issue. */
export async function issueLookupJob(ctx: Ctx, raw: string) {
  requireRole(ctx, ...CAN_WORK);
  const s = parseScan(raw);
  const label = s.kind === "step" || s.kind === "job" ? s.job : s.kind === "text" ? s.text : null;
  if (!label) throw new UserFacingError("That isn't a job barcode. Scan the job (or a step) on the traveler.");
  const job = await jobByLabel(ctx, label);
  const rows = await tenantDb(ctx.companyId).jobMaterial.findMany({
    where: { jobId: job.id, partId: { not: null } },
    include: { part: { select: { id: true, partNumber: true, revision: true } }, stockMoves: { select: { quantity: true } } },
    orderBy: { sequence: "asc" },
  });
  const materials = rows.map((m) => {
    const needed = m.quantityPer.mul(job.quantity);
    const issued = m.stockMoves.reduce((t, mv) => t.sub(mv.quantity), ZERO);
    const left = Prisma.Decimal.max(needed.sub(issued), 0);
    return {
      id: m.id,
      partId: m.part!.id,
      part: m.part!.revision ? `${m.part!.partNumber} Rev ${m.part!.revision}` : m.part!.partNumber,
      partNumber: m.part!.partNumber,
      revision: m.part!.revision,
      description: m.description,
      unit: m.unit,
      needed: formatQty(needed),
      issued: formatQty(issued),
      reserved: formatQty(m.reserved),
      suggest: left.gt(0) ? formatQty(left) : "",
    };
  });
  return { jobId: job.id, job: jobNumberLabel(job.number, job.subNumber), materials };
}

type Material = Awaited<ReturnType<typeof issueLookupJob>>["materials"][number];

/** Which of the job's materials a scanned part barcode (P*BAR-9*A) or typed part number means. */
export function materialFromScan(job: string, materials: Material[], raw: string) {
  const s = parseScan(raw);
  const byId = materials.find((m) => m.id === raw.trim());
  if (byId) return byId;
  const number = (s.kind === "part" ? s.partNumber : raw.trim()).toUpperCase();
  const matches = materials.filter((m) => m.partNumber.toUpperCase() === number && (s.kind !== "part" || m.revision.toUpperCase() === s.revision.toUpperCase()));
  if (matches.length === 0) {
    const what = s.kind === "part" && s.revision ? `${s.partNumber} Rev ${s.revision}` : s.kind === "part" ? s.partNumber : raw.trim();
    throw new UserFacingError(`${what} isn't on ${job}'s materials. Ask the office to add it to the job first.`);
  }
  return matches[0];
}

/** Lots of a part with stock left, oldest first, for the pick list. */
export async function issueLots(ctx: Ctx, partId: string) {
  requireRole(ctx, ...CAN_WORK);
  const lots = await tenantDb(ctx.companyId).inventoryLot.findMany({
    where: { partId, quantityRemaining: { gt: 0 } },
    orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }],
  });
  return lots.map((l) => ({ id: l.id, lotNumber: l.lotNumber ?? "", bin: l.location ?? "", left: formatQty(l.quantityRemaining) }));
}

/** The lots a scan names: a lot barcode, a bin barcode, a lot picked from the list, or blank (oldest first). */
async function lotsFor(ctx: Ctx, partId: string, raw: string) {
  const text = raw.trim();
  if (!text) return { lots: null, label: "" };
  const db = tenantDb(ctx.companyId);
  const open = { partId, quantityRemaining: { gt: 0 } };
  const order = [{ receivedAt: "asc" as const }, { createdAt: "asc" as const }];
  const picked = await db.inventoryLot.findFirst({ where: { ...open, id: text } });
  if (picked) return { lots: [picked], label: picked.lotNumber ? `lot ${picked.lotNumber}` : "" };
  const s = parseScan(text);
  if (s.kind === "bin") {
    const lots = await db.inventoryLot.findMany({ where: { ...open, location: { equals: s.bin, mode: "insensitive" } }, orderBy: order });
    if (lots.length === 0) throw new UserFacingError(`There is none of this part in bin ${s.bin}.`);
    return { lots, label: `bin ${s.bin}` };
  }
  const lotNumber = s.kind === "lot" ? s.lotNumber : text;
  const lots = await db.inventoryLot.findMany({ where: { ...open, lotNumber: { equals: lotNumber, mode: "insensitive" } }, orderBy: order });
  if (lots.length === 0) throw new UserFacingError(`There is none of this part left in lot ${lotNumber}.`);
  return { lots, label: `lot ${lotNumber}` };
}

const issueSchema = z.object({
  badge: z.string(),
  pin: z.string(),
  jobMaterialId: z.string().min(1),
  lot: z.string().default(""),
  quantity: qtyField,
});

/** Issues material to a job from the scan station. */
export async function issueScanned(ctx: Ctx, input: z.input<typeof issueSchema>) {
  requireRole(ctx, ...CAN_WORK);
  const data = issueSchema.parse(input);
  const employee = await identify(ctx, badgeFrom(data.badge), data.pin);
  const db = tenantDb(ctx.companyId);
  const m = await db.jobMaterial.findFirst({
    where: { id: data.jobMaterialId },
    include: { job: { select: { number: true, subNumber: true, status: true } }, part: { select: { partNumber: true, stockUnit: true } } },
  });
  if (!m || !m.partId || !m.part) throw new UserFacingError("Material not found.");
  if (!["OPEN", "IN_PROGRESS", "COMPLETE"].includes(m.job.status)) throw new UserFacingError("This job is closed.");
  const partId = m.partId;
  const quantity = new Prisma.Decimal(data.quantity);
  const { lots, label } = await lotsFor(ctx, partId, data.lot);
  if (lots) {
    const inThem = lots.reduce((t, l) => t.add(l.quantityRemaining), ZERO);
    if (quantity.gt(inThem)) throw new UserFacingError(`Only ${formatQty(inThem)} ${m.part.stockUnit} left in ${label}.`);
  }
  const method = await getValuation(ctx.companyId);
  // The stock move shows who issued it: the operator, not the login on the shop PC.
  const by = { ...ctx, userName: employee.name };
  const note = "Issued at the scan station";
  await db.$transaction(async (tx) => {
    await assertFreeForJobInTx(tx, ctx.companyId, partId, m.id, quantity, m.unit);
    if (!lots) {
      await takeInTx(tx, by, method, partId, quantity, { kind: "ISSUE", note, jobId: m.jobId, jobMaterialId: m.id });
    } else {
      let left = quantity;
      for (const l of lots) {
        if (left.lte(0)) break;
        const q = Prisma.Decimal.min(left, l.quantityRemaining);
        await takeInTx(tx, by, method, partId, q, { kind: "ISSUE", lotId: l.id, note, jobId: m.jobId, jobMaterialId: m.id });
        left = left.sub(q);
      }
    }
    await releaseReservationInTx(tx, ctx.companyId, m.id, quantity);
  });
  return {
    employeeName: employee.name,
    job: jobNumberLabel(m.job.number, m.job.subNumber),
    text: `${formatQty(quantity)} ${m.unit} of ${m.part.partNumber}${label ? ` from ${label}` : ""}`,
  };
}
