import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

test("buy for a job → requirement → PO with extra for stock → receiving puts the job's part on the job", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // customer Dayton Hydraulics

  // Bar stock, none on hand
  await page.goto("/parts/new");
  const pf = formWith(page, "Create part");
  await pf.getByLabel(/^Purchased/).check();
  await pf.getByLabel("Stock unit").selectOption("in");
  await pf.getByLabel(/^Cost per/).fill("0.50");
  await pf.getByLabel("Part number").fill("BAR-7");
  await pf.getByLabel("Description").fill("Bar");
  await pf.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-7" })).toBeVisible();

  await page.goto("/suppliers/new");
  const sf = formWith(page, "Create supplier");
  await sf.getByLabel("Supplier name").fill("Midwest Steel");
  await sf.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name: "Midwest Steel" })).toBeVisible();

  // Quick job for 10 that needs 6 in of bar each
  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await jf.getByLabel("Quick job (no part record)").check();
  await jf.getByLabel("What is being made").fill("Spacer");
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill("2099-03-01");
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  const add = formWith(page, "Add material");
  const part = add.getByLabel("Part", { exact: true });
  await part.selectOption((await part.locator("option", { hasText: /^BAR-7/ }).getAttribute("value"))!);
  await add.getByLabel(/^Qty per piece/).fill("6");
  await add.getByRole("button", { name: "Add material" }).click();
  const row = visible(page, "job-material-row").first();
  await expect(row).toContainText("60 in");

  // Buy for this job (blank = what's left)
  await row.getByText("Buy for this job").click();
  await row.getByRole("button", { name: "Add to job requirements" }).click();
  await expect(row.getByTestId("material-supply")).toContainText("To buy 60 in");

  // Purchasing → Job requirements → put it on a new PO
  await page.goto("/purchasing");
  await page.getByRole("link", { name: "Job requirements to buy" }).click();
  await expect(visible(page, "requirement-row")).toHaveCount(1);
  await expect(visible(page, "requirement-to-buy").first()).toHaveText("60 in");
  await page.getByLabel("Buy BAR-7 — Bar for J-1001").check();
  const buy = formWith(page, "Put on purchase order");
  await buy.getByLabel("Supplier").selectOption({ label: "Midwest Steel" });
  await buy.getByRole("button", { name: "Put on purchase order" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
  const line = visible(page, "po-line").first();
  await expect(line.getByTestId("po-line-jobs")).toContainText("For J-1001: 60 in");

  // Buy 40 more on the same line for stock
  const edit = line.getByTestId("edit-po-line");
  await edit.getByLabel("Quantity (in)").fill("100");
  await edit.getByRole("button", { name: "Save line" }).click();
  await expect(line.getByTestId("po-line-stock")).toHaveText("For stock: 40 in");

  await page.getByRole("button", { name: "Mark as ordered" }).click();
  const r = visible(page, "receive-form").first();
  await r.getByLabel("Lot / heat number").fill("HEAT 9");
  await r.getByLabel("Bin / location").fill("Rack 3");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(line.getByTestId("po-line-jobs")).toContainText("(received 60)");

  // The job got its 60 in; the other 40 in are in stock in Rack 3
  await line.getByRole("link", { name: "J-1001" }).click();
  await expect(visible(page, "job-material-row").first().getByTestId("material-issued")).toContainText("60 in");
  await expect(visible(page, "actual-material")).toContainText("$30.00");
  await page.goto("/inventory");
  await page.getByRole("link", { name: /BAR-7/ }).click();
  await expect(visible(page, "on-hand")).toContainText("40 in");
  await expect(page.getByText("Rack 3")).toBeVisible();
});
