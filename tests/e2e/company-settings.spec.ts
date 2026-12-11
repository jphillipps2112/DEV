import path from "node:path";
import { writeFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import { expect, test } from "@playwright/test";
import { addUserAndLogIn, buildWonQuote, formWith, setUpShop, signUpCompany, goMenu } from "./helpers";

// A tiny valid 1×1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

test("admin fills in company settings; letterhead and WorkingMan footer appear on printed forms", async ({ browser }) => {
  const { page } = await signUpCompany(browser, "Dayton Precision");
  await setUpShop(page);

  await goMenu(page, "Setup", "Company");
  await expect(page.getByRole("heading", { name: "Company settings" })).toBeVisible();
  // Header card: the company's details (the letterhead)
  const form = page.getByTestId("company-details");
  await form.getByLabel("Company name").fill("Dayton Precision Machining");
  await form.getByLabel("Address line 1").fill("12 Shop Rd");
  await form.getByLabel("City").fill("Dayton");
  await form.getByLabel("State / province").fill("OH");
  await form.getByLabel("Postal code").fill("45402");
  await form.getByLabel("Phone").fill("937-555-0100");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("status")).toHaveText("Saved.");
  // Sections below, each saved on its own
  const prefs = page.getByTestId("shop-preferences");
  await prefs.getByLabel("Time zone").selectOption({ label: "Central (Chicago, Dallas)" });
  await expect(prefs.getByLabel("Show the WorkingMan Shop footer on printed forms")).toBeChecked();
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("status")).toHaveText("Saved.");
  const pricing = page.getByTestId("pricing-defaults");
  await pricing.getByLabel("Pricing method").selectOption("COST_PLUS");
  await pricing.getByLabel("Markup on Material (%)").fill("30");
  await pricing.getByRole("button", { name: "Save pricing defaults" }).click();
  await expect(pricing.getByRole("status")).toHaveText("Saved.");
  await page.reload();
  await expect(page.getByTestId("shop-preferences").getByLabel("Time zone")).toHaveValue("America/Chicago");
  await expect(page.getByTestId("pricing-defaults").getByLabel("Markup on Material (%)")).toHaveValue("30");
  await expect(page.getByTestId("company-name")).toHaveText("Dayton Precision Machining");

  // Logo upload
  const dir = mkdtempSync(path.join(os.tmpdir(), "logo-"));
  const file = path.join(dir, "logo.png");
  writeFileSync(file, PNG);
  const logo = formWith(page, "Upload logo");
  await logo.locator('input[type="file"]').setInputFiles(file);
  await logo.getByRole("button", { name: "Upload logo" }).click();
  await expect(page.getByTestId("logo-preview").filter({ visible: true })).toBeVisible();
  if (process.env.SHOT) {
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${process.env.SHOT}/company.png`, fullPage: true });
  }

  // A quote printout shows the letterhead, logo and footer
  await page.goto("/customers");
  await page.getByRole("link", { name: "Dayton Hydraulics" }).click();
  await buildWonQuote(page);
  const printUrl = `${page.url()}/print`;
  await page.goto(printUrl);
  const letterhead = page.getByTestId("letterhead");
  await expect(letterhead).toContainText("Dayton Precision Machining");
  await expect(letterhead).toContainText("Dayton, OH 45402");
  await expect(letterhead).toContainText("937-555-0100");
  await expect(letterhead.locator("img")).toHaveJSProperty("naturalWidth", 1);
  await expect(page.getByTestId("workingman-footer")).toHaveText(
    "Dayton Precision Machining is a WorkingMan Shop. www.workingmanerp.com",
  );
  await expect(page.getByRole("link", { name: "www.workingmanerp.com" })).toHaveAttribute("href", "https://www.workingmanerp.com");

  // Turn the footer off: it disappears from printed forms
  await page.goto("/settings/company");
  const f2 = page.getByTestId("shop-preferences");
  await f2.getByLabel("Show the WorkingMan Shop footer on printed forms").uncheck();
  await f2.getByRole("button", { name: "Save preferences" }).click();
  await expect(f2.getByRole("status")).toHaveText("Saved.");
  await page.goto(printUrl);
  await expect(page.getByTestId("letterhead")).toBeVisible();
  await expect(page.getByTestId("workingman-footer")).toHaveCount(0);
});

test("only Admins see company settings; others can't open it", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  const office = await addUserAndLogIn(browser, admin, "OFFICE");
  await expect(office.getByRole("link", { name: "Company", exact: true })).toHaveCount(0);
  await office.goto("/settings/company");
  await expect(office.getByText("Only Admins can change company settings.")).toBeVisible();
  await expect(office.getByRole("button", { name: "Save preferences" })).toHaveCount(0);
});

test("a company's logo address never shows another company's logo", async ({ browser }) => {
  const a = await signUpCompany(browser, "Alpha");
  const dir = mkdtempSync(path.join(os.tmpdir(), "logo-"));
  const file = path.join(dir, "logo.png");
  writeFileSync(file, PNG);
  await a.page.goto("/settings/company");
  const logo = formWith(a.page, "Upload logo");
  await logo.locator('input[type="file"]').setInputFiles(file);
  await logo.getByRole("button", { name: "Upload logo" }).click();
  await expect(a.page.getByTestId("logo-preview").filter({ visible: true })).toBeVisible();
  expect((await a.page.request.get("/api/company-logo")).status()).toBe(200);

  const b = await signUpCompany(browser, "Bravo");
  expect((await b.page.request.get("/api/company-logo")).status()).toBe(404);
  const anon = await browser.newContext();
  expect((await anon.request.get("/api/company-logo")).status()).toBe(401);
});
