import { expect, test } from "@playwright/test";
import { formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

test("billing rates: names, a price per work center, a quote at Rush and one line at Standard", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // Mill $95, Deburr $40, customer Dayton Hydraulics, part VB-1 Rev A

  // Add a Rush rate
  await goMenu(page, "Setup", "Billing rates");
  await expect(page.getByRole("heading", { name: "Billing rates" })).toBeVisible();
  const add = page.getByTestId("add-billing-rate");
  await add.getByLabel("New billing rate").fill("Rush");
  await add.getByRole("button", { name: "Add billing rate" }).click();
  await expect(add.getByRole("status")).toContainText("Rush added");
  await expect(page.getByTestId("billing-rate-row")).toHaveCount(2);

  // Price Rush on the Mill only; Deburr charges its Standard price for Rush
  await page.getByTestId("billing-grid-row").filter({ hasText: "Mill" }).getByRole("link", { name: "Mill" }).click();
  const wc = formWith(page, "Save changes");
  await wc.getByTestId("wc-billing-rates").getByLabel("Rush").fill("140");
  await wc.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/work-centers$/);
  await goMenu(page, "Setup", "Billing rates");
  await expect(page.getByTestId("billing-grid-row").filter({ hasText: "Mill" })).toContainText("$140.00");
  await expect(page.getByTestId("billing-grid-row").filter({ hasText: "Deburr" })).toContainText("same");

  // A new rate priced on every work center at once
  const add2 = page.getByTestId("add-billing-rate");
  await add2.getByLabel("New billing rate").fill("Weekend");
  await add2.getByLabel("Price on every work center ($/h)").fill("125");
  await add2.getByRole("button", { name: "Add billing rate" }).click();
  await expect(add2.getByRole("status")).toContainText("Weekend added at $125/h on 2 work centers");
  await expect(page.getByTestId("billing-grid-row").filter({ hasText: "Deburr" })).toContainText("$125.00");
  // …and an existing rate set on every work center
  page.once("dialog", (d) => d.accept());
  const rushRow = page.getByTestId("billing-rate-row").filter({ has: page.getByLabel("Name of the Rush rate") });
  await rushRow.getByLabel("Rush price for every work center").fill("150");
  await rushRow.getByRole("button", { name: "Set on all" }).click();
  await expect(rushRow.getByRole("status")).toHaveText("Set on 2 work centers.");
  await expect(page.getByTestId("billing-grid-row").filter({ hasText: "Mill" })).toContainText("$150.00");

  // A quote at Rush
  await page.goto("/quotes/new");
  await formWith(page, "Start quote").getByLabel("Customer").selectOption({ label: "Dayton Hydraulics" });
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const quoteRate = page.getByTestId("quote-rate");
  await quoteRate.getByLabel("Billing rate for this quote").selectOption({ label: "Rush" });
  await quoteRate.getByRole("button", { name: "Use this rate" }).click();
  await expect(quoteRate.getByRole("status")).toContainText("Billing rate changed");

  const addLine = formWith(page, "Add part");
  await addLine.getByLabel("Part", { exact: true }).selectOption({ label: "VB-1 Rev A — Valve body" });
  await addLine.getByRole("button", { name: "Add part" }).click();
  const line = page.getByTestId("quote-line");
  await expect(line).toHaveCount(1);
  const op = formWith(page, "Add step");
  await op.getByLabel("Work center").selectOption({ label: "Mill ($150.00/h)" });
  await op.getByLabel("Setup hours").fill("1");
  await op.getByRole("button", { name: "Add step" }).click();
  await expect(line.getByTestId("operation-row")).toHaveCount(1);
  await expect(line.getByTestId("operation-row")).toContainText("$150.00");

  // This line at Standard: the step is re-priced
  const lineRate = line.getByTestId("line-rate");
  await lineRate.getByLabel("Billing rate for this line").selectOption({ label: "Standard" });
  await lineRate.getByRole("button", { name: "Use this rate" }).click();
  await expect(line.getByTestId("operation-row")).toContainText("$95.00");
  await expect(lineRate.getByLabel("Billing rate for this line")).toHaveValue(/.+/);
});
