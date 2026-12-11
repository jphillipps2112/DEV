"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { cancelRequirement, createPoFromRequirements } from "@/server/services/requirements";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

export async function buyRequirementsAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let poId: string;
  try {
    poId = await createPoFromRequirements(auth, {
      supplierId: String(fd.get("supplierId") ?? ""),
      poId: String(fd.get("poId") ?? ""),
      requirementIds: fd.getAll("requirementIds").map(String),
    });
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/purchasing");
  revalidatePath("/purchasing/requirements");
  redirect(`/purchasing/${poId}`);
}

export async function cancelRequirementAction(id: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await cancelRequirement(auth, id);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/purchasing/requirements");
  revalidatePath("/jobs/[id]", "page");
  return {};
}
