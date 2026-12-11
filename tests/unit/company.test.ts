import { beforeEach, describe, expect, it } from "vitest";
import {
  getCompanyLogo, getCompanySettings, getLetterhead, removeCompanyLogo, setCompanyLogo, updateCompanySettings,
} from "@/server/services/company";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addLine, createQuote } from "@/server/services/quotes";
import { ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db/client";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const settings = (over: Record<string, string> = {}) => ({
  name: "Dayton Precision", addressLine1: "12 Shop Rd", city: "Dayton", state: "OH", postalCode: "45402",
  phone: "937-555-0100", email: "Office@DaytonPrecision.com", website: "daytonprecision.com",
  timeZone: "America/Chicago", showWorkingManFooter: "on",
  defaultPricingMethod: "BILLING_RATE", defaultMarkupInHouse: "30", defaultMarkupLabor: "30", defaultMarkupBurden: "30", defaultMarkupMachine: "30", defaultMarkupMaterial: "30", defaultMarkupOutside: "30", ...over,
}) as Parameters<typeof updateCompanySettings>[1];

describe("company settings", () => {
  it("starts with sensible defaults: footer on, 25% markup, Eastern time", async () => {
    const ctx = await makeCompany("Acme");
    expect(await getCompanySettings(ctx)).toMatchObject({
      showWorkingManFooter: true, defaultPricingMethod: "BILLING_RATE", defaultMarkupMaterial: "25", timeZone: "America/New_York", hasLogo: false,
    });
  });

  it("saves details, builds the letterhead, and can turn the footer off", async () => {
    const ctx = await makeCompany("Acme");
    await updateCompanySettings(ctx, settings());
    expect(await getLetterhead(ctx)).toEqual({
      name: "Dayton Precision",
      addressLines: ["12 Shop Rd", "Dayton, OH 45402"],
      contactLine: "937-555-0100 · office@daytonprecision.com · daytonprecision.com",
      logoUrl: null,
      showWorkingManFooter: true,
    });
    await updateCompanySettings(ctx, { ...settings(), showWorkingManFooter: undefined as never }); // unticked box sends nothing
    expect((await getLetterhead(ctx)).showWorkingManFooter).toBe(false);
  });

  it("new quote lines start with the company's pricing method, markups and labor burden", async () => {
    const ctx = await makeCompany("Acme");
    await updateCompanySettings(ctx, settings({ defaultPricingMethod: "COST_PLUS", defaultMarkupLabor: "32.5", defaultMarkupOutside: "12.25" }));
    await db.company.update({ where: { id: ctx.companyId }, data: { laborBurdenPercent: "18" } });
    const customer = await createCustomer(ctx, { name: "C", paymentTerms: "NET_30" });
    const part = await createPart(ctx, { customerId: customer.id, partNumber: "P1", description: "Part" });
    const quote = await createQuote(ctx, customer.id);
    const line = await addLine(ctx, quote.id, part.id);
    expect([line.pricingMethod, line.markupLabor.toString(), line.markupOutside.toString(), line.markupMaterial.toString(), line.burdenPercent.toString()])
      .toEqual(["COST_PLUS", "32.5", "12.25", "30", "18"]);
  });

  it("refuses bad input", async () => {
    const ctx = await makeCompany("Acme");
    await expect(updateCompanySettings(ctx, settings({ name: " " }))).rejects.toThrow();
    await expect(updateCompanySettings(ctx, settings({ timeZone: "Mars/Olympus" }))).rejects.toThrow();
    await expect(updateCompanySettings(ctx, settings({ email: "not-an-email" }))).rejects.toThrow();
    await expect(updateCompanySettings(ctx, settings({ defaultMarkupLabor: "abc" }))).rejects.toThrow();
  });

  it("accepts PNG/JPEG logos and refuses SVG, fakes and large files", async () => {
    const ctx = await makeCompany("Acme");
    await setCompanyLogo(ctx, PNG);
    expect(await getCompanyLogo(ctx)).toMatchObject({ type: "image/png" });
    expect((await getLetterhead(ctx)).logoUrl).toMatch(/^\/api\/company-logo\?v=\d+$/);
    await setCompanyLogo(ctx, JPEG);
    expect((await getCompanyLogo(ctx))?.type).toBe("image/jpeg");
    await expect(setCompanyLogo(ctx, SVG)).rejects.toThrow(/PNG, JPEG or WebP/);
    await expect(setCompanyLogo(ctx, new Uint8Array([1, 2, 3]))).rejects.toThrow(/PNG, JPEG or WebP/);
    const big = new Uint8Array(600 * 1024); big.set(PNG);
    await expect(setCompanyLogo(ctx, big)).rejects.toThrow(/too large/);
    await removeCompanyLogo(ctx);
    expect(await getCompanyLogo(ctx)).toBeNull();
  });

  it("only Admins change settings; everyone can read the letterhead and logo", async () => {
    const ctx = await makeCompany("Acme");
    await setCompanyLogo(ctx, PNG);
    for (const role of ["OFFICE", "SHOP_FLOOR"] as const) {
      const other = { ...ctx, role };
      await expect(updateCompanySettings(other, settings())).rejects.toThrow(ForbiddenError);
      await expect(setCompanyLogo(other, PNG)).rejects.toThrow(ForbiddenError);
      await expect(getCompanySettings(other)).rejects.toThrow(ForbiddenError);
      expect((await getLetterhead(other)).name).toBe("Acme");
      expect(await getCompanyLogo(other)).not.toBeNull();
    }
  });

  it("each company only ever changes and sees its own settings", async () => {
    const a = await makeCompany("Alpha");
    const b = await makeCompany("Bravo");
    await setCompanyLogo(b, PNG);
    await updateCompanySettings(a, settings({ name: "Alpha Renamed" }));
    expect((await getLetterhead(b)).name).toBe("Bravo");
    expect(await getCompanyLogo(a)).toBeNull();
    expect((await db.company.findUniqueOrThrow({ where: { id: b.companyId } })).defaultMarkupPercent.toString()).toBe("25");
  });
});
