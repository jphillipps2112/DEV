"use server";

import { redirect } from "next/navigation";
import { logInSchema, signUp, signUpSchema, verifyLogin } from "@/server/services/accounts";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import { endSession, startSession } from "@/server/auth/current";
import type { FormState } from "@/components/form";

export async function signUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  let ids;
  try {
    ids = await signUp(parsed.data);
  } catch (e) {
    if (e instanceof UserFacingError) return { error: e.message };
    throw e;
  }
  await startSession(ids.userId, ids.companyId);
  redirect("/dashboard");
}

export async function logInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = logInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const result = await verifyLogin(parsed.data);
  if (!result) return { error: "Email or password is incorrect." };
  await startSession(result.userId, result.companyId);
  redirect("/dashboard");
}

export async function logOutAction() {
  await endSession();
  redirect("/login");
}
