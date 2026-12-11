"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as jobs from "@/server/services/jobs";
import { saveJobAsPart } from "@/server/services/save-as-part";
import { issueToJob, returnFromJob } from "@/server/services/job-stock";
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

export async function createJobsFromQuoteAction(quoteId: string, lineIds: string[], _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const lines = lineIds
    .filter((id) => fd.get(`include_${id}`) === "on")
    .map((id) => ({
      lineId: id,
      quantity: String(fd.get(`quantity_${id}`) ?? ""),
      dueDate: String(fd.get(`dueDate_${id}`) ?? ""),
      assemblyMode: (fd.get(`assemblyMode_${id}`) ?? undefined) as "ONE_JOB" | "SUB_JOBS" | undefined,
    }));
  let created;
  try {
    created = await jobs.createJobsFromQuote(auth, quoteId, { customerPo: String(fd.get("customerPo") ?? ""), lines });
  } catch (e) {
    if (e instanceof ZodError) {
      // Map "lines.0.dueDate" style errors back to the row the user filled in.
      const fields: Record<string, string> = {};
      for (const issue of e.issues) {
        const [first, idx, field] = issue.path;
        if (first === "lines" && typeof idx === "number" && field) fields[`${String(field)}_${lines[idx].lineId}`] ??= issue.message;
        else fields[String(first ?? "form")] ??= issue.message;
      }
      return { fields, error: fields.lines ?? "Please check the highlighted fields." };
    }
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/quotes/${quoteId}`);
  revalidatePath("/jobs");
  redirect(created.length === 1 ? `/jobs/${created[0].id}` : "/jobs");
}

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
  return change(jobId, (a) => jobs.addJobOperation(a, jobId, form(fd)));
}

export async function removeJobOperationAction(jobId: string, opId: string, _p: FormState, _fd: FormData) {
  return change(jobId, (a) => jobs.removeJobOperation(a, opId));
}

export async function addJobMaterialAction(jobId: string, _p: FormState, fd: FormData) {
  return change(jobId, (a) => jobs.addJobMaterial(a, jobId, form(fd)), "Added.");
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
