import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany, searchAndAdd } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

async function barWithStock(page: Page) {
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill("BAR-7");
  await f.getByLabel("Description").fill("Bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-7" })).toBeVisible();
  const r = formWith(page, "Receive");
  await r.getByLabel(/^Quantity \(/).fill("100");
  await r.getByLabel(/^Cost per/).fill("0.50");
  await r.getByLabel("Lot / heat number").fill("HEAT 5");
  await r.getByLabel("Bin / location").fill("Rack 1");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(visible(page, "on-hand")).toContainText("100");
}

test("job materials: status per line, Reserve stock & request the rest, Part search and Quick material", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await barWithStock(page);

  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await jf.getByLabel("Quick job (no part record)").check();
  await jf.getByLabel("What is being made").fill("Spacer");
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill("2099-03-01");
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(visible(page, "job-materials")).toContainText("No materials yet.");

  // PART SEARCH: 6 in each = 60 in, reserved from the 100 in stock.
  await searchAndAdd(page, "BAR-7", { within: page.getByTestId("material-add"), qty: "6" });
  const bar = visible(page, "job-material-row").filter({ hasText: "BAR-7" });
  await expect(bar.getByTestId("material-state")).toHaveText("Ready to issue");
  await expect(bar.getByTestId("material-reserved")).toHaveText("Reserved: 60 in");

  // QUICK MATERIAL: typed in, so Purchasing is asked for it.
  await page.getByRole("button", { name: "Quick material" }).click();
  const q = page.getByTestId("quick-material");
  await q.getByLabel("Material", { exact: true }).fill("Loctite 242");
  await q.getByLabel("Qty per piece").fill("0.1");
  await q.getByLabel("Unit", { exact: true }).fill("bottle");
  await q.getByRole("button", { name: "Add material" }).click();
  await expect(page.getByTestId("quick-material")).toHaveCount(0);
  const glue = visible(page, "job-material-row").filter({ hasText: "Loctite 242" });
  await expect(glue.getByTestId("material-state")).toHaveText("To buy");
  await expect(glue.getByTestId("material-to-buy")).toContainText("To buy: 1 bottle");

  // 12 in each now: 120 in needed, 60 in not covered.
  await bar.getByLabel("Quantity per piece (in)").fill("12");
  await bar.getByLabel("Quantity per piece (in)").press("Enter");
  await expect(bar).toContainText("Saved.");
  await page.reload();
  await expect(bar.getByTestId("material-state")).toHaveText("Needs action");
  await expect(bar.getByTestId("material-uncovered")).toHaveText("Not covered: 60 in");
  await expect(visible(page, "material-count-needs_action")).toHaveText("1");
  // Only the uncovered line offers "Ask Purchasing to buy", for exactly what isn't covered.
  await expect(bar.getByRole("button", { name: "Ask Purchasing to buy 60 in" })).toBeVisible();
  await expect(glue.getByRole("button", { name: /^Ask Purchasing to buy/ })).toHaveCount(0);

  // One button: the other 40 in of stock is reserved, Purchasing is asked for the last 20 in.
  await page.getByRole("button", { name: /Reserve stock & request the rest/ }).click();
  await expect(page.getByTestId("reserve-stock").getByRole("status")).toHaveText(
    "Reserved stock for 1 material and asked Purchasing to buy 1 item.",
  );
  await expect(bar.getByTestId("material-state")).toHaveText("To buy");
  await expect(bar.getByTestId("material-reserved")).toHaveText("Reserved: 100 in");
  await expect(bar.getByTestId("material-to-buy")).toContainText("To buy: 20 in");
  await expect(visible(page, "material-count-needs_action")).toHaveText("0");
  await expect(visible(page, "material-count-to_buy")).toHaveText("2");
  await expect(page.getByRole("button", { name: /^Ask Purchasing to buy/ }).filter({ visible: true })).toHaveCount(0);

  // 13 in each: 10 in more. Ask Purchasing for it on the line, skipping stock.
  await bar.getByLabel("Quantity per piece (in)").fill("13");
  await bar.getByLabel("Quantity per piece (in)").press("Enter");
  await expect(bar).toContainText("Saved.");
  await page.reload();
  await bar.getByRole("button", { name: "Ask Purchasing to buy 10 in" }).click();
  await expect(bar.getByTestId("material-to-buy")).toContainText("To buy: 30 in");
  await expect(bar.getByTestId("material-state")).toHaveText("To buy");
});
