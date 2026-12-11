import { expect, test } from "@playwright/test";
import { addPartToQuote, addQuoteQuantity, addQuoteService, addQuoteStep, formWith, setQuoteLineCosts, setUpShop, signUpCompany } from "./helpers";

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

  const line = await addPartToQuote(page, "VB-1 Rev A — Valve body");
  await expect(page.getByText("Add at least one part before sending.")).toHaveCount(0);

  // Everything is typed into the grid: costs on the line's row, then steps, services and quantities under it
  await setQuoteLineCosts(line, { material: "12.3456", markup: "25" });
  await addQuoteStep(line, "Mill ($95.00/h)", "1.5", "5");
  await addQuoteStep(line, "Deburr ($40.00/h)", "", "1.5");
  await addQuoteService(line, { service: "Anodize", perPiece: "2.25", lot: "75" });
  await expect(line.getByTestId("outside-row")).toHaveCount(1);
  for (const qty of ["10", "100"]) await addQuoteQuantity(line, qty);

  // Change a step in place: Mill run time 5 → 6 min (edited cells save on Enter)
  const mill = line.getByTestId("operation-row").filter({ hasText: "Mill" });
  await mill.getByLabel("Run min/pc").fill("6");
  await mill.getByLabel("Run min/pc").press("Enter");
  await expect(mill.getByRole("status")).toHaveText("Saved.");
  await expect(line.getByTestId("line-prices")).toContainText("10 @ $58.56");

  // Same numbers as the hand-checked pricing test
  const rows = line.getByTestId("price-row");
  await expect(rows.nth(0)).toContainText("$58.56");
  await expect(rows.nth(0)).toContainText("$585.60");
  await expect(rows.nth(1)).toContainText("$34.09");
  await expect(rows.nth(1)).toContainText("$3,409.00");

  // Override the 10-piece price to a round number
  await rows.nth(0).getByLabel("Price override for quantity 10").fill("60");
  await rows.nth(0).getByLabel("Price override for quantity 10").press("Tab");
  await expect(rows.nth(0)).toContainText("calc. $58.56");
  await expect(rows.nth(0)).toContainText("$600.00");

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/quote.png`, fullPage: true });
  // Opening the quote again: every section starts closed
  await page.reload();
  await expect(line.getByTestId("operation-row")).toHaveCount(0);
  await expect(line.getByTestId("price-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Open all sections" }).click();
  await expect(line.getByTestId("operation-row")).toHaveCount(2);
  // Sections close and open: one by its bar, all with "Close all sections" / "Open all sections"
  const routingBar = line.getByTestId("routing-section").getByRole("button", { name: /^Routing/ });
  await expect(routingBar).toContainText("2 in-house · 1 outside");
  await routingBar.click();
  await expect(line.getByTestId("operation-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Close all sections" }).click();
  await expect(line.getByTestId("price-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Open all sections" }).click();
  await expect(line.getByTestId("operation-row")).toHaveCount(2);
  await expect(line.getByTestId("price-row")).toHaveCount(2);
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
