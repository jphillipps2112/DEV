import { expect, test, type Page } from "@playwright/test";
import { addQuickQuoteLine, addQuoteQuantity, addQuoteService, formWith, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

async function addSupplier(page: Page, name: string) {
  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill(name);
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("estimating: ask suppliers for a quote's bar stock and heat treat, then use the prices on the quote", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await addSupplier(page, "Valley Metals");
  await addSupplier(page, "Midwest Steel");
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel("Buy unit").selectOption("bar");
  await f.getByLabel("in per bar").fill("144");
  await f.getByLabel(/^Cost per/).fill("86.40");
  await f.getByLabel("Part number").fill("CRS-1.0");
  await f.getByLabel("Description").fill("1 in cold rolled bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "CRS-1.0" })).toBeVisible();

  // A quote for 10 and 100 pins: 6 in of bar each and a heat treat.
  await page.goto("/quotes/new");
  const start = formWith(page, "Start quote");
  await start.getByLabel("Customer").selectOption({ label: "Dayton Hydraulics" });
  await start.getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const line = await addQuickQuoteLine(page, "Pin");
  for (const qty of ["10", "100"]) await addQuoteQuantity(line, qty);
  await searchAndAdd(page, "CRS-1.0", { within: line.getByTestId("quote-material-add"), qty: "6" });
  const bar = line.getByTestId("quote-material-row").filter({ hasText: "CRS-1.0" });
  await expect(bar).toHaveCount(1);
  await addQuoteService(line, { service: "Heat treat", lot: "50" });

  // Ask for prices on the bar: 600 in for the largest quantity → 5 bars (144 in each).
  await bar.getByRole("button", { name: "Ask for prices" }).click();
  let dialog = page.getByTestId("ask-prices").filter({ visible: true });
  await expect(dialog.getByLabel("Quantity to ask for (bar)")).toHaveValue("5");
  await expect(dialog.getByLabel("Note for the supplier")).toHaveValue("For quote Q-1001: 10, 100 pcs");
  await dialog.getByRole("button", { name: "Start the RFQ" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Tick at least one supplier");
  await dialog.getByLabel("Valley Metals").check();
  await dialog.getByLabel("Midwest Steel").check();
  await dialog.getByRole("button", { name: "Start the RFQ" }).click();
  await expect(dialog.getByTestId("ask-prices-done")).toContainText("Added to RFQ-1001");
  await dialog.getByRole("button", { name: "Back to the quote" }).click();
  await expect(bar.getByTestId("row-rfqs")).toContainText("RFQ-1001 · draft · 0 of 2 priced");

  // The heat treat goes onto the same draft RFQ.
  const heat = line.getByTestId("outside-row");
  await heat.getByRole("button", { name: "Ask for prices" }).click();
  dialog = page.getByTestId("ask-prices").filter({ visible: true });
  await expect(dialog.getByLabel("Quantity to ask for (ea)")).toHaveValue("100");
  await expect(dialog.getByLabel("Put it on").locator("option").nth(1)).toHaveText(/^RFQ-1001 \(draft: /);
  await dialog.getByLabel("Put it on").selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Add to the RFQ" }).click();
  await expect(dialog.getByTestId("ask-prices-done")).toContainText("Added to RFQ-1001");
  await dialog.getByRole("link", { name: "Open RFQ-1001" }).click();

  // The RFQ: send it, enter the replies.
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toBeVisible();
  const lines = page.getByTestId("rfq-line").filter({ visible: true });
  await expect(lines).toHaveCount(2);
  await expect(lines.first().getByTestId("rfq-line-jobs")).toContainText("Quote Q-1001 (material)");
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByTestId("rfq-replies")).toBeVisible();
  for (const [name, bars, heatPrice] of [["Valley Metals", "79.20", ""], ["Midwest Steel", "82.80", "1.75"]]) {
    await page.getByTestId("rfq-replies").locator("summary", { hasText: name }).click();
    const form = page.getByRole("form", { name: `${name}'s prices` });
    await form.getByLabel(`${name} price, line 1`).fill(bars);
    if (heatPrice) await form.getByLabel(`${name} price, line 2`).fill(heatPrice);
    await form.getByRole("button", { name: `Save ${name}'s prices` }).click();
    await expect(page.getByTestId("rfq-quote").filter({ hasText: `$${bars}` })).toHaveCount(1);
  }
  // Estimating lines are never ordered: no "Create purchase orders".
  await expect(page.getByRole("button", { name: "Create purchase orders" })).toHaveCount(0);
  // Use the heat treat price from the RFQ page.
  const heatRow = page.getByTestId("rfq-compare-row").nth(1);
  await heatRow.getByRole("button", { name: "Use on Q-1001" }).click();
  await expect(heatRow.getByRole("status")).toContainText("Put $1.75/pc (Midwest Steel) on the quote");

  // Back on the quote: the bar's lowest price, $79.20/bar = $0.55/in; "Use" puts it on the material.
  await page.getByRole("link", { name: "Q-1001" }).first().click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  await page.getByRole("button", { name: "Open all sections" }).click();
  await expect(bar.getByTestId("row-rfq-best")).toContainText("$79.2/bar Valley Metals = $0.55/in");
  await bar.getByRole("button", { name: "Use $0.55" }).click();
  await expect(bar.getByLabel(/^Unit cost for/)).toHaveValue("0.55");
  await expect(line.getByTestId("materials-section")).toContainText("1 · $3.30/pc");
  await expect(heat.getByLabel("Cost per piece ($)")).toHaveValue("1.75");
  await expect(heat.getByLabel("Vendor")).toHaveValue("Midwest Steel");

  // Done with it: close the RFQ by hand.
  await bar.getByTestId("row-rfqs").getByRole("link", { name: "RFQ-1001" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Close RFQ" }).click();
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toContainText("Closed");
});
