import { expect, test, type Page } from "@playwright/test";
import { addEmployee, clockOn, formWith, setUpShop, signUpCompany, stopTime } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

async function purchasedPart(page: Page, number: string, unit: string, cost: string, backflush: boolean) {
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption(unit);
  await f.getByLabel(/^Cost per/).fill(cost);
  if (backflush) await f.getByLabel("Taking it out of stock for jobs").selectOption("BACKFLUSH");
  await f.getByLabel("Part number").fill(number);
  await f.getByLabel("Description").fill(number);
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: number })).toBeVisible();
  const r = formWith(page, "Receive");
  await r.getByLabel(`Quantity (${unit})`).fill("100");
  await r.getByLabel(`Cost per ${unit} ($)`).fill(cost);
  await r.getByLabel("Lot / heat number").fill(`${number}-LOT1`);
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(visible(page, "on-hand")).toContainText(`100 ${unit}`);
}

test("material is backflushed when its step is done, and issued and returned by hand", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // Mill, Deburr; customer Dayton Hydraulics

  await purchasedPart(page, "BAR-1", "in", "0.50", true);
  await purchasedPart(page, "SCR-1", "ea", "0.10", false);

  // PIN-9: Mill (step 10) uses 6 in of bar; 2 screws, by hand
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  await f.getByLabel("Part number").fill("PIN-9");
  await f.getByLabel("Description").fill("Pin");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "PIN-9" })).toBeVisible();
  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: "Mill" });
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(visible(page, "routing-row")).toHaveCount(1);
  for (const [num, qty] of [["BAR-1", "6"], ["SCR-1", "2"]]) {
    const add = formWith(page, "Add component");
    const select = add.getByLabel("Component");
    await select.selectOption((await select.locator("option", { hasText: new RegExp(`^${num} —`) }).getAttribute("value"))!);
    await add.getByLabel(/^Qty per/).fill(qty);
    if (num === "BAR-1") await add.getByLabel("Used at step").selectOption({ label: "Step 10 · Mill" });
    await add.getByRole("button", { name: "Add component" }).click();
    await expect(visible(page, "bom-row").filter({ hasText: num })).toHaveCount(1);
  }

  // Job for 10
  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  const part = jf.getByLabel("Part", { exact: true });
  await part.selectOption((await part.locator("option", { hasText: /^PIN-9/ }).getAttribute("value"))!);
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill("2099-03-01");
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  const rows = visible(page, "job-material-row");
  await expect(rows.first().getByTestId("material-issued")).toContainText("0 in");

  // Screws by hand: issue 25 (suggested 20, typed 25), return 5
  const screws = rows.nth(1).getByTestId("issue-form");
  await expect(screws.getByLabel("Quantity (ea)")).toHaveValue("20");
  await screws.getByLabel("Quantity (ea)").fill("25");
  await screws.getByRole("button", { name: "Issue" }).click();
  await expect(rows.nth(1).getByTestId("material-issued")).toContainText("25 ea");
  const back = rows.nth(1).getByTestId("issue-form");
  await back.getByLabel("Issue or return").selectOption("return");
  await back.getByLabel("Quantity (ea)").fill("5");
  await back.getByRole("button", { name: "Return" }).click();
  await expect(rows.nth(1).getByTestId("material-issued")).toContainText("20 ea");

  // The mill step is run on the shop floor with 10 good and finished: 60 in of bar backflushed
  const jobUrl = page.url();
  await addEmployee(page, { badge: "7", name: "Pat", workCenters: ["Mill"] });
  await page.goto("/shop-floor");
  const card = visible(page, "queue-item").first();
  await clockOn(card, "7", "", "Production");
  await stopTime(card, { good: "10", finish: true });
  await expect(page.getByText("Nothing to work on here.")).toBeVisible();
  await page.goto(jobUrl);
  await expect(visible(page, "job-step-row").first()).toContainText("Done · 10 good");
  await expect(rows.first().getByTestId("material-issued")).toContainText("60 in");
  // 60 × 0.50 + 20 × 0.10 = 32.00
  await expect(visible(page, "actual-material")).toContainText("$32.00");

  // Stock shows it went out of the lot, for the job
  await page.goto("/inventory");
  await expect(page.getByTestId("stock-row").filter({ hasText: "BAR-1" })).toContainText("40 in");
  await expect(page.getByTestId("stock-row").filter({ hasText: "SCR-1" })).toContainText("80 ea");
});
