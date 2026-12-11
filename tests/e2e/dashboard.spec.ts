import { expect, test, type Page } from "@playwright/test";
import { addUserAndLogIn, formWith, setUpShop, signUpCompany, searchAndAdd } from "./helpers";

async function newJob(page: Page, quantity: string, price: string, due: string) {
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ index: 1 });
  await searchAndAdd(page, "VB-1", { within: f, pick: true });
  await f.getByLabel("Quantity").fill(quantity);
  await f.getByLabel("Unit price ($)").fill(price);
  await f.getByLabel("Due date").fill(due);
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-10\d\d/ })).toBeVisible();
}

const tile = (page: Page, label: string) => page.getByTestId("tile").filter({ visible: true }).filter({ hasText: label });

test("the dashboard shows late work, open order value, and links to the lists", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await expect(tile(page, "Late jobs")).toContainText("0");
  await setUpShop(page);
  await newJob(page, "10", "25", "2020-03-01"); // late, $250
  await newJob(page, "4", "100", "2099-03-01"); // $400

  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(tile(page, "Late jobs")).toContainText("1");
  await expect(tile(page, "Open order value")).toContainText("$650.00");
  await expect(page.getByTestId("late-jobs").filter({ visible: true })).toContainText("J-1001");
  await expect(page.getByTestId("ready-to-ship").filter({ visible: true })).toContainText("No finished jobs");

  await tile(page, "Late jobs").click();
  await expect(page.getByTestId("job-row").filter({ visible: true })).toHaveCount(1);

  // A shop floor user sees the workload but no money or quotes
  const floor = await addUserAndLogIn(browser, page, "SHOP_FLOOR");
  await floor.getByRole("link", { name: "Dashboard" }).click();
  await expect(tile(floor, "Late jobs")).toContainText("1");
  await expect(tile(floor, "Open order value")).toHaveCount(0);
  await expect(floor.getByTestId("quotes-awaiting")).toHaveCount(0);
  await expect(floor.getByText("$")).toHaveCount(0);
});
