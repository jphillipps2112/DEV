"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { activateRevision, createPart, createRevision, partSchema, setPartActive, updatePart, type PartInput } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  return null;
}

function refresh(customerId?: string | null) {
  revalidatePath("/parts");
  if (customerId) revalidatePath(`/customers/${customerId}`);
}

export async function createPartAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as PartInput;
  const parsed = partSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  let id: string;
  try {
    id = (await createPart(auth, input)).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh(parsed.data.customerId);
  // Started from a quote or a new job: keep that on the URL so the part page can offer the way back.
  const next = new URLSearchParams();
  const quote = fd.get("quote");
  const job = fd.get("job");
  if (typeof quote === "string" && quote) next.set("quote", quote);
  if (typeof job === "string" && job) next.set("job", job);
  redirect(`/parts/${id}${next.size ? `?${next}` : ""}`);
}

export async function updatePartAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as PartInput;
  const parsed = partSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await updatePart(auth, id, input);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh(parsed.data.customerId);
  revalidatePath(`/parts/${id}`);
  return { ok: "Saved." };
}

export async function createRevisionAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const revision = String(fd.get("revision") ?? "").trim();
  if (!revision) return { fields: { revision: "Enter the new revision." } };
  const note = String(fd.get("revisionNote") ?? "").trim();
  if (note.length > 500) return { fields: { revisionNote: "Keep it under 500 characters." } };
  let newId: string;
  try {
    newId = (await createRevision(auth, id, revision, note)).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh();
  redirect(`/parts/${newId}`);
}

export async function setPartActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setPartActive(auth, id, active);
  refresh();
  revalidatePath(`/parts/${id}`);
}

/** "Make active": the old active revision becomes inactive; the result lists what to look at. */
export async function activateRevisionAction(id: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let result;
  try {
    result = await activateRevision(auth, id);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh();
  revalidatePath("/parts/[id]", "page");
  const head = result.previous ? `Now the active revision. ${result.previous.label} is inactive.` : "Now the active revision.";
  return { ok: [head, ...result.warnings].join("\n") };
}
