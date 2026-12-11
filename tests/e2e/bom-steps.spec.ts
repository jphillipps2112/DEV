import { expect, test } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

test("a material is tied to a routing step and set to backflush; the job shows it", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // Mill, Deburr; customer Dayton Hydraulics

  // Purchased bar stock that backflushes
  await page.goto("/parts/new");
  let f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.60");
  await f.getByLabel("Taking it out of stock for jobs").selectOption("BACKFLUSH");
  await f.getByLabel("Part number").fill("BAR-1");
  await f.getByLabel("Description").fill("1 in bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-1" })).toBeVisible();

  // A shop part with two steps; the bar is used at step 20 (Deburr is just for the test)
  await page.goto("/parts/new");
  f = formWith(page, "Create part");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  await f.getByLabel("Part number").fill("PIN-9");
  await f.getByLabel("Description").fill("Pin");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "PIN-9" })).toBeVisible();
  for (const wc of ["Mill", "Deburr"]) {
    const step = formWith(page, "Add step");
    await step.getByLabel("Work center", { exact: true }).selectOption({ label: wc });
    await step.getByRole("button", { name: "Add step" }).click();
  }
  await expect(page.getByTestId("routing-row").filter({ visible: true })).toHaveCount(2);
  const add = formWith(page, "Add component");
  const select = add.getByLabel("Component");
  await select.selectOption((await select.locator("option", { hasText: /^BAR-1 —/ }).getAttribute("value"))!);
  await add.getByLabel(/^Qty per/).fill("3");
  await add.getByLabel("Used at step").selectOption({ label: "Step 20 · Deburr" });
  await add.getByRole("button", { name: "Add component" }).click();
  const row = page.getByTestId("bom-row").filter({ visible: true });
  await expect(row).toHaveCount(1);
  await expect(row.getByLabel("Used at step")).toHaveValue(/.+/);
  await expect(row).toContainText("Backflushed");

  // The job carries it
  await page.goto("/jobs/new");
  f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  const part = f.getByLabel("Part", { exact: true });
  await part.selectOption((await part.locator("option", { hasText: /^PIN-9/ }).getAttribute("value"))!);
  await f.getByLabel("Quantity").fill("10");
  await f.getByLabel("Unit price ($)").fill("5");
  await f.getByLabel("Due date").fill("2099-03-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByTestId("job-material-row").filter({ visible: true })).toContainText("Step 20 · backflush");
});
