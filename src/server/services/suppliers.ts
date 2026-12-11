import { z } from "zod";
import { PaymentTerms, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { nameSchema, optionalEmail, optionalText } from "./validation";

/** Companies the shop buys from. Admin and Office; archived rather than deleted. */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_USE = ["ADMIN", "OFFICE"] as const;

export const supplierSchema = z.object({
  name: nameSchema,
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
  });
}

export async function getSupplier(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const s = await tenantDb(ctx.companyId).supplier.findFirst({ where: { id } });
  if (!s) throw new UserFacingError("Supplier not found.");
  return s;
}

export async function createSupplier(ctx: Ctx, input: SupplierInput) {
  requireRole(ctx, ...CAN_USE);
  const data = supplierSchema.parse(input);
  try {
    return await tenantDb(ctx.companyId).supplier.create({ data: { ...data, companyId: ctx.companyId } });
  } catch (e) {
    if (duplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function updateSupplier(ctx: Ctx, id: string, input: SupplierInput) {
  requireRole(ctx, ...CAN_USE);
  const data = supplierSchema.parse(input);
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
