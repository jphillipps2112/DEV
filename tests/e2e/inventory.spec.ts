import { expect, test } from "@playwright/test";
import { addUserAndLogIn, formWith, signUpCompany } from "./helpers";

test("choose valuation, receive bar stock with heat numbers, adjust, and see it on the inventory list", async ({ browser }) => {
  const { page } = await signUpCompany(browser);

  // Valuation: FIFO, chosen before any stock moves
  await page.goto("/settings/company");
  const v = page.getByTestId("valuation");
  await v.getByLabel("Value stock at").selectOption("FIFO");
  await v.getByRole("button", { name: "Save" }).click();
  await expect(v.getByText("Saved.")).toBeVisible();

  // Bar stock bought by the bar (144 in), reorder at 200 in
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel("Buy unit").selectOption("bar");
  await f.getByLabel("in per bar").fill("144");
  await f.getByLabel(/^Cost per/).fill("86.40");
  await f.getByLabel("Reorder point").fill("200");
  await f.getByLabel("Part number").fill("BAR-1");
  await f.getByLabel("Description").fill("1 in 1018 bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-1" })).toBeVisible();

  const stock = page.getByTestId("part-stock").filter({ visible: true });
  await expect(stock.getByTestId("on-hand")).toContainText("0 in");

  // Receive 2 bars at $86.40 (heat 4471), then 144 in at $0.90 (heat 5120)
  let r = formWith(page, "Receive");
  await r.getByLabel("Quantity (bar)").fill("2");
  await r.getByLabel("Cost per bar ($)").fill("86.40");
  await r.getByLabel("Lot / heat number").fill("HEAT 4471");
  await r.getByLabel("Cert note").fill("MTR on file");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(stock.getByTestId("on-hand")).toContainText("288 in");
  r = formWith(page, "Receive");
  await r.getByLabel("In in").check();
  await r.getByLabel("Quantity (in)").fill("144");
  await r.getByLabel("Cost per in ($)").fill("0.90");
  await r.getByLabel("Lot / heat number").fill("HEAT 5120");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(stock.getByTestId("on-hand")).toContainText("432 in");
  // FIFO value: 288 × 0.60 + 144 × 0.90 = 172.80 + 129.60
  await expect(stock.getByTestId("stock-value")).toHaveText("$302.40");
  await expect(stock.getByTestId("lot-row")).toHaveCount(2);

  // Scrap 250 in from the oldest heat → 38 in of HEAT 4471 left; below the reorder point
  const a = formWith(page, "Adjust");
  await a.getByLabel("Quantity (in)").fill("250");
  await a.getByLabel("From lot").selectOption({ label: "HEAT 4471 · 288 left" });
  await a.getByLabel("Reason").fill("Scrap: rusted");
  await a.getByRole("button", { name: "Adjust" }).click();
  await expect(stock.getByTestId("on-hand")).toContainText("182 in");
  await expect(stock.getByTestId("on-hand")).toContainText("Reorder");
  // 38 × 0.60 + 144 × 0.90 = 22.80 + 129.60
  await expect(stock.getByTestId("stock-value")).toHaveText("$152.40");
  await expect(stock.getByTestId("lot-row").first()).toContainText("38 of 288");

  // Not enough stock is refused, and explained
  const a2 = formWith(page, "Adjust");
  await a2.getByLabel("Quantity (in)").fill("500");
  await a2.getByLabel("Reason").fill("Count");
  await a2.getByRole("button", { name: "Adjust" }).click();
  await expect(page.getByText("Only 182 in on hand.")).toBeVisible();

  // Inventory list
  await page.goto("/inventory");
  await expect(page.getByTestId("stock-row")).toHaveCount(1);
  await expect(page.getByTestId("stock-row")).toContainText("182 in");
  await expect(page.getByTestId("table-total-value")).toHaveText("$152.40");

  // The method is now fixed
  await page.goto("/settings/company");
  await expect(page.getByText("Fixed now that stock has been received or used.")).toBeVisible();

  // Shop Floor sees quantities, not money
  const floor = await addUserAndLogIn(browser, page, "SHOP_FLOOR");
  await floor.goto("/inventory");
  await expect(floor.getByTestId("stock-row")).toContainText("182 in");
  await expect(floor.getByTestId("table-total-value")).toHaveCount(0);
  await expect(floor.getByText("$")).toHaveCount(0);
});
