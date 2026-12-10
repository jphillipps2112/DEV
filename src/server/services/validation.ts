import { z } from "zod";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Enter a valid email address." }));

export const passwordSchema = z
  .string()
  .min(10, { error: "Password must be at least 10 characters." })
  .max(200, { error: "Password is too long." });

export const nameSchema = z
  .string()
  .trim()
  .min(1, { error: "Name is required." })
  .max(100, { error: "Name is too long." });

/** Turns a Zod error into { field: firstMessage }. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}
