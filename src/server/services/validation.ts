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

/** Optional text: blank becomes null. */
export const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max, { error: `Must be ${max} characters or fewer.` })
    .optional()
    .transform((v) => (v ? v : null));

export const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .optional()
  .transform((v) => (v ? v : null))
  .pipe(z.email({ error: "Enter a valid email address." }).nullable());

/** HTML checkboxes send "on" when ticked and nothing when not. */
export const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal("false"), z.boolean()])
  .optional()
  .transform((v) => v === "on" || v === "true" || v === true);

/**
 * A non-negative decimal typed by a person ("1.5", "$1,200", "0.125"), returned as
 * an exact string. `places` = max decimal places, `max` = largest allowed value.
 */
export const decimalField = (label: string, opts: { places: number; max: number; allowBlankAsZero?: boolean }) =>
  z
    .string({ error: `Enter ${label}.` })
    .transform((raw, ctx) => {
      const v = raw.trim().replace(/[$,\s]/g, "");
      if (v === "" && opts.allowBlankAsZero) return "0";
      const re = new RegExp(`^\\d+(\\.\\d{1,${opts.places}})?$`);
      if (!re.test(v) || Number(v) > opts.max) {
        ctx.addIssue({
          code: "custom",
          message: `Enter ${label} as a number from 0 to ${opts.max.toLocaleString("en-US")} (up to ${opts.places} decimal places).`,
        });
        return z.NEVER;
      }
      return v;
    });

/** A date from an <input type="date"> ("2026-12-31"), stored as midnight UTC. */
export const dateField = (label: string) =>
  z.string({ error: `Enter ${label}.` }).transform((v, ctx) => {
    const d = new Date(`${v}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
      ctx.addIssue({ code: "custom", message: `Enter a valid ${label}.` });
      return z.NEVER;
    }
    return d;
  });

export const optionalDateField = (label: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(dateField(label).optional())
    .transform((d) => d ?? null);
