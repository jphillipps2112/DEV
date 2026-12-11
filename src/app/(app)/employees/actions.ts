"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  createEmployee, createRateClass, setEmployeeActive, setLaborBurden, setRateClassActive, updateEmployee, updateRateClass,
} from "@/server/services/employees";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

function employeeInput(fd: FormData) {
  const get = (k: string) => (fd.get(k) as string | null) ?? undefined;
  return {
    number: get("number") ?? "",
    name: get("name") ?? "",
    payRate: get("payRate"),
    membershipId: get("membershipId"),
    pin: get("pin"),
    clearPin: get("clearPin") === "on",
    workCenterIds: fd.getAll("workCenterIds").map(String),
  };
}

export async function createEmployeeAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await createEmployee(auth, employeeInput(fd));
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/employees");
  redirect("/employees");
}

export async function updateEmployeeAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await updateEmployee(auth, id, employeeInput(fd));
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/employees");
  redirect("/employees");
}

export async function setEmployeeActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setEmployeeActive(auth, id, active);
  revalidatePath("/employees");
}

export async function setBurdenAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await setLaborBurden(auth, { laborBurdenPercent: String(fd.get("laborBurdenPercent") ?? "") });
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/employees/pay");
  return { ok: "Saved." };
}

export async function createRateClassAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await createRateClass(auth, { name: String(fd.get("name") ?? ""), multiplier: String(fd.get("multiplier") ?? "") });
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/employees/pay");
  return { ok: "Pay class added." };
}

export async function updateRateClassAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await updateRateClass(auth, id, { name: String(fd.get("name") ?? ""), multiplier: String(fd.get("multiplier") ?? "") });
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/employees/pay");
  return { ok: "Saved." };
}

export async function setRateClassActiveAction(id: string, active: boolean, _p: FormState): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await setRateClassActive(auth, id, active);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/employees/pay");
  return undefined;
}
