"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import * as scan from "@/server/services/shop-scan";
import * as time from "@/server/services/time-tracking";
import * as issue from "@/server/services/shop-issue";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: (a: Awaited<ReturnType<typeof requireAuth>>) => Promise<T>, changes = false): Promise<Result<T>> {
  const auth = await requireAuth();
  try {
    const data = await fn(auth);
    if (changes) {
      revalidatePath("/shop-floor");
      revalidatePath("/jobs", "layout");
    }
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { ok: false, error: e.message };
    if (e instanceof ZodError) return { ok: false, error: e.issues[0]?.message ?? "Check what was entered." };
    throw e;
  }
}

export async function scanWhoAction(badge: string, pin: string) {
  return run((a) => scan.whoIsAt(a, badge, pin));
}
export async function scanLookupAction(raw: string) {
  return run((a) => scan.lookupForStart(a, raw));
}
export async function scanWorkCenterAction(raw: string) {
  return run(async (a) => {
    const wc = await scan.workCenterFrom(a, raw);
    return { id: wc.id, name: wc.name };
  });
}
export async function scanStartAction(input: { badge: string; pin: string; kind: "SETUP" | "PRODUCTION"; operationId: string }) {
  return run((a) => scan.startScanned(a, input), true);
}
export async function scanStartUnplannedAction(input: { badge: string; pin: string; kind: "SETUP" | "PRODUCTION"; jobId: string; workCenter: string }) {
  return run((a) => scan.startUnplanned(a, input), true);
}
export async function scanStopAction(entryId: string, fd: FormData) {
  const text = (k: string) => String(fd.get(k) ?? "");
  return run(
    (a) =>
      time.clockOff(a, entryId, {
        pin: text("pin"),
        good: text("good"),
        scrap: text("scrap"),
        scrapReason: text("scrapReason"),
        scrapNote: text("scrapNote"),
        setupPercent: text("setupPercent"),
        finishStep: fd.get("finishStep") === "on",
        confirmOver: fd.get("confirmOver") === "on",
      }),
    true,
  );
}

export async function scanIssueJobAction(raw: string) {
  return run((a) => issue.issueLookupJob(a, raw));
}
/** The job's material a part scan (or pick) means, with its lots. */
export async function scanIssuePartAction(job: string, raw: string) {
  return run(async (a) => {
    const j = await issue.issueLookupJob(a, job);
    const material = issue.materialFromScan(j.job, j.materials, raw);
    return { material, lots: await issue.issueLots(a, material.partId) };
  });
}
export async function scanIssueAction(input: { badge: string; pin: string; jobMaterialId: string; lot: string; quantity: string }) {
  return run((a) => issue.issueScanned(a, input), true);
}
