import { expect, test, type Page } from "@playwright/test";
import { formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

async function quickJob(page: Page, customer: string, what: string, qty: string, price: string, due: string) {
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: customer });
  await f.getByLabel("Quick job (no part record)").check();
  await f.getByLabel("What is being made").fill(what);
  await f.getByLabel("Quantity").fill(qty);
  await f.getByLabel("Unit price ($)").fill(price);
  await f.getByLabel("Due date").fill(due);
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-10/ })).toBeVisible();
}

test("menu follows quote to cash; list tables sort, filter, group with exact subtotals, and remember it", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // Dayton Hydraulics
  await page.goto("/customers/new");
  const c = formWith(page, "Create customer");
  await c.getByLabel("Customer name").fill("Acme Pumps");
  await c.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Acme Pumps" })).toBeVisible();

  // The menu groups in business order
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator(":scope > span > a, :scope > span > button")).toHaveText([
    "Dashboard", "Sales ▾", "Engineering ▾", "Purchasing ▾", "Production ▾", "Inventory", "Shipping", "Setup ▾",
  ]);
  await goMenu(page, "Sales", "Customers");
  await expect(page.getByRole("heading", { name: "Customers" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Sales" })).toHaveClass(/bg-safety/); // where you are

  await quickJob(page, "Dayton Hydraulics", "Bracket", "10", "5", "2099-03-01");
  await quickJob(page, "Acme Pumps", "Shaft", "1", "35.50", "2099-01-15");
  await quickJob(page, "Dayton Hydraulics", "Plate", "2", "100.10", "2099-02-01");
  await goMenu(page, "Production", "Jobs");
  const rows = visible(page, "job-row");
  await expect(rows).toHaveCount(3);
  await expect(visible(page, "table-total-value")).toHaveText("$285.70"); // 50 + 35.50 + 200.20, exact

  // Sort by due date (click the title), then newest first
  await page.getByRole("columnheader", { name: /Due/ }).getByRole("button", { name: /^Due/ }).click();
  await expect(rows.first()).toContainText("J-1002");
  await page.getByRole("columnheader", { name: /Due/ }).getByRole("button", { name: /^Due/ }).click();
  await expect(rows.first()).toContainText("J-1001");

  // Filter the Customer column by ticking values
  await page.getByRole("button", { name: "Column options: Customer" }).click();
  const menu = page.getByRole("dialog", { name: "Customer column" });
  await menu.getByLabel("Acme Pumps").uncheck();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(2);
  await expect(visible(page, "table-total-value")).toHaveText("$250.20");
  await expect(page.getByTestId("table-settings")).toContainText("2 of 3 rows");
  await page.getByRole("button", { name: "Customer ×" }).click(); // clear the filter
  await expect(rows).toHaveCount(3);

  // Group by customer: subtotals per group
  await page.getByRole("button", { name: "Column options: Customer" }).click();
  await page.getByRole("dialog", { name: "Customer column" }).getByRole("button", { name: "Group by this column" }).click();
  const groups = visible(page, "table-group");
  await expect(groups).toHaveCount(2);
  await expect(groups.filter({ hasText: "Dayton Hydraulics" })).toContainText("Value: $250.20");
  await expect(groups.filter({ hasText: "Dayton Hydraulics" })).toContainText("Qty: 12");
  await groups.filter({ hasText: "Acme Pumps" }).getByRole("button").click(); // collapse
  await expect(rows).toHaveCount(2);

  // Remembered after leaving and coming back
  await page.goto("/dashboard");
  await page.goto("/jobs");
  await expect(visible(page, "table-group")).toHaveCount(2);
  await page.getByRole("button", { name: "Reset table" }).click();
  await expect(visible(page, "table-group")).toHaveCount(0);
  await expect(visible(page, "job-row")).toHaveCount(3);
});
