import { expect, test } from "@playwright/test";
import { formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

test("a job makes the order plus extra for stock; finishing puts the extra into stock", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);

  // Order job: 10 for the customer + 5 for stock
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ index: 1 });
  await f.getByLabel("Part", { exact: true }).selectOption({ index: 1 });
  await f.getByLabel("Quantity", { exact: true }).fill("10");
  await f.getByLabel("Unit price ($)").fill("40");
  await f.getByLabel("Due date").fill("2099-06-01");
  await f.getByLabel("Extra for stock", { exact: true }).fill("5");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  const qty = page.getByTestId("job-quantity").filter({ visible: true });
  await expect(qty).toContainText("Make");
  await expect(qty).toContainText("15");
  await expect(qty).toContainText("10 for the order · 5 for stock");
  await expect(page.getByText("$40.00 each · $400.00")).toBeVisible();

  // One outside step, finished on the shop floor with 16 good (one over-run)
  const add = formWith(page, "Add step");
  await add.getByLabel("Outside service").check();
  await add.getByLabel("Service", { exact: true }).fill("Plating");
  await add.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByTestId("job-step-row").filter({ visible: true })).toHaveCount(1);

  await goMenu(page, "Production", "Shop floor");
  await page.getByRole("link", { name: "Outside services (1)" }).click();
  const card = page.getByTestId("queue-item").first();
  await expect(card.getByLabel("Good pieces")).toHaveValue("15");
  await card.getByLabel("Good pieces").fill("16");
  const over = card.getByLabel(/more than the job quantity/);
  if (await over.count()) await over.check();
  await card.getByRole("button", { name: "Complete" }).click();
  await expect(page.getByText("Nothing to work on here.")).toBeVisible();

  // The order is filled first; 6 go into stock
  await page.goto("/jobs");
  await page.getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByTestId("put-into-stock").filter({ visible: true })).toHaveText("6 put into stock");
  await page.goto("/inventory");
  await expect(page.getByText("VB-1")).toBeVisible();

  // Stock-only job
  await page.goto("/jobs/new");
  const s = formWith(page, "Create job");
  await s.getByLabel("Stock only").check();
  await s.getByLabel("Part", { exact: true }).selectOption({ index: 1 });
  await s.getByLabel("Quantity to make for stock").fill("20");
  await s.getByLabel("Due date").fill("2099-07-01");
  await s.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1002/ })).toBeVisible();
  await expect(page.getByTestId("job-quantity").filter({ visible: true })).toContainText("All for stock");
  await expect(page.getByText("Made for stock: when the last step is finished")).toBeVisible();
});
