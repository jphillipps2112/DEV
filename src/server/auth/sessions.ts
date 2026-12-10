import { createHash, randomBytes } from "node:crypto";
import { db } from "../db/client";
import type { Role } from "@/generated/prisma/client";

export const SESSION_DAYS = 14;

export type AuthContext = {
  sessionId: string;
  userId: string;
  userName: string;
  email: string;
  companyId: string;
  companyName: string;
  /** The company's time zone (IANA name, e.g. "America/Chicago"); decides what "today" is. */
  timeZone: string;
  role: Role;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a session and returns the secret token to put in the cookie. */
export async function createSession(userId: string, companyId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.session.create({
    data: { tokenHash: hashToken(token), userId, companyId, expiresAt },
  });
  return { token, expiresAt };
}

/**
 * Looks up a session from its cookie token. Returns null if the token is
 * unknown, expired, or the user no longer belongs to the company.
 */
export async function getAuthContext(token: string | undefined): Promise<AuthContext | null> {
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true, company: { select: { name: true, timeZone: true } } },
  });
  if (!session) return null;
  if (session.expiresAt <= new Date()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  const membership = await db.membership.findUnique({
    where: { companyId_userId: { companyId: session.companyId, userId: session.userId } },
  });
  if (!membership) return null;

  return {
    sessionId: session.id,
    userId: session.userId,
    userName: session.user.name,
    email: session.user.email,
    companyId: session.companyId,
    companyName: session.company.name,
    timeZone: session.company.timeZone,
    role: membership.role,
  };
}

export async function deleteSession(token: string | undefined) {
  if (!token) return;
  await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}
