"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { IMAGE_KINDS, removeRecordImage, setRecordImage } from "@/server/services/images";
import { UserFacingError } from "@/server/services/errors";
import type { FormState } from "@/components/form";

async function run(kind: string, path: string, fn: (k: (typeof IMAGE_KINDS)[string]) => Promise<void>, ok: string): Promise<FormState> {
  const k = IMAGE_KINDS[kind];
  if (!k) return { error: "Not found." };
  try {
    await fn(k);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  revalidatePath(path);
  return { ok };
}

export async function uploadImageAction(kind: string, recordId: string, path: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const file = fd.get("picture");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a picture file to upload." };
  return run(kind, path, async (k) => setRecordImage(auth, k, recordId, new Uint8Array(await file.arrayBuffer())), "Picture saved.");
}

export async function removeImageAction(kind: string, recordId: string, path: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  return run(kind, path, (k) => removeRecordImage(auth, k, recordId), "Picture removed.");
}
