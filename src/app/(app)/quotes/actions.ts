"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { QuoteStatus } from "@/generated/prisma/client";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as quotes from "@/server/services/quotes";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";
import { ZodError } from "zod";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

/** Runs a quote change, turns known errors into messages, and refreshes the quote. */
async function change(quoteId: string, fn: (auth: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
    throw e;
  }
  revalidatePath(`/quotes/${quoteId}`);
  revalidatePath("/quotes");
  return { ok };
}

// Form fields arrive as strings; the service validates them, so the type here is just a hand-off.
const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function createQuoteAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const customerId = String(fd.get("customerId") ?? "");
  if (!customerId) return { fields: { customerId: "Choose a customer." } };
  let id: string;
  try {
    id = (await quotes.createQuote(auth, customerId)).id;
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  revalidatePath("/quotes");
  redirect(`/quotes/${id}`);
}

export async function updateHeaderAction(quoteId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateQuoteHeader(a, quoteId, form(fd)), "Saved.");
}

export async function setStatusAction(quoteId: string, to: QuoteStatus, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.setQuoteStatus(a, quoteId, to));
}

export async function addLineAction(quoteId: string, _p: FormState, fd: FormData) {
  const partId = String(fd.get("partId") ?? "");
  if (!partId) return { fields: { partId: "Choose a part." } };
  return change(quoteId, (a) => quotes.addLine(a, quoteId, partId));
}

export async function updateLineCostsAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateLineCosts(a, lineId, form(fd)), "Saved.");
}

export async function removeLineAction(quoteId: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeLine(a, lineId));
}

export async function addOperationAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addOperation(a, lineId, form(fd)));
}

export async function removeOperationAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeOperation(a, id));
}

export async function addOutsideAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addOutsideService(a, lineId, form(fd)));
}

export async function removeOutsideAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeOutsideService(a, id));
}

export async function addQuantityAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addQuantity(a, lineId, form(fd)));
}

export async function setOverrideAction(quoteId: string, id: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.setQuantityOverride(a, id, String(fd.get("unitPriceOverride") ?? "")));
}

export async function removeQuantityAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeQuantity(a, id));
}
