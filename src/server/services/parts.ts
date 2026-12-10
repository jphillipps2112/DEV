import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { optionalText } from "./validation";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

const CAN_USE = ["ADMIN", "OFFICE"] as const;

export const partSchema = z.object({
  customerId: z.string({ error: "Choose a customer." }).min(1, { error: "Choose a customer." }),
  partNumber: z
    .string()
    .trim()
    .min(1, { error: "Part number is required." })
    .max(60, { error: "Part number is too long." }),
  revision: z
    .string()
    .trim()
    .max(20, { error: "Revision is too long." })
    .optional()
    .transform((v) => v ?? ""),
  description: z
    .string()
    .trim()
    .min(1, { error: "Description is required." })
    .max(500, { error: "Description is too long." }),
  material: optionalText(200),
  notes: optionalText(2000),
});

export type PartInput = z.input<typeof partSchema>;

/** "123-45" + "B" -> "123-45 Rev B"; blank revision shows just the number. */
export function partLabel(p: { partNumber: string; revision: string }) {
  return p.revision ? `${p.partNumber} Rev ${p.revision}` : p.partNumber;
}

const DUPLICATE = "This customer already has that part number and revision.";

async function assertCustomer(ctx: Ctx, customerId: string) {
  const c = await tenantDb(ctx.companyId).customer.findFirst({ where: { id: customerId } });
  if (!c) throw new UserFacingError("Customer not found.");
  return c;
}

/** Part numbers are compared ignoring upper/lower case, so "ab-1" and "AB-1" are the same part. */
async function assertUnique(ctx: Ctx, data: z.output<typeof partSchema>, exceptId?: string) {
  const clash = await tenantDb(ctx.companyId).part.findFirst({
    where: {
      customerId: data.customerId,
      partNumber: { equals: data.partNumber, mode: "insensitive" },
      revision: { equals: data.revision, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
  if (clash) throw new UserFacingError(DUPLICATE);
}

function isDuplicate(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function listParts(
  ctx: Ctx,
  opts: { search?: string; customerId?: string; includeArchived?: boolean } = {},
) {
  requireRole(ctx, ...CAN_USE);
  const q = opts.search?.trim();
  return tenantDb(ctx.companyId).part.findMany({
    where: {
      ...(opts.includeArchived ? {} : { active: true }),
      ...(opts.customerId ? { customerId: opts.customerId } : {}),
      ...(q
        ? {
            OR: [
              { partNumber: { contains: q, mode: "insensitive" as const } },
              { description: { contains: q, mode: "insensitive" as const } },
              { customer: { name: { contains: q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    },
    include: { customer: { select: { id: true, name: true } } },
    orderBy: [{ partNumber: "asc" }, { revision: "asc" }],
    take: 500,
  });
}

export async function getPart(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await tenantDb(ctx.companyId).part.findFirst({
    where: { id },
    include: { customer: { select: { id: true, name: true } } },
  });
  if (!part) throw new UserFacingError("Part not found.");
  const otherRevisions = await tenantDb(ctx.companyId).part.findMany({
    where: { customerId: part.customerId, partNumber: part.partNumber, id: { not: part.id } },
    select: { id: true, revision: true, active: true },
    orderBy: { revision: "asc" },
  });
  return { ...part, otherRevisions };
}

export async function createPart(ctx: Ctx, input: PartInput) {
  requireRole(ctx, ...CAN_USE);
  const data = partSchema.parse(input);
  const customer = await assertCustomer(ctx, data.customerId);
  if (!customer.active) throw new UserFacingError("That customer is archived. Restore it first.");
  await assertUnique(ctx, data);
  try {
    return await tenantDb(ctx.companyId).part.create({ data: { ...data, companyId: ctx.companyId } });
  } catch (e) {
    if (isDuplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

export async function updatePart(ctx: Ctx, id: string, input: PartInput) {
  requireRole(ctx, ...CAN_USE);
  const data = partSchema.parse(input);
  await getPart(ctx, id);
  await assertCustomer(ctx, data.customerId);
  await assertUnique(ctx, data, id);
  try {
    return await tenantDb(ctx.companyId).part.update({ where: { id }, data });
  } catch (e) {
    if (isDuplicate(e)) throw new UserFacingError(DUPLICATE);
    throw e;
  }
}

/**
 * Starts a new revision: copies the part's details under a new revision letter.
 * The old revision stays as it was (archive it if it should no longer be quoted).
 */
export async function createRevision(ctx: Ctx, id: string, revision: string) {
  requireRole(ctx, ...CAN_USE);
  const part = await getPart(ctx, id);
  return createPart(ctx, {
    customerId: part.customerId,
    partNumber: part.partNumber,
    revision,
    description: part.description,
    material: part.material ?? undefined,
    notes: part.notes ?? undefined,
  });
}

export async function setPartActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, ...CAN_USE);
  await getPart(ctx, id);
  await tenantDb(ctx.companyId).part.update({ where: { id }, data: { active } });
}
