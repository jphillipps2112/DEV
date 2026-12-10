import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "../db/client";
import { getDummyHash, hashPassword, verifyPassword } from "../auth/password";
import { UserFacingError } from "./errors";
import { emailSchema, nameSchema, passwordSchema } from "./validation";

// Account-level operations. These create users and companies, so they use the
// platform client and set companyId explicitly. Keep this file small and tested.

export const signUpSchema = z.object({
  companyName: nameSchema,
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export type SignUpInput = z.infer<typeof signUpSchema>;

/** Creates a new company with its first user as Admin. */
export async function signUp(input: SignUpInput) {
  const data = signUpSchema.parse(input);
  const passwordHash = await hashPassword(data.password);
  try {
    return await db.$transaction(async (tx) => {
      const company = await tx.company.create({ data: { name: data.companyName } });
      const user = await tx.user.create({
        data: { email: data.email, name: data.name, passwordHash },
      });
      await tx.membership.create({
        data: { companyId: company.id, userId: user.id, role: "ADMIN" },
      });
      return { companyId: company.id, userId: user.id };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new UserFacingError("An account with that email already exists. Try logging in.");
    }
    throw e;
  }
}

export const logInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, { error: "Enter your password." }),
});

/**
 * Checks email and password. Returns the user and the company to sign in to,
 * or null. (Users in several companies get their oldest membership for now;
 * a company switcher comes later.)
 */
export async function verifyLogin(input: z.infer<typeof logInSchema>) {
  const data = logInSchema.parse(input);
  const user = await db.user.findUnique({ where: { email: data.email } });
  if (!user) {
    await verifyPassword(await getDummyHash(), data.password);
    return null;
  }
  if (!(await verifyPassword(user.passwordHash, data.password))) return null;

  const membership = await db.membership.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "asc" },
  });
  if (!membership) return null;
  return { userId: user.id, companyId: membership.companyId };
}
