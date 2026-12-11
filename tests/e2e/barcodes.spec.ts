import { expect, test, type Page } from "@playwright/test";
import { addEmployee, buildWonQuote, formWith, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

/** J-1001 for 10 (Mill → Deburr → outside plating), from a won quote. */
async function makeJob(page: Page) {
  await setUpShop(page);
  await buildWonQuote(page);
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for VB-1 Rev A").fill("10");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
}

const barcode = (page: Page, text: string) => page.locator(`[data-barcode="${text}"]`);

test("barcodes on the traveler, part tags, the work center list and employee badges", async ({ browser }) => {
  const { page } = await signUpCompany(browser);

  // Bar stock with a lot in a bin.
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill("BAR-9");
  await f.getByLabel("Description").fill("4140 bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-9" })).toBeVisible();
  const r = formWith(page, "Receive");
  await r.getByLabel(/^Quantity \(/).fill("100");
  await r.getByLabel(/^Cost per/).fill("0.50");
  await r.getByLabel("Lot / heat number").fill("HEAT 5");
  await r.getByLabel("Bin / location").fill("Rack 1");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(page.getByTestId("on-hand").filter({ visible: true })).toContainText("100");

  // Part tags: the part's own tag and one per lot with lot and bin barcodes.
  const tagsHref = await page.getByTestId("print-part-tags").getAttribute("href");
  await page.goto(tagsHref!);
  await expect(page.getByTestId("part-tag")).toHaveCount(1);
  await expect(page.getByTestId("lot-tag")).toHaveCount(1);
  await expect(page.getByTestId("lot-tag").locator('[data-barcode="P*BAR-9*"]')).toHaveCount(1);
  await expect(barcode(page, "LOT*HEAT 5")).toHaveCount(1);
  await expect(barcode(page, "BIN*Rack 1")).toHaveCount(1);
  await expect(page.getByRole("img", { name: "Barcode LOT*HEAT 5" })).toBeVisible();
  await page.screenshot({ path: "test-reports/barcodes/part-tags.png", fullPage: true });

  // Work centers get codes from their names; the printed list has a barcode for each.
  await makeJob(page);
  const jobUrl = page.url();
  await searchAndAdd(page, "BAR-9", { within: page.getByTestId("material-add"), qty: "6" });
  await expect(page.getByTestId("job-material-row").filter({ visible: true }).filter({ hasText: "BAR-9" })).toHaveCount(1);
  await page.goto("/work-centers/barcodes");
  await expect(page.getByTestId("wc-barcode")).toHaveCount(2);
  await expect(barcode(page, "WC*MILL")).toHaveCount(1);
  await expect(barcode(page, "WC*DEBURR")).toHaveCount(1);

  // Traveler: the job at the top, a barcode per in-house step, and the material to pull with part, lot and bin.
  await page.goto(jobUrl);
  const travelerHref = await page.getByRole("link", { name: /traveler/i }).first().getAttribute("href");
  await page.goto(travelerHref!);
  await expect(barcode(page, "J-1001").first()).toBeVisible();
  const steps = page.getByTestId("traveler-step-barcode");
  await expect(steps.locator('[data-barcode="J-1001*10*MILL"]')).toHaveCount(1);
  await expect(steps.locator('[data-barcode="J-1001*20*DEBURR"]')).toHaveCount(1);
  await expect(steps.locator("[data-barcode]")).toHaveCount(2); // the outside step has none
  const pull = page.getByTestId("traveler-pull-row");
  await expect(pull).toHaveCount(1);
  await expect(pull.locator('[data-barcode="P*BAR-9*"]')).toHaveCount(1);
  await expect(pull.locator('[data-barcode="LOT*HEAT 5"]')).toHaveCount(1);
  await expect(pull.locator('[data-barcode="BIN*Rack 1"]')).toHaveCount(1);
  await expect(pull).toContainText("60 in reserved");
  await page.screenshot({ path: "test-reports/barcodes/traveler.png", fullPage: true });

  // A typed barcode code on a work center shows on its barcodes.
  await page.goto("/work-centers");
  await page.getByRole("link", { name: "Edit" }).first().click();
  const wc = formWith(page, "Save changes");
  await wc.getByLabel("Barcode code").fill("D1");
  await wc.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await page.goto("/work-centers/barcodes");
  await expect(barcode(page, "WC*D1")).toHaveCount(1);

  // Employee badges.
  await addEmployee(page, { badge: "1234", name: "Pat Diaz", pin: "4321", workCenters: ["Mill"] });
  await page.goto("/employees/badges");
  await expect(page.getByTestId("badge-card")).toHaveCount(1);
  await expect(page.getByTestId("badge-card")).toContainText("Pat Diaz");
  await expect(barcode(page, "EMP*1234")).toHaveCount(1);
  await expect(page.getByTestId("badge-card")).not.toContainText("$");
});
