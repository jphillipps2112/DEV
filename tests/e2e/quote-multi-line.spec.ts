import { expect, test } from "@playwright/test";
import { addPartToQuote, addQuickQuoteLine, addQuoteQuantity, formWith, setQuoteLineCosts, setUpShop, signUpCompany } from "./helpers";

test("one quote with several lines: each priced on its own, printed together, and each becomes a job", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // customer Dayton Hydraulics with part VB-1 Rev A; ends on the customer page

  // A second part for the same customer
  await page.getByRole("link", { name: "Add part" }).click();
  const p = formWith(page, "Create part");
  await p.getByLabel("Part number").fill("VB-2");
  await p.getByLabel("Revision").fill("A");
  await p.getByLabel("Description").fill("Valve cap");
  await p.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "VB-2 Rev A" })).toBeVisible();
  await page.getByRole("link", { name: "Dayton Hydraulics" }).click();

  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const lines = page.getByTestId("quote-line");

  // Lines 1 and 2: existing parts
  for (const label of ["VB-1 Rev A — Valve body", "VB-2 Rev A — Valve cap"]) await addPartToQuote(page, label);
  // Line 3: a quick line
  await addQuickQuoteLine(page, "Bracket per sketch", "CUST-77");
  await expect(lines).toHaveCount(3);

  // Price each line separately: material + 25% markup, or a typed price
  for (const [i, material] of [[0, "10"], [1, "4"]] as const) await setQuoteLineCosts(lines.nth(i), { material, markup: "25" });
  for (const [i, qty, price] of [[0, "10", ""], [0, "50", ""], [1, "20", ""], [2, "50", "12.50"]] as const) {
    await addQuoteQuantity(lines.nth(i), qty, price);
  }
  // 10 × 1.25 = 12.50; 4 × 1.25 = 5.00; quick line as typed
  await expect(lines.nth(0).getByTestId("price-row")).toHaveCount(2);
  await expect(lines.nth(0).getByTestId("price-row").nth(0)).toContainText("$125.00");
  await expect(lines.nth(0).getByTestId("price-row").nth(1)).toContainText("$625.00");
  await expect(lines.nth(1).getByTestId("price-row")).toContainText("$100.00");
  await expect(lines.nth(2).getByTestId("price-row")).toContainText("$625.00");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/quote-multi.png`, fullPage: true });

  // Send; the printout shows every quantity of every line
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText(/is sent and locked/)).toBeVisible();
  const [print] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Print / PDF" }).click(),
  ]);
  await expect(print.getByTestId("print-row")).toHaveCount(4);
  for (const t of ["VB-1", "VB-2", "CUST-77"]) await expect(print.getByText(t).first()).toBeVisible();
  await print.close();

  // Won: one job per line ordered
  await page.getByRole("button", { name: "Mark won" }).click();
  const convert = formWith(page, "Create sales order");
  const conv = convert.getByTestId("convert-line");
  await expect(conv).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await conv.nth(i).getByLabel(/^Promise date for/).fill("2099-02-01");
  }
  await convert.getByRole("button", { name: "Create sales order" }).click();
  // One sales order with three lines, each with its job
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await expect(page.getByTestId("so-line")).toHaveCount(3);
  await expect(page.getByTestId("so-total")).toContainText("$850.00");
  await expect(page.getByTestId("so-line-progress").first()).toHaveText("Released");
  await page.goto("/jobs");
  await expect(page.getByTestId("job-row")).toHaveCount(3);
  await expect(page.getByTestId("job-row").filter({ hasText: "VB-1" })).toContainText("10");
  await expect(page.getByTestId("job-row").filter({ hasText: "VB-2" })).toContainText("$100.00");
  await expect(page.getByTestId("job-row").filter({ hasText: "CUST-77" })).toContainText("$625.00");
});
