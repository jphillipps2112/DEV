import { z } from "zod";
import { PaymentTerms, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox, nameSchema, optionalEmail, optionalText } from "./validation";

/** Companies the shop buys from. Admin and Office; archived rather than deleted. */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_USE = ["ADMIN", "OFFICE"] as const;

export const supplierSchema = z.object({
  name: nameSchema,
  /** Only when adding a supplier: becomes its first (primary) contact. People are then kept as contacts. */
  contactName: optionalText(100),
  phone: optionalText(40),
  email: optionalEmail,
  website: optionalText(200),
  addressLine1: optionalText(),
  addressLine2: optionalText(),
  city: optionalText(100),
  state: optionalText(100),
  postalCode: optionalText(20),
  country: optionalText(100),
  paymentTerms: z.enum(PaymentTerms, { error: "Choose payment terms." }).default("NET_30"),
  notes: optionalText(2000),
});

export type SupplierInput = z.input<typeof supplierSchema>;

const duplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const DUPLICATE = "A supplier with that name already exists.";

export async function listSuppliers(ctx: Ctx, opts: { search?: string; includeArchived?: boolean } = {}) {
  requireRole(ctx, ...CAN_USE);
  const q = opts.search?.trim();
  return tenantDb(ctx.companyId).supplier.findMany({
    where: {
      ...(opts.includeArchived ? {} : { active: true }),
      ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}),
    },
    orderBy: { name: "asc" },
    take: 500,
    include: { contacts: { where: { isPrimary: true }, take: 1, select: { name: true } } },
  });
}

export async function getSupplier(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const s = await tenantDb(ctx.companyId).supplier.findFirst({
    where: { id },
    include: { contacts: { orderBy: [{ isPrimary: "desc" }, { name: "asc" }] } },
  });
  if (!s) throw new UserFacingError("Supplier not found.");
  return s;
}

export async function createSupplier(ctx: Ctx, input: SupplierInput) {
  requireRole(ctx, ...CAN_USE);
  const { contactName, ...data } = supplierSchema.parse(input);
  try {
    return await tenantDb(ctx.companyId).$transaction(async (tx) => {
      const s = await tx.supplier.create({ data: { ...data, companyId: ctx.companyId } });
      if (contactName) {
        await tx.supplierContact.create({ data: { companyId: ctx.companyId, supplierId: s.id, name: contactName, isPrimary: true } });
      }
      return s;
    });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function updateSupplier(ctx: Ctx, id: string, input: SupplierInput) {
  requireRole(ctx, ...CAN_USE);
  const { contactName, ...data } = supplierSchema.parse(input);
  void contactName; // people are changed in the contacts grid
  await getSupplier(ctx, id);
  try {
    return await tenantDb(ctx.companyId).supplier.update({ where: { id }, data });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function setSupplierActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, ...CAN_USE);
  await getSupplier(ctx, id);
  await tenantDb(ctx.companyId).supplier.update({ where: { id }, data: { active } });
}

// ---------- contacts ----------

export const supplierContactSchema = z.object({
  name: z.string({ error: "Enter the contact's name." }).trim().min(1, { error: "Enter the contact's name." }).max(100),
  title: optionalText(100),
  email: optionalEmail,
  phone: optionalText(40),
  isPrimary: checkbox,
});

export type SupplierContactInput = z.input<typeof supplierContactSchema>;

async function findContact(ctx: Ctx, contactId: string) {
  requireRole(ctx, ...CAN_USE);
  const c = await tenantDb(ctx.companyId).supplierContact.findFirst({ where: { id: contactId } });
  if (!c) throw new UserFacingError("Contact not found.");
  return c;
}

/** Adds a person at the supplier; the first one becomes the primary contact (printed on purchase orders). */
export async function addSupplierContact(ctx: Ctx, supplierId: string, input: SupplierContactInput) {
  const data = supplierContactSchema.parse(input);
  await getSupplier(ctx, supplierId);
  return tenantDb(ctx.companyId).$transaction(async (tx) => {
    const isPrimary = data.isPrimary || (await tx.supplierContact.count({ where: { companyId: ctx.companyId, supplierId } })) === 0;
    if (isPrimary) await tx.supplierContact.updateMany({ where: { companyId: ctx.companyId, supplierId }, data: { isPrimary: false } });
    return tx.supplierContact.create({ data: { ...data, isPrimary, supplierId, companyId: ctx.companyId } });
  });
}

export async function updateSupplierContact(ctx: Ctx, contactId: string, input: SupplierContactInput) {
  const { isPrimary, ...data } = supplierContactSchema.parse(input);
  const existing = await findContact(ctx, contactId);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    if (isPrimary && !existing.isPrimary) {
      await tx.supplierContact.updateMany({ where: { companyId: ctx.companyId, supplierId: existing.supplierId }, data: { isPrimary: false } });
    }
    // the primary contact stays primary until another is made primary
    await tx.supplierContact.update({ where: { companyId: ctx.companyId, id: contactId }, data: { ...data, isPrimary: isPrimary || existing.isPrimary } });
  });
}

/** Makes this the supplier's primary contact (the one printed on purchase orders). */
export async function setPrimarySupplierContact(ctx: Ctx, contactId: string) {
  const existing = await findContact(ctx, contactId);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.supplierContact.updateMany({ where: { companyId: ctx.companyId, supplierId: existing.supplierId }, data: { isPrimary: false } });
    await tx.supplierContact.update({ where: { companyId: ctx.companyId, id: contactId }, data: { isPrimary: true } });
  });
}

/** Deletes a contact; if it was the primary one, the next contact (by name) becomes primary. */
export async function deleteSupplierContact(ctx: Ctx, contactId: string) {
  const existing = await findContact(ctx, contactId);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.supplierContact.delete({ where: { companyId: ctx.companyId, id: contactId } });
    if (existing.isPrimary) {
      const next = await tx.supplierContact.findFirst({ where: { companyId: ctx.companyId, supplierId: existing.supplierId }, orderBy: { name: "asc" } });
      if (next) await tx.supplierContact.update({ where: { companyId: ctx.companyId, id: next.id }, data: { isPrimary: true } });
    }
  });
}

/** The name to print as "Attn:" on a purchase order: the primary contact (or the old single contact). */
export function attentionOf(s: { contactName: string | null; contacts?: { name: string; isPrimary: boolean }[] }) {
  return s.contacts?.find((c) => c.isPrimary)?.name ?? s.contactName ?? null;
}
