import { expect, test, type Page } from "@playwright/test";
import { addPartToQuote, addQuoteQuantity, formWith, goMenu, lineRow, signUpCompany } from "./helpers";

async function newPart(page: Page, p: { number: string; rev?: string; desc: string; purchased?: { stock: string; buy?: string; per?: string; cost?: string } }) {
  await page.goto("/parts/new");
  const form = formWith(page, "Create part");
  if (p.purchased) {
    await form.getByLabel(/^Purchased/).check();
    await form.getByLabel("Stock unit").selectOption(p.purchased.stock);
    if (p.purchased.buy) {
      await form.getByLabel("Buy unit").selectOption(p.purchased.buy);
      await form.getByLabel(`${p.purchased.stock} per ${p.purchased.buy}`).fill(p.purchased.per!);
    }
    if (p.purchased.cost) await form.getByLabel(/^Cost per/).fill(p.purchased.cost);
  } else {
    await form.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  }
  await form.getByLabel("Part number").fill(p.number);
  if (p.rev) await form.getByLabel("Revision").fill(p.rev);
  await form.getByLabel("Description").fill(p.desc);
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: p.number })).toBeVisible();
}

// The owner's case: ABC-123 Rev A made from cold rolled bar. Adding it to a quote brings the bar in as a
// material, which is then changed on the quote only; the won quote's job takes the quote's materials.
test("a quoted part brings its materials; they are edited on the quote and go to the job", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await page.goto("/work-centers");
  const wc = formWith(page, "Add work center");
  await wc.getByLabel("Work center name").fill("Lathe");
  await wc.getByLabel("Standard rate ($/h)").fill("80");
  await wc.getByRole("button", { name: "Add work center" }).click();
  await expect(page.getByRole("status")).toContainText("Lathe added");
  await goMenu(page, "Sales", "Customers");
  await page.getByRole("link", { name: "New customer" }).click();
  await formWith(page, "Create customer").getByLabel("Customer name").fill("Dayton Hydraulics");
  await formWith(page, "Create customer").getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Dayton Hydraulics" })).toBeVisible();

  await newPart(page, { number: "CRS-1.0", desc: "1 in cold rolled bar", purchased: { stock: "in", buy: "bar", per: "144", cost: "86.40" } });
  await newPart(page, { number: "ABC-123", rev: "A", desc: "TEST" });
  const comp = formWith(page, "Add component");
  const select = comp.getByLabel("Component");
  await select.selectOption((await select.locator("option", { hasText: /^CRS-1\.0 —/ }).getAttribute("value"))!);
  await comp.getByLabel(/^Qty per/).fill("6");
  await comp.getByRole("button", { name: "Add component" }).click();
  await expect(page.getByTestId("bom-row").filter({ visible: true })).toHaveCount(1);
  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: "Lathe" });
  await step.getByLabel("Run min/pc").fill("5");
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByTestId("routing-row").filter({ visible: true })).toHaveCount(1);

  // Quote it: routing AND the bar come in
  await goMenu(page, "Sales", "Quotes");
  await page.getByRole("link", { name: "New quote" }).click();
  const start = formWith(page, "Start quote");
  await start.getByLabel("Customer").selectOption({ label: "Dayton Hydraulics" });
  await start.getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const line = await addPartToQuote(page, "ABC-123 Rev A — TEST (shop part)");
  await expect(line.getByTestId("operation-row")).toHaveCount(1);
  const mats = line.getByTestId("materials-section");
  await expect(mats).toContainText("1 · $3.60/pc");
  const bar = line.getByTestId("quote-material-row").filter({ hasText: "CRS-1.0 — 1 in cold rolled bar" });
  await expect(bar.getByLabel(/^Quantity per piece for/)).toHaveValue("6");
  await expect(bar).toContainText("$3.60");
  await expect(lineRow(line).getByTestId("line-material")).toContainText("$3.60from materials");

  // Change it on the quote: 6.5 in at $0.70 = $4.55
  await bar.getByLabel(/^Quantity per piece for/).fill("6.5");
  await bar.getByLabel(/^Unit cost for/).fill("0.70");
  await bar.getByLabel(/^Unit cost for/).press("Enter");
  await expect(lineRow(line).getByTestId("line-material")).toContainText("$4.55");

  // Add a typed-in material: 1 ea of saw blade wear at $0.25 → $4.80
  const add = line.getByTestId("add-quote-material");
  await add.getByLabel("Material part").selectOption({ label: "Something else (type it in)" });
  await add.getByLabel("Material description").fill("Saw blade wear");
  await add.getByLabel("Qty per piece").fill("1");
  await add.getByLabel("Material unit cost ($)").fill("0.25");
  await add.getByRole("button", { name: "Add material" }).click();
  await expect(line.getByTestId("quote-material-row")).toHaveCount(2);
  await expect(line.getByTestId("materials-total")).toContainText("$4.80");

  // The part master is unchanged
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/quote-materials.png`, fullPage: true });
  const quoteUrl = page.url();
  await lineRow(line).getByRole("link", { name: "ABC-123 Rev A" }).click();
  await expect(page.getByTestId("bom-row").filter({ visible: true }).getByLabel(/^Quantity per/)).toHaveValue("6");

  // Win it and make the job: the job's materials are the quote's
  await page.goto(quoteUrl);
  await addQuoteQuantity(page.getByTestId("quote-line").first(), "10");
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await page.getByRole("button", { name: "Mark won" }).click();
  await expect(page.getByText(/is won and locked/)).toBeVisible();
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for ABC-123 Rev A").fill("10");
  await convert.getByLabel("Promise date for ABC-123 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  const jobMats = page.getByTestId("job-material-row");
  await expect(jobMats).toHaveCount(2);
  await expect(jobMats.filter({ hasText: "CRS-1.0" }).getByLabel(/^Quantity per piece/)).toHaveValue("6.5");
  await expect(jobMats.filter({ hasText: "Saw blade wear" })).toBeVisible();
});
