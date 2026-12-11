import { expect, test, type Page } from "@playwright/test";
import { addQuickPart, formWith, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

async function quickJob(page: Page, what: string, due: string) {
  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await jf.getByLabel("Quick job (no part record)").check();
  await jf.getByLabel("What is being made").fill(what);
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill(due);
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-100/ })).toBeVisible();
  // 6 in of bar each: none in stock, so 60 in becomes a job requirement.
  await searchAndAdd(page, "BAR-7", { within: page.getByTestId("material-add"), qty: "6" });
  await expect(page.getByTestId("job-material-row").filter({ visible: true }).filter({ hasText: "BAR-7" })).toHaveCount(1);
}

test("PO line buttons: SEARCH JOB REQUIREMENTS combines jobs into one line per part; QUICK PART for a job", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill("BAR-7");
  await f.getByLabel("Description").fill("Bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-7" })).toBeVisible();
  await quickJob(page, "Spacer", "2099-03-01");
  await quickJob(page, "Collar", "2099-04-01");

  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill("Midwest Steel");
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await page.getByRole("link", { name: "Create PO" }).click();
  await formWith(page, "Start purchase order").getByRole("button", { name: "Start purchase order" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();

  await page.getByRole("button", { name: /^Search job requirements/ }).click();
  const dialog = page.getByTestId("requirement-search").filter({ visible: true });
  await expect(dialog.getByTestId("requirement-option")).toHaveCount(2);
  await dialog.getByLabel(/^Search/).fill("collar");
  await expect(dialog.getByTestId("requirement-option")).toHaveCount(0); // the job's part isn't searched, its material is
  await dialog.getByLabel(/^Search/).fill("bar-7");
  await expect(dialog.getByTestId("requirement-option")).toHaveCount(2);
  await dialog.getByLabel("Tick all shown").check();
  await dialog.getByRole("button", { name: "Add 2 to this PO" }).click();
  await expect(dialog).toHaveCount(0);

  const lines = page.getByTestId("po-line").filter({ visible: true });
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText("BAR-7 — Bar");
  await expect(lines.first().getByLabel("Quantity (in)")).toHaveValue("120");
  await expect(lines.first().getByTestId("po-line-jobs")).toContainText("For J-1001: 60 in");
  await expect(lines.first().getByTestId("po-line-jobs")).toContainText("For J-1002: 60 in");
  // Nothing left waiting.
  await expect(page.getByRole("button", { name: "Search job requirements", exact: true })).toBeVisible();

  // QUICK PART: a one-off item bought for one job.
  await addQuickPart(page, { what: "Saw blade", qty: "1", price: "45", job: "J-1002" });
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1).getByTestId("po-line-jobs")).toContainText("For J-1002: 1 ea");
});
