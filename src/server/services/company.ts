import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "../db/client";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox, decimalField, optionalEmail, optionalText } from "./validation";
import { isValidTimeZone } from "@/lib/dates";

/** A markup % on cost for a pricing worksheet row. */
export const markupField = (row: string) => decimalField(`the markup % on ${row}`, { places: 4, max: 9999, allowBlankAsZero: true });

// Company settings live on the Company row itself, so this account-level service uses the
// platform client — always limited to the signed-in user's own company id.

type Ctx = Pick<AuthContext, "companyId" | "role">;

export const MAX_LOGO_BYTES = 512 * 1024;
type LogoType = "image/png" | "image/jpeg" | "image/webp";

export const companySettingsSchema = z.object({
  name: z.string().trim().min(1, { error: "Company name is required." }).max(200),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: optionalText(100),
  state: optionalText(100),
  postalCode: optionalText(20),
  country: optionalText(100),
  phone: optionalText(50),
  email: optionalEmail,
  website: optionalText(200),
  timeZone: z.string().refine(isValidTimeZone, { error: "Choose a time zone." }),
  showWorkingManFooter: checkbox,
  // Pricing worksheet defaults for new quote lines
  defaultPricingMethod: z.enum(["BILLING_RATE", "COST_PLUS"], { error: "Choose a pricing method." }),
  defaultMarkupInHouse: markupField("in-house work"),
  defaultMarkupLabor: markupField("labor"),
  defaultMarkupBurden: markupField("burden"),
  defaultMarkupMachine: markupField("machine and overhead"),
  defaultMarkupMaterial: markupField("material"),
  defaultMarkupOutside: markupField("outside services"),
});

const DEFAULT_MARKUPS = [
  "defaultMarkupInHouse", "defaultMarkupLabor", "defaultMarkupBurden", "defaultMarkupMachine", "defaultMarkupMaterial", "defaultMarkupOutside",
] as const;

const settingsSelect = {
  name: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true,
  phone: true, email: true, website: true, timeZone: true, showWorkingManFooter: true,
  defaultPricingMethod: true, defaultMarkupInHouse: true, defaultMarkupLabor: true, defaultMarkupBurden: true,
  defaultMarkupMachine: true, defaultMarkupMaterial: true, defaultMarkupOutside: true,
  logoType: true, logoUpdatedAt: true,
} satisfies Prisma.CompanySelect;

/** Everything on the Company settings page (Admin only). */
export async function getCompanySettings(ctx: Ctx) {
  requireRole(ctx, "ADMIN");
  const c = await db.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: settingsSelect });
  const markups = Object.fromEntries(DEFAULT_MARKUPS.map((k) => [k, c[k].toString()])) as Record<(typeof DEFAULT_MARKUPS)[number], string>;
  return { ...c, ...markups, hasLogo: Boolean(c.logoType) };
}

export async function updateCompanySettings(ctx: Ctx, input: z.input<typeof companySettingsSchema>) {
  requireRole(ctx, "ADMIN");
  const data = companySettingsSchema.parse(input);
  await db.company.update({ where: { id: ctx.companyId }, data });
}

const detailsSchema = companySettingsSchema.pick({
  name: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true,
  phone: true, email: true, website: true,
});
const preferencesSchema = companySettingsSchema.pick({ timeZone: true, showWorkingManFooter: true });
const pricingDefaultsSchema = companySettingsSchema.pick({
  defaultPricingMethod: true, defaultMarkupInHouse: true, defaultMarkupLabor: true, defaultMarkupBurden: true,
  defaultMarkupMachine: true, defaultMarkupMaterial: true, defaultMarkupOutside: true,
});

/** The header of Company settings: name, address and contact details (the letterhead). */
export async function updateCompanyDetails(ctx: Ctx, input: z.input<typeof detailsSchema>) {
  requireRole(ctx, "ADMIN");
  await db.company.update({ where: { id: ctx.companyId }, data: detailsSchema.parse(input) });
}

