import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createSession, deleteSession, getAuthContext, type AuthContext } from "./sessions";

const COOKIE = "erp_session";

/** The signed-in user for this request, or null. Cached for one render. */
export const getCurrentAuth = cache(async (): Promise<AuthContext | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  return getAuthContext(token);
});

/** The signed-in user, or a redirect to the login page. */
export async function requireAuth(): Promise<AuthContext> {
  const auth = await getCurrentAuth();
  if (!auth) redirect("/login");
  return auth;
}

export async function startSession(userId: string, companyId: string) {
  const { token, expiresAt } = await createSession(userId, companyId);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession() {
  const store = await cookies();
  await deleteSession(store.get(COOKIE)?.value);
  store.delete(COOKIE);
}
