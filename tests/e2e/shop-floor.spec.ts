import { expect, test, type Page } from "@playwright/test";
import { addUserAndLogIn, buildWonQuote, formWith, setUpShop, signUpCompany } from "./helpers";

/** Admin: a won quote turned into J-1001 for 10 pieces (Mill → Deburr → outside plating). */
async function makeJob(page: Page) {
  await setUpShop(page);
  await buildWonQuote(page);
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for VB-1 Rev A").fill("10");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  // Lands on the new sales order; its job is listed under the line
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
}

test("an operator works a job through every step on the shop floor screen", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  await makeJob(admin);
  const floor = await addUserAndLogIn(browser, admin, "SHOP_FLOOR");
  const queue = floor.getByTestId("queue-item").filter({ visible: true });

  await floor.getByRole("link", { name: "Shop floor" }).click();
  await expect(queue).toHaveCount(3);
  await expect(queue.nth(1)).toContainText("Waiting on step 10 (Mill)");

  // Mill: start, then complete all 10
  await floor.getByRole("link", { name: "Mill (1)" }).click();
  await expect(queue).toHaveCount(1);
  await queue.first().getByRole("button", { name: "Start" }).click();
  await expect(queue.first()).toContainText("In progress");
  await expect(queue.first().getByRole("button", { name: "Start" })).toHaveCount(0);
  await queue.first().getByLabel("Good pieces").fill("10");
  await queue.first().getByRole("button", { name: "Complete" }).click();
  await expect(floor.getByText("Nothing to work on here.")).toBeVisible();

  // Deburr: now ready; save a running count, then finish with 9 good (one scrapped)
  await floor.getByRole("link", { name: "Deburr (1)" }).click();
  const deburr = queue.first();
  await expect(deburr).not.toContainText("Waiting on");
  await expect(deburr.getByLabel("Good pieces")).toHaveValue("10");
  await deburr.getByLabel("Good pieces").fill("4");
  await deburr.getByRole("button", { name: "Save count" }).click();
  await expect(deburr).toContainText("4 done so far");
  await deburr.getByLabel("Good pieces").fill("9");
  await deburr.getByRole("button", { name: "Complete" }).click();
  await expect(floor.getByText("Nothing to work on here.")).toBeVisible();

  // Outside plating: the suggested count follows the 9 good pieces
  await floor.getByRole("link", { name: "Outside services (1)" }).click();
  await expect(queue.first().getByLabel("Good pieces")).toHaveValue("9");
  await queue.first().getByRole("button", { name: "Complete" }).click();
  await expect(floor.getByText("Nothing to work on here.")).toBeVisible();

  // The job is now complete, with who did what
  await floor.goto("/jobs");
  await floor.getByRole("link", { name: "Complete", exact: true }).click();
  await floor.getByRole("link", { name: "J-1001" }).click();
  await expect(floor.getByRole("heading", { name: /J-1001/ }).getByText("Complete")).toBeVisible();
  const steps = floor.getByTestId("job-step-row").filter({ visible: true });
  await expect(steps.nth(1)).toContainText("Done · 9 pcs · SHOP_FLOOR Person");

  // Undo the last step by mistake-correction: the job goes back to in progress
  await steps.nth(2).getByRole("button", { name: "Undo" }).click();
  await expect(floor.getByRole("heading", { name: /J-1001/ }).getByText("In progress")).toBeVisible();
  await expect(steps.nth(2).getByRole("button", { name: "Complete" })).toBeVisible();
});

test("a wrong quantity is explained, and nothing changes", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await makeJob(page);
  await page.getByRole("link", { name: "Shop floor" }).click();
  const first = page.getByTestId("queue-item").filter({ visible: true }).first();
  await first.getByLabel("Good pieces").fill("2.5");
  await first.getByRole("button", { name: "Complete" }).click();
  await expect(first.getByRole("alert")).toContainText("whole number");
  await expect(first).toContainText("Not started");
});
