"use server";

import { reserveAndRequest, reserveMessage } from "@/server/services/job-material-status";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as jobs from "@/server/services/jobs";
import { saveJobAsPart } from "@/server/services/save-as-part";
import { issueToJob, returnFromJob } from "@/server/services/job-stock";
import { createRequirement } from "@/server/services/requirements";
import { pullMaterials } from "@/server/services/job-pull";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

async function change(jobId: string, fn: (a: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/jobs");
  return { ok };
}

const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function createJobAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let id: string;
  try {
    id = (await jobs.createJob(auth, form(fd))).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/jobs");
  redirect(`/jobs/${id}`);
}

export async function updateFreeformJobAction(jobId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.updateFreeformJob(a, jobId, form(fd)), "Saved.");
}

export async function saveJobAsPartAction(jobId: string, _p: FormState, fd: FormData) {
  const auth = await requireAuth();
  let partId: string;
  try {
    partId = (await saveJobAsPart(auth, jobId, form(fd))).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/jobs");
  revalidatePath("/parts");
  redirect(`/parts/${partId}`);
}

export async function updateJobDetailsAction(jobId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.updateJobDetails(a, jobId, form(fd)), "Saved.");
}

export async function cancelJobAction(jobId: string, _p: FormState, _fd: FormData) {
  return change(jobId, (a) => jobs.cancelJob(a, jobId));
}

export async function reopenJobAction(jobId: string, _p: FormState, _fd: FormData) {
  return change(jobId, (a) => jobs.reopenJob(a, jobId));
}

export async function addJobOperationAction(jobId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.addJobOperation(a, jobId, form(fd)), "Step added.");
}

export async function updateJobOperationAction(jobId: string, opId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.updateJobOperation(a, opId, form(fd)), "Saved.");
}

export async function moveJobOperationAction(jobId: string, opId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.moveJobOperation(a, opId, String(fd.get("workCenterId") ?? "")), "Moved.");
}

export async function removeJobOperationAction(jobId: string, opId: string, _p: FormState, _fd: FormData) {
  return change(jobId, (a) => jobs.removeJobOperation(a, opId));
}

/** PART SEARCH on a job: adds the part as a material with the quantity per piece typed in the search window. */
export async function addJobMaterialPartAction(jobId: string, partId: string, extra: { quantity: string }): Promise<FormState> {
  return change(jobId, (a) => jobs.addJobMaterial(a, jobId, { partId, quantityPer: extra.quantity }), "Added.");
}

export async function addJobMaterialAction(jobId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.addJobMaterial(a, jobId, form(fd)), "Added.");
}

/** "Reserve stock & request the rest" on the job's materials. */
export async function reserveStockAction(jobId: string, _p: FormState, _fd: FormData): Promise<FormState> {
  let msg = "";
  const r = await change(jobId, async (a) => {
    msg = reserveMessage(await reserveAndRequest(a, jobId));
  });
  if (r?.error || r?.fields) return r;
  revalidatePath("/purchasing/requirements");
  revalidatePath("/inventory");
  return { ok: msg };
}

export async function updateJobMaterialAction(jobId: string, materialId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.updateJobMaterial(a, materialId, form(fd)), "Saved.");
}

export async function removeJobMaterialAction(jobId: string, materialId: string, _p: FormState, _fd: FormData) {
  return change(jobId, (a) => jobs.removeJobMaterial(a, materialId));
}

export async function issueMaterialAction(jobId: string, materialId: string, _p: FormState, fd: FormData) {
  const r = await change(jobId, (a) => issueToJob(a, materialId, form(fd)), "Issued.");
  revalidatePath("/inventory");
  return r;
}

export async function returnMaterialAction(jobId: string, materialId: string, _p: FormState, fd: FormData) {
  const r = await change(jobId, (a) => returnFromJob(a, materialId, form(fd)), "Returned.");
  revalidatePath("/inventory");
  return r;
}

export async function buyForJobAction(jobId: string, materialId: string, _p: FormState, fd: FormData) {
  const r = await change(jobId, (a) => createRequirement(a, materialId, form(fd)), "Sent to purchasing.");
  revalidatePath("/purchasing/requirements");
  return r;
}

export async function pullMaterialsAction(jobId: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const choices = fd.getAll("materialId").map((id) => ({
    materialId: String(id),
    action: String(fd.get(`action_${id}`) ?? "LEAVE") as "TAKE" | "BUY" | "LEAVE",
    quantity: String(fd.get(`qty_${id}`) ?? ""),
  }));
  try {
    await pullMaterials(auth, jobId, choices);
  } catch (e) {
    const k = known(e);
    if (k) return k.fields ? { error: `Check the quantities: ${Object.values(k.fields)[0]}` } : k;
    throw e;
  }
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/inventory");
  revalidatePath("/purchasing/requirements");
  redirect(`/jobs/${jobId}?pulled=1`);
}

/** The suggested extra for stock for a part and order quantity, with a one-line reason. */
export async function suggestStockAction(partId: string, quantity: string): Promise<{ quantity: number; message: string }> {
  const auth = await requireAuth();
  const order = /^\d+$/.test(quantity.trim()) ? Number(quantity.trim()) : 0;
  if (!partId || order < 1) return { quantity: 0, message: "Enter the order quantity first." };
  const s = await jobs.suggestedStockQuantity(auth, partId, order);
  return { quantity: s.quantity, message: s.reason };
}
