import { z } from "zod";
import { Prisma, Role } from "@/generated/prisma/client";
import { db } from "../db/client";
import { tenantDb } from "../db/tenant";
import { hashPassword } from "../auth/password";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { emailSchema, nameSchema, passwordSchema } from "./validation";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

const roleSchema = z.enum(Role, { error: "Choose a role." });

export async function listMembers(ctx: Ctx) {
  requireRole(ctx, "ADMIN");
  const rows = await tenantDb(ctx.companyId).membership.findMany({
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((m) => ({
    id: m.id,
    role: m.role,
    userId: m.user.id,
    name: m.user.name,
    email: m.user.email,
    isYou: m.user.id === ctx.userId,
  }));
}

export const addMemberSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  role: roleSchema,
  password: passwordSchema,
});

/**
 * Adds a new person to the admin's company with a starting password the admin
 * shares with them. (Email invitations come once an email service is chosen.)
 */
export async function addMember(ctx: Ctx, input: z.infer<typeof addMemberSchema>) {
  requireRole(ctx, "ADMIN");
  const data = addMemberSchema.parse(input);
  const passwordHash = await hashPassword(data.password);
  try {
    // Platform client because a User is created too; companyId comes only from ctx.
    return await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: data.email, name: data.name, passwordHash },
      });
      return tx.membership.create({
        data: { companyId: ctx.companyId, userId: user.id, role: data.role },
      });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new UserFacingError("Someone with that email already has an account.");
    }
    throw e;
  }
}

async function adminCount(companyId: string) {
  return tenantDb(companyId).membership.count({ where: { role: "ADMIN" } });
}

async function findMemberOrFail(companyId: string, membershipId: string) {
  const m = await tenantDb(companyId).membership.findFirst({ where: { id: membershipId } });
  if (!m) throw new UserFacingError("That user was not found.");
  return m;
}

export async function changeRole(ctx: Ctx, membershipId: string, role: Role) {
  requireRole(ctx, "ADMIN");
  const newRole = roleSchema.parse(role);
  const m = await findMemberOrFail(ctx.companyId, membershipId);
  if (m.role === "ADMIN" && newRole !== "ADMIN" && (await adminCount(ctx.companyId)) <= 1) {
    throw new UserFacingError("Your company needs at least one Admin.");
  }
  await tenantDb(ctx.companyId).membership.update({
    where: { id: m.id },
    data: { role: newRole },
  });
}

export async function removeMember(ctx: Ctx, membershipId: string) {
  requireRole(ctx, "ADMIN");
  const m = await findMemberOrFail(ctx.companyId, membershipId);
  if (m.userId === ctx.userId) {
    throw new UserFacingError("You can't remove yourself.");
  }
  if (m.role === "ADMIN" && (await adminCount(ctx.companyId)) <= 1) {
    throw new UserFacingError("Your company needs at least one Admin.");
  }
  const t = tenantDb(ctx.companyId);
  // Their employee record (if any) stays; it just loses its login.
  await t.$transaction(async (tx) => {
    await tx.employee.updateMany({ where: { companyId: ctx.companyId, membershipId: m.id }, data: { membershipId: null } });
    await tx.membership.delete({ where: { id: m.id, companyId: ctx.companyId } });
  });
  // Sign the removed person out of this company.
  await db.session.deleteMany({ where: { userId: m.userId, companyId: ctx.companyId } });
}
