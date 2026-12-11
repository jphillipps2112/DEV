import { expect, test } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

test("a purchased part can be made in house too: add a routing, then Create stock job", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // work centers Mill and Deburr

  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("ea");
  await f.getByLabel(/^Cost per/).fill("0.40");
  await f.getByLabel("Part number").fill("PIN-6");
  await f.getByLabel("Description").fill("Dowel pin");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "PIN-6" })).toBeVisible();

  // Usually bought: no routing, no stock job, but a way to make it
  await expect(page.getByTestId("part-routing").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId("part-create").getByRole("link", { name: "Create stock job" })).toHaveCount(0);
  await expect(page.getByTestId("part-create").getByRole("link", { name: "Create purchase order" })).toBeVisible();
  await page.getByRole("link", { name: "Make it in house too: add a routing" }).click();
  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: "Mill" });
  await step.getByLabel("Setup hours").fill("0.5");
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByTestId("routing-row").filter({ visible: true })).toHaveCount(1);

  // Now it can be made for stock (never on a customer's order)
  await page.getByTestId("part-create").getByRole("link", { name: "Create stock job" }).click();
  const j = formWith(page, "Create job");
  await expect(j.getByLabel("Stock only")).toBeChecked();
  await expect(j.getByLabel("Part", { exact: true }).locator("option:checked")).toContainText("PIN-6 — Dowel pin (usually bought)");
  await j.getByLabel("Quantity to make for stock").fill("100");
  await j.getByLabel("Due date").fill("2099-07-01");
  await j.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByTestId("job-quantity").filter({ visible: true })).toContainText("All for stock");
});
