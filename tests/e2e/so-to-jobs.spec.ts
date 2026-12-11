import { expect, test } from "@playwright/test";
import { formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

test("jobs from sales orders both ways: Create jobs on the order, and New job → From a sales order", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // ends on Dayton Hydraulics, with VB-1 Rev A

  // A two-line order entered by hand, promised 3/10/2099
  for (const po of ["PO-100", "PO-200"]) {
    await page.goto("/sales-orders/new");
    const form = formWith(page, "Create sales order");
    await form.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
    await form.getByLabel("Customer PO").fill(po);
    await form.getByLabel("Promise date (what you commit to)").fill("2099-03-10");
    await form.getByRole("button", { name: "Create sales order" }).click();
    await expect(page.getByRole("heading", { name: /SO-100/ })).toBeVisible();
    const add = page.getByTestId("so-add-line");
    await add.getByLabel("Item").selectOption({ label: "VB-1 Rev A — Valve body" });
    await add.getByLabel("Quantity").fill(po === "PO-100" ? "25" : "8");
    await add.getByLabel("Unit price ($)").fill("12.50");
    await add.getByRole("button", { name: "Add line" }).click();
    await expect(page.getByTestId("so-line")).toHaveCount(1);
  }

  // Start in the order (SO-1002): Create jobs
  await page.getByRole("button", { name: "Create jobs" }).click();
  await expect(page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create jobs" })).toHaveCount(0);

  // Start in Jobs: New job → From a sales order → SO-1001
  await goMenu(page, "Production", "Jobs");
  await page.getByRole("link", { name: "New job" }).click();
  const waiting = page.getByTestId("line-to-release");
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText("SO-1001");
  await expect(waiting).toContainText("PO-100");
  await page.getByLabel("Search sales orders").fill("PO-200");
  await page.getByTestId("from-sales-order").getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("from-sales-order")).toContainText("No open order lines match that search.");
  await page.getByLabel("Search sales orders").fill("PO-100");
  await page.getByTestId("from-sales-order").getByRole("button", { name: "Search" }).click();
  await waiting.locator("summary", { hasText: "Make job" }).click();
  const release = waiting.getByTestId("release-form");
  await expect(release.getByLabel("Quantity for the order")).toHaveValue("25");
  await expect(release.getByLabel("Job due date")).toHaveValue("2099-03-10");
  await release.getByRole("button", { name: "Make job" }).click();
  await expect(page.getByRole("heading", { name: /J-1002/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "SO-1001" })).toBeVisible(); // the job belongs to the order
  await page.getByRole("link", { name: "SO-1001" }).click();
  await expect(page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1002" })).toBeVisible();
});
