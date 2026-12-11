import { expect, test, type Page } from "@playwright/test";
import { formWith, goMenu, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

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
  await searchAndAdd(page, "BAR-7", { within: page.getByTestId("material-add"), qty: "6" }); // 60 in, none in stock
  await expect(page.getByTestId("job-material-row").filter({ visible: true }).filter({ hasText: "BAR-7" })).toHaveCount(1);
}

test("receiving: a numbered receiver for a delivery; a partial delivery fills the earliest-due job first", async ({ browser }) => {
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
  await quickJob(page, "Spacer", "2099-04-01"); // J-1001, due later
  await quickJob(page, "Collar", "2099-03-01"); // J-1002, due first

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
  await dialog.getByLabel("Tick all shown").check();
  await dialog.getByRole("button", { name: "Add 2 to this PO" }).click();
  await expect(page.getByTestId("po-line").filter({ visible: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Mark as ordered" }).click();
  await expect(page.getByRole("link", { name: "Create receiver" })).toBeVisible();

  await goMenu(page, "Purchasing", "Receiving");
  await expect(page.getByRole("heading", { name: "Receiving" })).toBeVisible();
  const waiting = page.getByTestId("waiting-row").filter({ visible: true });
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText("PO-1001");
  await expect(waiting).toContainText("J-1001, J-1002");
  await waiting.getByRole("link", { name: "Create receiver" }).click();

  const form = page.getByTestId("receiver-form");
  await expect(page.getByRole("heading", { name: /New receiver for PO-1001/ })).toBeVisible();
  await form.getByRole("button", { name: "Save receiver" }).click();
  await expect(form.getByRole("alert").first()).toContainText("at least one line");
  await form.getByLabel("Packing slip number").fill("PS 4471");
  await form.getByLabel(/^Received now, line 10/).fill("80");
  await form.getByLabel(/^Lot \/ heat number, line 10/).fill("HEAT 9");
  await form.getByLabel(/^Bin \/ location, line 10/).fill("Rack 3");
  await form.getByRole("button", { name: "Save receiver" }).click();

  await expect(page.getByRole("heading", { name: "RCV-1001" })).toBeVisible();
  await expect(page.getByTestId("record-header").filter({ visible: true })).toContainText("PS 4471");
  const line = page.getByTestId("receiver-line").filter({ visible: true });
  await expect(line).toContainText("80 in");
  await expect(line).toContainText("HEAT 9");
  await expect(line.getByTestId("receiver-line-to")).toHaveText("J-1002: 60 in · J-1001: 20 in");

  // Still waiting for 40 in; the receiver is listed; the PO links to it.
  await goMenu(page, "Purchasing", "Receiving");
  await expect(page.getByTestId("waiting-row").filter({ visible: true })).toContainText("40 in to come");
  await expect(page.getByTestId("receiver-row").filter({ visible: true })).toContainText("RCV-1001");
  await page.getByLabel("Search receiving").fill("ps 4471");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("waiting-row").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId("receiver-row").filter({ visible: true })).toHaveCount(1);
  await page.getByTestId("receiver-row").filter({ visible: true }).getByRole("link", { name: "PO-1001" }).click();
  await expect(page.getByRole("link", { name: "RCV-1001" })).toBeVisible();
  await expect(page.getByText("Partly received")).toBeVisible();
});
