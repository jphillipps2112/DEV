import { expect, test } from "@playwright/test";
import { addPartToQuote, addQuoteQuantity, addQuoteService, addQuoteStep, formWith, goMenu, setQuoteLineCosts, setUpShop, signUpCompany } from "./helpers";

test("pricing worksheet: what-ifs on a quote line, Cost + markup with a standard labor cost, save", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);

  // The Mill gets a standard labor cost ($30/h) and a machine rate ($40/h); Deburr has neither
  await goMenu(page, "Engineering", "Work centers");
  await page.getByTestId("work-center-row").filter({ hasText: "Mill" }).getByRole("link", { name: "Edit" }).click();
  const wc = formWith(page, "Save changes");
  await wc.getByLabel("Machine and overhead rate ($/h)").fill("40");
  await wc.getByLabel("Standard labor cost ($/h)").fill("30");
  await wc.getByRole("button", { name: "Save changes" }).click();
  await expect(wc.getByRole("status")).toContainText("Saved.");
  await page.goto("/work-centers");
  await expect(page.getByTestId("work-center-row").filter({ hasText: "Mill" })).toContainText("$30.00");

  // Same line as the quote test: 10 pieces price at $58.56 with the Billing rate method, 25% on everything
  await page.goto("/customers");
  await page.getByRole("link", { name: "Dayton Hydraulics" }).click();
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  const line = await addPartToQuote(page, "VB-1 Rev A — Valve body");
  await setQuoteLineCosts(line, { material: "12.3456" });
  await addQuoteStep(line, "Mill ($95.00/h)", "1.5", "6");
  await addQuoteStep(line, "Deburr ($40.00/h)", "", "1.5");
  await addQuoteService(line, { service: "Anodize", perPiece: "2.25", lot: "75" });
  await addQuoteQuantity(line, "10");
  await expect(line.getByTestId("line-prices")).toContainText("10 @ $58.56");
  await expect(line.getByTestId("line-pricing")).toContainText("Billing rate");

  // Open the calculator: Billing rate shows the same price; Deburr has no labor cost yet
  await line.getByRole("button", { name: "Pricing worksheet for line 1" }).click();
  const sheet = page.getByTestId("pricing-worksheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("worksheet-totals")).toContainText("$58.56");
  await expect(sheet.getByTestId("worksheet-no-labor-cost")).toContainText("1 step has no standard labor cost");

  // What-if: Cost + markup. Mill 2.5 h: labor $75, machine $100; Deburr 0.25 h at $40 = $10 labor; no burden.
  // labor 85 × 1.5 = 127.50; machine 100 × 1.3 = 130; material 123.456 at a 20% margin (25% markup) = 154.32;
  // outside 97.50 × 1.15 = 112.125 → 523.945 for 10 = $52.39 each; cost 405.956
  await sheet.getByLabel("Cost + markup").check();
  await sheet.getByLabel("Markup % on Labor").fill("50");
  await sheet.getByLabel(/Markup % on Burden/).fill("0");
  await sheet.getByLabel("Markup % on Machine and overhead").fill("30");
  await sheet.getByLabel("Margin % on Material").fill("20");
  await sheet.getByLabel("Markup % on Outside services (subcontract)").fill("15");
  const totals = sheet.getByTestId("worksheet-totals");
  await expect(totals).toContainText("$52.39");
  await expect(totals).toContainText("$405.96");
  await expect(totals).toContainText("$117.94"); // profit: 523.90 − 405.96
  await expect(sheet.getByLabel("Markup % on Material")).toHaveValue("25");

  // Try another quantity without adding it to the quote
  await sheet.getByLabel("What-if quantity").fill("50");
  await expect(sheet.getByRole("tab", { name: "50 pcs (what-if)" })).toHaveAttribute("aria-selected", "true");
  await sheet.getByRole("tab", { name: "10 pcs" }).click();
  await expect(totals).toContainText("$52.39");

  // Cancel throws the what-if away
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
  await expect(line.getByTestId("line-prices")).toContainText("10 @ $58.56");

  // Do it again and save: the quote line takes the worksheet's price
  await line.getByRole("button", { name: "Pricing worksheet for line 1" }).click();
  await expect(sheet.getByLabel("Billing rate")).toBeChecked();
  await sheet.getByLabel("Cost + markup").check();
  await sheet.getByLabel("Markup % on Labor").fill("50");
  await sheet.getByLabel(/Markup % on Burden/).fill("0");
  await sheet.getByLabel("Markup % on Machine and overhead").fill("30");
  await sheet.getByLabel("Margin % on Material").fill("20");
  await sheet.getByLabel("Markup % on Outside services (subcontract)").fill("15");
  await expect(totals).toContainText("$52.39");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pricing-worksheet.png`, fullPage: false });
  await sheet.getByRole("button", { name: "Save to the quote line" }).click();
  await expect(sheet).toBeHidden();
  await expect(line.getByTestId("line-prices")).toContainText("10 @ $52.39");
  await expect(line.getByTestId("line-pricing")).toContainText("Cost + markup");
  await expect(line.getByTestId("price-row").first()).toContainText("$523.90");
});
