import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { signUp, verifyLogin } from "@/server/services/accounts";
import { addMember, removeMember } from "@/server/services/members";
import { createSession, deleteSession, getAuthContext, hashToken } from "@/server/auth/sessions";
import { UserFacingError } from "@/server/services/errors";
import { resetDb } from "./helpers";

beforeEach(resetDb);

const input = {
  companyName: "Precision Parts Inc",
  name: "Pat Owner",
  email: "Pat@Example.com",
  password: "correct horse battery",
};

describe("sign up and log in", () => {
  it("creates a company with its first user as Admin", async () => {
    const { companyId, userId } = await signUp(input);
    const m = await db.membership.findUnique({
      where: { companyId_userId: { companyId, userId } },
    });
    expect(m?.role).toBe("ADMIN");
    const user = await db.user.findUnique({ where: { id: userId } });
    expect(user?.email).toBe("pat@example.com");
    expect(user?.passwordHash).not.toContain("correct horse");
  });

  it("refuses a second account with the same email", async () => {
    await signUp(input);
    await expect(signUp({ ...input, companyName: "Other" })).rejects.toThrow(UserFacingError);
  });

  it("logs in with the right password only", async () => {
    const { userId, companyId } = await signUp(input);
    expect(await verifyLogin({ email: "pat@example.com", password: input.password })).toEqual({
      userId,
      companyId,
    });
    expect(await verifyLogin({ email: "pat@example.com", password: "wrong password!" })).toBeNull();
    expect(await verifyLogin({ email: "nobody@example.com", password: input.password })).toBeNull();
  });
});

describe("sessions", () => {
  it("stores only a hash of the token and resolves the user's context", async () => {
    const { userId, companyId } = await signUp(input);
    const { token } = await createSession(userId, companyId);
    const stored = await db.session.findFirst();
    expect(stored?.tokenHash).toBe(hashToken(token));
    expect(stored?.tokenHash).not.toBe(token);
    const ctx = await getAuthContext(token);
    expect(ctx).toMatchObject({
      userId,
      companyId,
      role: "ADMIN",
      companyName: "Precision Parts Inc",
    });
  });

  it("rejects unknown, expired and logged-out sessions", async () => {
    const { userId, companyId } = await signUp(input);
    expect(await getAuthContext("not-a-real-token")).toBeNull();
    expect(await getAuthContext(undefined)).toBeNull();

    const expired = await createSession(userId, companyId);
    await db.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await getAuthContext(expired.token)).toBeNull();

    const s = await createSession(userId, companyId);
    await deleteSession(s.token);
    expect(await getAuthContext(s.token)).toBeNull();
  });

  it("signs out a user who is removed from the company", async () => {
    const admin = await signUp(input);
    const ctx = { ...admin, role: "ADMIN" as const };
    const m = await addMember(ctx, {
      name: "Sam", email: "sam@example.com", role: "OFFICE", password: "sam password 1",
    });
    const sam = await createSession(m.userId, admin.companyId);
    expect(await getAuthContext(sam.token)).not.toBeNull();
    await removeMember(ctx, m.id);
    expect(await getAuthContext(sam.token)).toBeNull();
  });
});
