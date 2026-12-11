import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

async function purchasedPart(page: Page, number: string, stock?: { qty: string; lot: string; bin: string }) {
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption(number.startsWith("BAR") ? "in" : "ea");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill(number);
  await f.getByLabel("Description").fill(number);
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: number })).toBeVisible();
  if (stock) {
    const r = formWith(page, "Receive");
    await r.getByLabel(/^Quantity \(/).fill(stock.qty);
    await r.getByLabel(/^Cost per/).fill("0.50");
    await r.getByLabel("Lot / heat number").fill(stock.lot);
    await r.getByLabel("Bin / location").fill(stock.bin);
    await r.getByRole("button", { name: "Receive" }).click();
    await expect(visible(page, "on-hand")).toContainText(stock.qty);
  }
}

test("check stock & pull: bar from stock by lot and bin, screws to purchasing, pull ticket for the operator", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await purchasedPart(page, "BAR-7", { qty: "100", lot: "HEAT 5", bin: "Rack 1" });
  await purchasedPart(page, "SCR-7");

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
  for (const [num, per] of [["BAR-7", "6"], ["SCR-7", "2"]]) {
    const add = formWith(page, "Add material");
    const part = add.getByLabel("Part", { exact: true });
    await part.selectOption((await part.locator("option", { hasText: new RegExp(`^${num}`) }).getAttribute("value"))!);
    await add.getByLabel(/^Qty per piece/).fill(per);
    await add.getByRole("button", { name: "Add material" }).click();
    await expect(visible(page, "job-material-row").filter({ hasText: num })).toHaveCount(1);
  }

  await page.getByRole("link", { name: "Check stock & pull material" }).click();
  const rows = visible(page, "pull-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("60 in · lot HEAT 5 · bin Rack 1");
  await expect(rows.nth(1).getByLabel(/^What to do with/)).toHaveValue("BUY"); // none in stock
  await page.getByRole("button", { name: "Pull material" }).click();

  await expect(visible(page, "pulled-note")).toBeVisible();
  const mats = visible(page, "job-material-row");
  await expect(mats.first().getByTestId("material-issued")).toContainText("60 in");
  await expect(mats.nth(1).getByTestId("material-supply")).toContainText("To buy 20 ea");

  await page.goto("/purchasing/requirements");
  await expect(visible(page, "requirement-row")).toHaveCount(1);
  await expect(visible(page, "requirement-row").first()).toContainText("SCR-7");

  await page.goto(page.url().replace(/\/purchasing\/requirements$/, "") + "/jobs");
  await page.getByRole("link", { name: "J-1001" }).first().click();
  const ticketHref = await page.getByRole("link", { name: "Pull ticket" }).getAttribute("href");
  await page.goto(ticketHref!);
  const ticket = page.getByTestId("pull-ticket-row");
  await expect(ticket.first()).toContainText("Lot HEAT 5 · bin Rack 1");
  await expect(ticket.first()).toContainText("60 in");
  await expect(ticket.nth(1)).toContainText("20 ea requested from purchasing");
});
