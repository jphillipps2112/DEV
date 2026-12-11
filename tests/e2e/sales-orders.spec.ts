import { expect, test } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

test("enter a sales order by hand, release a line in two jobs, see it on the job and print the acknowledgment", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // ends on the Dayton Hydraulics customer page; part VB-1 Rev A

  await page.getByRole("link", { name: "New sales order" }).click();
  const f = formWith(page, "Create sales order");
  await expect(f.getByLabel("Customer", { exact: true })).toHaveValue(/.+/);
  await f.getByLabel("Customer PO").fill("PO-45123");
  await f.getByLabel("Need-by date (customer's request)").fill("2099-03-01");
  await f.getByLabel("Promise date (what you commit to)").fill("2099-03-10");
  await f.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await expect(page.getByTestId("so-status")).toHaveText("Open");

  // Two lines typed into the grid: a part and a quick item with its own promise date
  const add = page.getByTestId("so-add-line");
  await add.getByLabel("Item").selectOption({ label: "VB-1 Rev A — Valve body" });
  await add.getByLabel("Quantity").fill("100");
  await add.getByLabel("Unit price ($)").fill("12.50");
  await add.getByRole("button", { name: "Add line" }).click();
  const lines = page.getByTestId("so-line");
  await expect(lines).toHaveCount(1);
  await add.getByLabel("Item").selectOption({ label: "Quick item (no part record)" });
  await add.getByLabel("Customer part number").fill("BRK-7");
  await add.getByLabel("What is being made").fill("Bracket per sketch");
  await add.getByLabel("Quantity").fill("20");
  await add.getByLabel("Unit price ($)").fill("8");
  await add.getByLabel("Promise date").fill("2099-04-01");
  await add.getByLabel("Promise date").press("Enter");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0).getByTestId("so-line-total")).toContainText("$1,250.00");
  await expect(lines.nth(0).getByTestId("so-line-promised")).toContainText("Order's: 3/10/2099");
  await expect(lines.nth(1).getByLabel("Promise date")).toHaveValue("2099-04-01");
  await expect(page.getByTestId("so-total")).toContainText("$1,410.00");

  // Change a price in the grid: the totals follow
  await lines.nth(1).getByLabel("Unit price ($)").fill("9");
  await lines.nth(1).getByLabel("Unit price ($)").press("Tab");
  await expect(page.getByTestId("so-total")).toContainText("$1,430.00");
  await lines.nth(1).getByLabel("Unit price ($)").fill("8");
  await lines.nth(1).getByLabel("Unit price ($)").press("Enter");
  await expect(page.getByTestId("so-total")).toContainText("$1,410.00");

  await lines.nth(0).getByRole("button", { name: "Jobs & charges" }).click();
  // Release 60 of line 1 now; the rest later
  const rel = lines.nth(0).getByTestId("release-form");
  await expect(rel.getByLabel("Quantity for the order")).toHaveValue("100");
  await expect(rel.getByLabel("Job due date")).toHaveValue("2099-03-10");
  await rel.getByLabel("Quantity for the order").fill("60");
  await rel.getByRole("button", { name: "Make job" }).click();
  await expect(lines.nth(0).getByTestId("so-line-progress")).toHaveText("Partly released");
  await expect(lines.nth(0).getByTestId("release-form").getByLabel("Quantity for the order")).toHaveValue("40");
  await lines.nth(0).getByTestId("release-form").getByRole("button", { name: "Make job" }).click();
  await expect(lines.nth(0).getByTestId("so-line-progress")).toHaveText("Released");
  await expect(lines.nth(0).getByTestId("so-line-jobs").getByRole("link")).toHaveCount(2);
  await expect(page.getByTestId("so-status")).toHaveText("In work");

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/so.png`, fullPage: true });
  // Change the PO on the order: the job shows it, with the order's dates
  const h = page.getByTestId("so-header-form");
  await h.getByLabel("Customer PO").fill("PO-45123-R1");
  await h.getByLabel("Customer PO").press("Enter");
  await expect(h.getByText("Saved.")).toBeVisible();
  await lines.nth(0).getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  const box = page.getByTestId("job-sales-order");
  await expect(box).toContainText("SO-1001");
  await expect(box).toContainText("line 1");
  await expect(page.getByTestId("job-header").filter({ visible: true }).getByLabel("Customer PO")).toHaveValue("PO-45123-R1");
  await expect(box).toContainText("Mar 1, 2099");
  await expect(box).toContainText("Mar 10, 2099");
  await box.getByRole("link", { name: "SO-1001" }).click();

  // Acknowledgment for the customer
  const [print] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Print acknowledgment" }).click(),
  ]);
  await expect(print.getByText("ORDER ACKNOWLEDGMENT")).toBeVisible();
  await expect(print.getByText("PO-45123-R1")).toBeVisible();
  await expect(print.getByTestId("print-so-row")).toHaveCount(2);
  await expect(print.getByText("$1,410.00")).toBeVisible();
  await print.close();

  // The list
  await page.goto("/sales-orders");
  await expect(page.getByTestId("so-row")).toHaveCount(1);
  await expect(page.getByTestId("so-row")).toContainText("PO-45123-R1");
  await expect(page.getByTestId("so-row")).toContainText("$1,410.00");

  // Cancelling is refused while it has jobs
  await page.getByTestId("so-row").getByRole("link", { name: "SO-1001" }).click();
  await page.getByRole("button", { name: "Cancel order" }).click();
  await expect(page.getByText("This order has jobs. Cancel its jobs first, then the order.")).toBeVisible();
});
