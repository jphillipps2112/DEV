import { expect, test } from "@playwright/test";
import { addPartToQuote, addQuoteQuantity, formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

test("start in Sales orders, search for a sent quote, pull it in; the quote becomes won", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);

  // A sent quote (not won yet)
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const line = await addPartToQuote(page, "VB-1 Rev A — Valve body");
  await addQuoteQuantity(line, "10", "50");
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText(/is sent and locked/)).toBeVisible();

  // Sales orders → New sales order → From a quote
  await goMenu(page, "Sales", "Sales orders");
  await page.getByRole("link", { name: "New sales order" }).click();
  const found = page.getByTestId("quote-to-order");
  await expect(found).toHaveCount(1);
  await page.getByLabel("Search quotes").fill("nothing-like-this");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("from-quote")).toContainText("No sent or won quotes match that search.");
  await page.getByLabel("Search quotes").fill("valve");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("Q-1001");
  await expect(found).toContainText("VB-1 Rev A");
  await found.getByRole("link", { name: "Use this quote" }).click();

  await expect(page.getByRole("heading", { name: "New sales order from Q-1001" })).toBeVisible();
  await expect(page.getByText("it will be marked won when the order is created")).toBeVisible();
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Customer PO").fill("PO-9001");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-02-01");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await expect(page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" })).toBeVisible();

  // The quote is now won, and no longer waiting for an order
  await page.goto("/quotes");
  await expect(page.getByTestId("quote-row").first()).toContainText("Won");
  await page.goto("/sales-orders/new");
  await expect(page.getByTestId("from-quote")).toContainText("No sent or won quotes waiting for an order.");
});
