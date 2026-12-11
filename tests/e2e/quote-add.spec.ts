import { expect, test } from "@playwright/test";
import { addQuickQuoteLine, formWith, openPartSearch, setUpShop, signUpCompany } from "./helpers";

test("quote: QUICK QUOTE with quantity and price, PART SEARCH by words, filters and keyboard", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // Dayton Hydraulics with VB-1 Rev A "Valve body"

  // A product class and two more parts: a shop part in that class, and another customer's part
  await page.goto("/settings/product-classes");
  const addClass = page.getByTestId("add-product-class");
  await addClass.getByLabel("New product class").fill("Spacers");
  await addClass.getByRole("button", { name: "Add class" }).click();
  await expect(page.getByTestId("product-class-row")).toHaveCount(1);
  await page.goto("/parts/new");
  const shopPart = formWith(page, "Create part");
  await shopPart.getByLabel("Part number").fill("SP-10");
  await shopPart.getByLabel("Description").fill("Aluminum spacer");
  await shopPart.getByLabel("Product class").selectOption({ label: "Spacers" });
  await shopPart.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "SP-10" })).toBeVisible();

  await page.goto("/customers");
  await page.getByRole("link", { name: "Dayton Hydraulics" }).click();
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  await expect(page.getByTestId("quote-lines")).toContainText("Use Quick quote or Part search below.");

  // QUICK QUOTE: a mistake is explained, then the line arrives with its quantity and price
  await page.getByRole("button", { name: "Quick quote" }).click();
  const quick = page.getByTestId("quick-quote");
  await quick.getByLabel("What is being made").fill("Bracket per sketch");
  await quick.getByLabel("Your price ($ each)").fill("42.50");
  await quick.getByRole("button", { name: "Add to quote" }).click();
  await expect(quick).toContainText("Enter the quantity this price is for.");
  await quick.getByRole("button", { name: "Close" }).click();
  const line = await addQuickQuoteLine(page, "Bracket per sketch", "CUST-7", { qty: "25", price: "42.50" });
  await expect(line.getByTestId("price-row")).toContainText("$1,062.50");

  // PART SEARCH: everything this customer can have, then narrowed by words, by class and by whose parts
  const dialog = await openPartSearch(page);
  const rows = dialog.getByTestId("part-search-row");
  await expect(rows).toHaveCount(2);
  await dialog.getByLabel("Search for a part").fill("valve");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("VB-1 Rev A");
  await dialog.getByLabel("Search for a part").fill("");
  await dialog.getByLabel("Product class").selectOption({ label: "Spacers" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("SP-10");
  await expect(rows).toContainText("Shop part");
  await dialog.getByLabel("Product class").selectOption({ label: "All product classes" });
  await dialog.getByLabel("Whose parts").selectOption({ label: "Only Dayton Hydraulics’s parts" });
  await expect(rows).toHaveCount(1);
  await dialog.getByLabel("Whose parts").selectOption({ label: "Dayton Hydraulics’s parts and shop parts" });
  await dialog.getByLabel("Search for a part").fill("zzz");
  await expect(dialog).toContainText("No parts match.");
  // Columns sort (click again to reverse); parts already added keep "Added ✓" whatever the order
  await dialog.getByLabel("Search for a part").fill("");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("SP-10"); // best match / part number order
  await dialog.getByRole("button", { name: "Description" }).click();
  await expect(rows.nth(0)).toContainText("Aluminum spacer");
  await dialog.getByRole("button", { name: "Customer" }).click();
  await expect(rows.nth(0)).toContainText("VB-1 Rev A"); // "Dayton Hydraulics" before "Shop part"
  await dialog.getByRole("button", { name: "Customer" }).click();
  await expect(rows.nth(0)).toContainText("SP-10");
  await dialog.getByRole("button", { name: "Add SP-10", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("SP-10 added to the quote.");
  await dialog.getByRole("button", { name: "Part" , exact: true }).click();
  await expect(rows.filter({ hasText: "SP-10" })).toContainText("Added ✓");
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/part-search.png` });
  }

  // Keyboard: type, arrow down to the second result, Enter adds it; the window stays open for more
  await dialog.getByLabel("Search for a part").fill("a"); // "Valve body" and "Aluminum spacer"
  await expect(rows).toHaveCount(2);
  await dialog.getByLabel("Search for a part").press("ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  const second = (await rows.nth(1).locator("td").nth(1).textContent())!;
  await dialog.getByLabel("Search for a part").press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(`${second} added to the quote.`);
  await expect(rows.nth(1)).toContainText("Added ✓");
  await dialog.getByRole("button", { name: "Add VB-1 Rev A", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("VB-1 Rev A added to the quote.");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("quote-line")).toHaveCount(4);
});
