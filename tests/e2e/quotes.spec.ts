import { expect, test, type Page } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

async function setUpShop(page: Page) {
  // Work centers
  await page.goto("/work-centers");
  for (const [name, rate] of [["Mill", "95"], ["Deburr", "40"]]) {
    const f = formWith(page, "Add work center");
    await f.getByLabel("Work center name").fill(name);
    await f.getByLabel("Hourly rate ($)").fill(rate);
    await f.getByRole("button", { name: "Add work center" }).click();
    await expect(page.getByRole("status")).toContainText(`${name} added`);
  }
  // Customer + part
  await page.goto("/customers/new");
  const c = formWith(page, "Create customer");
  await c.getByLabel("Customer name").fill("Dayton Hydraulics");
  await c.getByLabel("Address line 1").fill("100 Industrial Pkwy");
  await c.getByLabel("City").fill("Dayton");
  await c.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Dayton Hydraulics" })).toBeVisible();
  await page.getByRole("link", { name: "Add part" }).click();
  const p = formWith(page, "Create part");
  await p.getByLabel("Part number").fill("VB-1");
  await p.getByLabel("Revision").fill("A");
  await p.getByLabel("Description").fill("Valve body");
  await p.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "VB-1 Rev A" })).toBeVisible();
  await page.getByRole("link", { name: "Dayton Hydraulics" }).click();
}

test("build, price, send, print and win a quote", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);

  // Start a quote from the customer page
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();

  // Sending an empty quote is refused
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText("Add at least one part before sending.")).toBeVisible();

  const addLine = formWith(page, "Add part");
  await addLine.getByLabel("Add a part to this quote").selectOption({ label: "VB-1 Rev A — Valve body" });
  await addLine.getByRole("button", { name: "Add part" }).click();
  const line = page.getByTestId("quote-line");
  await expect(line).toHaveCount(1);
  await expect(page.getByText("Add at least one part before sending.")).toHaveCount(0);

  const costs = formWith(page, "Update");
  await costs.getByLabel("Material cost per piece ($)").fill("12.3456");
  await costs.getByLabel("Markup %").fill("25");
  await costs.getByRole("button", { name: "Update" }).click();
  await expect(line.getByRole("status")).toHaveText("Saved.");

  for (const [wc, setup, run] of [["Mill", "1.5", "6"], ["Deburr", "", "1.5"]]) {
    const op = formWith(page, "Add step");
    await op.getByLabel("Work center").selectOption({ label: `${wc} ($${wc === "Mill" ? "95" : "40"}.00/h)` });
    await op.getByLabel("Setup hours").fill(setup);
    await op.getByLabel("Run min/pc").fill(run);
    await op.getByRole("button", { name: "Add step" }).click();
    await expect(line.getByTestId("operation-row").filter({ hasText: wc })).toBeVisible();
  }

  const osp = formWith(page, "Add service");
  await osp.getByLabel("Service").fill("Anodize");
  await osp.getByLabel("Cost per piece ($)").fill("2.25");
  await osp.getByLabel("Lot charge ($)").fill("75");
  await osp.getByRole("button", { name: "Add service" }).click();
  await expect(line.getByTestId("outside-row")).toContainText("Anodize");

  for (const qty of ["10", "100"]) {
    const f = formWith(page, "Add quantity");
    await f.getByLabel("Add quantity").fill(qty);
    await f.getByRole("button", { name: "Add quantity" }).click();
    await expect(line.getByTestId("price-row").filter({ hasText: new RegExp(`^${qty}`) })).toBeVisible();
  }

  // Same numbers as the hand-checked pricing test
  const rows = line.getByTestId("price-row");
  await expect(rows.nth(0)).toContainText("$58.56");
  await expect(rows.nth(0)).toContainText("$585.60");
  await expect(rows.nth(1)).toContainText("$34.09");
  await expect(rows.nth(1)).toContainText("$3,409.00");

  // Override the 10-piece price to a round number
  await rows.nth(0).getByLabel("Price override for quantity 10").fill("60");
  await rows.nth(0).getByRole("button", { name: "Set" }).click();
  await expect(rows.nth(0)).toContainText("calc. $58.56");
  await expect(rows.nth(0)).toContainText("$600.00");

  // Send: the quote locks
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText(/is sent and locked/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add quantity" })).toHaveCount(0);

  // Printable copy shows prices but not costs
  const [print] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Print / PDF" }).click(),
  ]);
  await expect(print.getByText("QUOTE", { exact: true })).toBeVisible();
  await expect(print.getByText("Dayton Hydraulics")).toBeVisible();
  await expect(print.getByTestId("print-row")).toHaveCount(2);
  await expect(print.getByTestId("print-row").nth(0)).toContainText("$60.00");
  await expect(print.getByText("Margin")).toHaveCount(0);
  await expect(print.getByText("Mill")).toHaveCount(0);

  // Win it; the list shows it under Won
  await page.getByRole("button", { name: "Mark won" }).click();
  await expect(page.getByText(/is won and locked/)).toBeVisible();
  await page.getByRole("link", { name: "← Quotes" }).click();
  await page.getByRole("link", { name: "Won" }).click();
  await expect(page.getByTestId("quote-row")).toHaveCount(1);
  await expect(page.getByTestId("quote-row")).toContainText("$600.00");
});

test("one company cannot open another company's quote or its printout", async ({ browser }) => {
  const a = await signUpCompany(browser, "Alpha");
  const b = await signUpCompany(browser, "Bravo");
  await setUpShop(b.page);
  await b.page.getByRole("link", { name: "New quote" }).click();
  await formWith(b.page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(b.page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const url = b.page.url();

  await a.page.goto(url);
  await expect(a.page.getByText("Quote not found.")).toBeVisible();
  await a.page.goto(`${url}/print`);
  await expect(a.page.getByText("Quote not found.")).toBeVisible();
  await expect(a.page.getByText("Dayton Hydraulics")).toHaveCount(0);
});