/** Time zone and the WorkingMan Shop footer. */
export async function updateShopPreferences(ctx: Ctx, input: z.input<typeof preferencesSchema>) {
  requireRole(ctx, "ADMIN");
  await db.company.update({ where: { id: ctx.companyId }, data: preferencesSchema.parse(input) });
}

/** The pricing method and markups new quote lines start with. */
export async function updatePricingDefaults(ctx: Ctx, input: z.input<typeof pricingDefaultsSchema>) {
  requireRole(ctx, "ADMIN");
  await db.company.update({ where: { id: ctx.companyId }, data: pricingDefaultsSchema.parse(input) });
}

/** Checks the file really is the picture type it claims (by its first bytes). */
export function sniffImageType(bytes: Uint8Array): LogoType | null {
  const starts = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** Saves the company logo. PNG, JPEG or WebP up to 512 KB (no SVG: it can carry scripts). */
export async function setCompanyLogo(ctx: Ctx, bytes: Uint8Array) {
  requireRole(ctx, "ADMIN");
  if (bytes.length === 0) throw new UserFacingError("Choose a picture file to upload.");
  if (bytes.length > MAX_LOGO_BYTES) throw new UserFacingError("That picture is too large. Use one under 512 KB.");
  const type = sniffImageType(bytes);
  if (!type) throw new UserFacingError("Use a PNG, JPEG or WebP picture.");
  await db.company.update({
    where: { id: ctx.companyId },
    data: { logo: new Uint8Array(bytes), logoType: type, logoUpdatedAt: new Date() },
  });
}

export async function removeCompanyLogo(ctx: Ctx) {
  requireRole(ctx, "ADMIN");
  await db.company.update({ where: { id: ctx.companyId }, data: { logo: null, logoType: null, logoUpdatedAt: new Date() } });
}

/** The logo picture, for any signed-in member of the company. */
export async function getCompanyLogo(ctx: Ctx) {
  requireRole(ctx, "ADMIN", "OFFICE", "SHOP_FLOOR");
  const c = await db.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { logo: true, logoType: true } });
  return c.logo && c.logoType ? { bytes: c.logo, type: c.logoType } : null;
}

/** What printed forms need: letterhead, logo and whether to show the WorkingMan footer. */
export async function getLetterhead(ctx: Ctx) {
  requireRole(ctx, "ADMIN", "OFFICE", "SHOP_FLOOR");
  const c = await db.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: settingsSelect });
  const cityLine = [c.city, [c.state, c.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return {
    name: c.name,
    addressLines: [c.addressLine1, c.addressLine2, cityLine, c.country].filter((x): x is string => Boolean(x)),
    contactLine: [c.phone, c.email, c.website].filter(Boolean).join(" · "),
    logoUrl: c.logoType ? `/api/company-logo?v=${c.logoUpdatedAt?.getTime() ?? 0}` : null,
    showWorkingManFooter: c.showWorkingManFooter,
  };
}

export type Letterhead = Awaited<ReturnType<typeof getLetterhead>>;

/** The pricing method, markups and labor burden % a new quote line starts with (from Company settings). */
export async function quoteLineDefaults(companyId: string) {
  const c = await db.company.findUniqueOrThrow({
    where: { id: companyId },
    select: {
      defaultPricingMethod: true, laborBurdenPercent: true, defaultMarkupInHouse: true, defaultMarkupLabor: true, defaultMarkupBurden: true,
      defaultMarkupMachine: true, defaultMarkupMaterial: true, defaultMarkupOutside: true,
    },
  });
  return {
    pricingMethod: c.defaultPricingMethod,
    burdenPercent: c.laborBurdenPercent,
    markupInHouse: c.defaultMarkupInHouse,
    markupLabor: c.defaultMarkupLabor,
    markupBurden: c.defaultMarkupBurden,
    markupMachine: c.defaultMarkupMachine,
    markupMaterial: c.defaultMarkupMaterial,
    markupOutside: c.defaultMarkupOutside,
  };
}

/** The company's labor burden %, copied onto quote lines when their cost rates are refreshed. */
export async function laborBurdenPercent(companyId: string) {
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { laborBurdenPercent: true } });
  return c.laborBurdenPercent;
}
