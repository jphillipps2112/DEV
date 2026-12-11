"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  addSalesOrderLine, cancelSalesOrder, createSalesOrder, createSalesOrderFromQuote, releaseAllLines, releaseLine, removeSalesOrderLine,
  reopenSalesOrder, updateSalesOrder, updateSalesOrderLine, addSalesOrderLineCharge, updateSalesOrderLineCharge,
  removeSalesOrderLineCharge,
} from "@/server/services/sales-orders";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

async function run(fn: () => Promise<unknown>): Promise<FormState | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
}

const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function createSalesOrderAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let id = "";
  const failed = await run(async () => {
    id = (await createSalesOrder(auth, form(fd))).id;
  });
  if (failed) return failed;
  revalidatePath("/sales-orders");
  // From a part's "Create sales order": the part is picked in the add-line row.
  const partId = String(fd.get("partId") ?? "");
  redirect(partId ? `/sales-orders/${id}?part=${encodeURIComponent(partId)}` : `/sales-orders/${id}`);
}

export async function updateSalesOrderAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => updateSalesOrder(auth, id, form(fd)));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return { ok: "Saved." };
}

/** PART SEARCH on an order: adds the part with the quantity and price typed in the search window. */
export async function addSalesOrderPartAction(id: string, partId: string, extra: { quantity: string; price: string }): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => addSalesOrderLine(auth, id, { partId, quantity: extra.quantity, unitPrice: extra.price }));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return { ok: "Line added." };
}

export async function addSalesOrderLineAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => addSalesOrderLine(auth, id, form(fd)));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return { ok: "Line added." };
}

export async function updateSalesOrderLineAction(id: string, lineId: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => updateSalesOrderLine(auth, lineId, form(fd)));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return { ok: "Saved." };
}

export async function removeSalesOrderLineAction(id: string, lineId: string, _p: FormState): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => removeSalesOrderLine(auth, lineId));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return undefined;
}

export async function releaseLineAction(id: string, lineId: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() =>
    releaseLine(auth, lineId, {
      quantity: String(fd.get("quantity") ?? ""),
      dueDate: String(fd.get("dueDate") ?? ""),
      stockQuantity: String(fd.get("stockQuantity") ?? ""),
      assemblyMode: (fd.get("assemblyMode") ?? undefined) as "ONE_JOB" | "SUB_JOBS" | undefined,
    }),
  );
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  revalidatePath("/jobs");
  return { ok: "Job made." };
}

/** "Create jobs" on the order: a job for every line not yet released. */
export async function releaseAllLinesAction(id: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let count = 0;
  const failed = await run(async () => {
    count = (await releaseAllLines(auth, id)).length;
  });
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  revalidatePath("/jobs");
  revalidatePath("/jobs/new");
  return { ok: count === 1 ? "1 job made." : `${count} jobs made.` };
}

/** New job → "From a sales order": make the job for an order line, then open it. */
export async function releaseLineAndOpenAction(id: string, lineId: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let jobId = "";
  const failed = await run(async () => {
    jobId = (
      await releaseLine(auth, lineId, {
        quantity: String(fd.get("quantity") ?? ""),
        dueDate: String(fd.get("dueDate") ?? ""),
        stockQuantity: String(fd.get("stockQuantity") ?? ""),
        assemblyMode: (fd.get("assemblyMode") ?? undefined) as "ONE_JOB" | "SUB_JOBS" | undefined,
      })
    ).id;
  });
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  revalidatePath("/jobs");
  redirect(`/jobs/${jobId}`);
}

export async function cancelSalesOrderAction(id: string, _p: FormState): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => cancelSalesOrder(auth, id));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return undefined;
}

export async function reopenSalesOrderAction(id: string, _p: FormState): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => reopenSalesOrder(auth, id));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  return undefined;
}

/** "Create sales order" on a won quote; optionally makes every line's job too. */
export async function createSalesOrderFromQuoteAction(quoteId: string, lineIds: string[], _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const lines = lineIds
    .filter((id) => fd.get(`include_${id}`) === "on")
    .map((id) => ({
      lineId: id,
      quantity: String(fd.get(`quantity_${id}`) ?? ""),
      dueDate: String(fd.get(`dueDate_${id}`) ?? ""),
      assemblyMode: (fd.get(`assemblyMode_${id}`) ?? undefined) as "ONE_JOB" | "SUB_JOBS" | undefined,
    }));
  let orderId: string;
  try {
    orderId = (
      await createSalesOrderFromQuote(auth, quoteId, {
        customerPo: String(fd.get("customerPo") ?? ""),
        needBy: String(fd.get("needBy") ?? ""),
        makeJobs: fd.get("makeJobs") === "on",
        lines,
      })
    ).order.id;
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
  revalidatePath("/sales-orders");
  revalidatePath("/jobs");
  redirect(`/sales-orders/${orderId}`);
}

async function chargeChange(id: string, fn: (a: Awaited<ReturnType<typeof requireAuth>>) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  const failed = await run(() => fn(auth));
  if (failed) return failed;
  revalidatePath(`/sales-orders/${id}`);
  revalidatePath("/jobs/[id]", "page");
  return ok ? { ok } : undefined;
}

export async function addOrderChargeAction(id: string, lineId: string, _p: FormState, fd: FormData): Promise<FormState> {
  return chargeChange(id, (a) => addSalesOrderLineCharge(a, lineId, form(fd)), "Charge added.");
}

export async function updateOrderChargeAction(id: string, chargeId: string, _p: FormState, fd: FormData): Promise<FormState> {
  return chargeChange(id, (a) => updateSalesOrderLineCharge(a, chargeId, form(fd)), "Saved.");
}

export async function removeOrderChargeAction(id: string, chargeId: string, _p: FormState): Promise<FormState> {
  return chargeChange(id, (a) => removeSalesOrderLineCharge(a, chargeId));
}
