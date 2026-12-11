import sharp from "sharp";
import type { ImageKind } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { sniffImageType } from "./company";
import { readOnlyProblem } from "./revision-rules";

/**
 * One picture per record: customer and supplier logos, part pictures, employee photos, machine
 * photos. Uploads (PNG, JPEG or WebP, up to 10 MB, e.g. straight from a phone) are turned the right
 * way up and stored as a small thumbnail and a larger view, both WebP. Anyone in the company can
 * see them; changing one needs the same role as changing the record.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
type Role = AuthContext["role"];

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const THUMB = 240;
const FULL = 1600;

export const IMAGE_KINDS: Record<string, ImageKind> = {
  customers: "CUSTOMER",
  suppliers: "SUPPLIER",
  parts: "PART",
  employees: "EMPLOYEE",
  "work-centers": "WORK_CENTER",
};

const EDITORS: Record<ImageKind, readonly Role[]> = {
  CUSTOMER: ["ADMIN", "OFFICE"],
  SUPPLIER: ["ADMIN", "OFFICE"],
  PART: ["ADMIN", "OFFICE"],
  EMPLOYEE: ["ADMIN"],
  WORK_CENTER: ["ADMIN"],
};

export const canEditImage = (ctx: Pick<AuthContext, "role">, kind: ImageKind) => hasRole(ctx, ...EDITORS[kind]);

/** The record must belong to this company. */
async function checkRecord(ctx: Ctx, kind: ImageKind, recordId: string) {
  const db = tenantDb(ctx.companyId);
  const where = { where: { id: recordId }, select: { id: true } } as const;
  const found =
    kind === "CUSTOMER" ? await db.customer.findFirst(where)
    : kind === "SUPPLIER" ? await db.supplier.findFirst(where)
    : kind === "PART" ? await db.part.findFirst(where)
    : kind === "EMPLOYEE" ? await db.employee.findFirst(where)
    : await db.workCenter.findFirst(where);
  if (!found) throw new UserFacingError("Record not found.");
}

/** An inactive part revision's picture is kept as it was. */
async function checkEditable(ctx: Ctx, kind: ImageKind, recordId: string) {
  await checkRecord(ctx, kind, recordId);
  if (kind !== "PART") return;
  const part = await tenantDb(ctx.companyId).part.findFirst({ where: { id: recordId }, select: { partNumber: true, revision: true, revisionStatus: true } });
  const problem = part && readOnlyProblem(part);
  if (problem) throw new UserFacingError(problem);
}

/** Resizes an upload into the stored thumbnail and view (exported for tests). */
export async function processImage(bytes: Uint8Array) {
  if (bytes.length === 0) throw new UserFacingError("Choose a picture file to upload.");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UserFacingError("That picture is too large. Use one under 10 MB.");
  if (!sniffImageType(bytes)) throw new UserFacingError("Use a PNG, JPEG or WebP picture.");
  try {
    const base = sharp(Buffer.from(bytes), { limitInputPixels: 60_000_000 }).rotate(); // follow the camera's orientation
    const full = await base.clone().resize(FULL, FULL, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    const thumb = await base.clone().resize(THUMB, THUMB, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    return { full: full.data, thumb, width: full.info.width, height: full.info.height };
  } catch {
    throw new UserFacingError("That file couldn't be read as a picture.");
  }
}

export async function setRecordImage(ctx: Ctx, kind: ImageKind, recordId: string, bytes: Uint8Array) {
  requireRole(ctx, ...EDITORS[kind]);
  await checkEditable(ctx, kind, recordId);
  const img = await processImage(bytes);
  const data = { thumb: new Uint8Array(img.thumb), full: new Uint8Array(img.full), width: img.width, height: img.height, byName: ctx.userName };
  const db = tenantDb(ctx.companyId);
  const existing = await db.recordImage.findFirst({ where: { kind, recordId }, select: { id: true } });
  if (existing) await db.recordImage.update({ where: { id: existing.id }, data });
  else await db.recordImage.create({ data: { companyId: ctx.companyId, kind, recordId, ...data } });
}

export async function removeRecordImage(ctx: Ctx, kind: ImageKind, recordId: string) {
  requireRole(ctx, ...EDITORS[kind]);
  await checkEditable(ctx, kind, recordId);
  await tenantDb(ctx.companyId).recordImage.deleteMany({ where: { kind, recordId } });
}

/** The stored picture, for any signed-in member of the company; null when there is none. */
export async function getRecordImage(ctx: Ctx, kind: ImageKind, recordId: string, size: "thumb" | "full") {
  requireRole(ctx, "ADMIN", "OFFICE", "SHOP_FLOOR");
  const img = await tenantDb(ctx.companyId).recordImage.findFirst({
    where: { kind, recordId },
    select: { thumb: size === "thumb", full: size === "full" },
  });
  if (!img) return null;
  return (size === "thumb" ? img.thumb : img.full) as Uint8Array;
}

export type ImageRef = { url: string; thumbUrl: string; width: number; height: number };

/** Picture addresses for records that have one (the address changes when the picture does). */
export async function imagesFor(ctx: Ctx, kind: ImageKind, recordIds: string[]): Promise<Map<string, ImageRef>> {
  if (recordIds.length === 0) return new Map();
  const rows = await tenantDb(ctx.companyId).recordImage.findMany({
    where: { kind, recordId: { in: recordIds } },
    select: { recordId: true, updatedAt: true, width: true, height: true },
  });
  const slug = Object.entries(IMAGE_KINDS).find(([, k]) => k === kind)![0];
  return new Map(
    rows.map((r) => {
      const base = `/api/images/${slug}/${r.recordId}?v=${r.updatedAt.getTime()}`;
      return [r.recordId, { url: `${base}&size=full`, thumbUrl: `${base}&size=thumb`, width: r.width, height: r.height }];
    }),
  );
}

export async function imageFor(ctx: Ctx, kind: ImageKind, recordId: string) {
  return (await imagesFor(ctx, kind, [recordId])).get(recordId) ?? null;
}

/** A new part revision starts with the old revision's picture. */
export async function copyPartImage(ctx: Ctx, fromPartId: string, toPartId: string) {
  const db = tenantDb(ctx.companyId);
  const img = await db.recordImage.findFirst({ where: { kind: "PART", recordId: fromPartId } });
  if (!img) return;
  await db.recordImage.create({
    data: { companyId: ctx.companyId, kind: "PART", recordId: toPartId, thumb: img.thumb, full: img.full, width: img.width, height: img.height, byName: img.byName },
  });
}
