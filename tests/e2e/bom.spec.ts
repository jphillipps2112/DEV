import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany, searchAndAdd } from "./helpers";

async function newPart(page: Page, p: { number: string; desc: string; purchased?: { stock: string; buy?: string; per?: string; cost: string } }) {
  await page.goto("/parts/new");
  const form = formWith(page, "Create part");
  if (p.purchased) {
    await form.getByLabel(/^Purchased/).check();
    await form.getByLabel("Stock unit").selectOption(p.purchased.stock);
    if (p.purchased.buy) {
      await form.getByLabel("Buy unit").selectOption(p.purchased.buy);
      await form.getByLabel(`${p.purchased.stock} per ${p.purchased.buy}`).fill(p.purchased.per!);
    }
    await form.getByLabel(/^Cost per/).fill(p.purchased.cost);
  } else {
    await form.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  }
  await form.getByLabel("Part number").fill(p.number);
  await form.getByLabel("Description").fill(p.desc);
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: p.number })).toBeVisible();
}

async function addComponent(page: Page, number: string, qty: string) {
  await searchAndAdd(page, number, { button: "Add component", qty });
}

test("build a multi-level assembly with routing; loops are refused", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // work centers Mill and Deburr

  await newPart(page, { number: "RB-1.0", desc: "Round bar 1.0 in", purchased: { stock: "in", buy: "bar", per: "144", cost: "86.40" } });
  await newPart(page, { number: "SH-10GA", desc: "10 ga sheet", purchased: { stock: "sheet", cost: "120" } });
  await newPart(page, { number: "PART-B", desc: "Shaft" });
  await addComponent(page, "RB-1.0", "6");
  await expect(page.getByTestId("bom-row").filter({ visible: true })).toHaveCount(1);
  await newPart(page, { number: "PART-C", desc: "Bracket" });
  await addComponent(page, "SH-10GA", "0.25");
  await expect(page.getByTestId("bom-row").filter({ visible: true })).toHaveCount(1);
  await newPart(page, { number: "PART-A", desc: "Assembly" });
  await addComponent(page, "PART-B", "1");
  await expect(page.getByTestId("bom-row").filter({ visible: true })).toHaveCount(1);
  await addComponent(page, "PART-C", "2");
  await expect(page.getByTestId("bom-row").filter({ visible: true })).toHaveCount(2);

  // Routing: an in-house step and an outside service, then reorder
  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: "Mill" });
  await step.getByLabel("Setup hours").fill("1.5");
  await step.getByLabel("Run min/pc").fill("12");
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByTestId("routing-row").filter({ visible: true })).toHaveCount(1);
  const out = formWith(page, "Add step");
  await out.getByLabel("Outside service").check();
  await out.getByLabel("Service", { exact: true }).fill("Black oxide");
  await out.getByLabel("Cost/pc ($)").fill("0.85");
  await out.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByTestId("routing-row").filter({ visible: true })).toHaveCount(2);
  // The next step starts as an in-house work center again.
  await expect(formWith(page, "Add step").getByLabel("In-house work center")).toBeChecked();
  await page.getByTestId("routing-row").filter({ visible: true }).nth(1).getByRole("button", { name: "Move up" }).click();
  const routing = page.getByTestId("routing-row").filter({ visible: true });
  await expect(routing.first().getByLabel("Service")).toHaveValue("Black oxide");
  // Edit in place: the mill's run time 12 → 10, the outside cost 0.85 → 0.9
  await routing.nth(1).getByLabel("Run min/pc").fill("10");
  await routing.nth(1).getByLabel("Run min/pc").press("Enter");
  await expect(routing.nth(1).getByRole("status")).toHaveText("Saved.");
  await routing.first().getByLabel("Cost/pc ($)").fill("0.9");
  await routing.first().getByLabel("Cost/pc ($)").press("Tab");
  await expect(routing.first().getByRole("status")).toHaveText("Saved.");
  await page.reload();
  await expect(routing.nth(1).getByLabel("Run min/pc")).toHaveValue("10");
  await expect(routing.first().getByLabel("Cost/pc ($)")).toHaveValue("0.9");

  // All levels: 6 in bar under B, 0.5 sheet under C; $3.60 + $60.00 = $63.60
  const rows = page.getByTestId("exploded-row").filter({ visible: true });
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText("RB-1.0");
  await expect(rows.nth(1)).toContainText("6 in");
  await expect(rows.nth(3)).toContainText("0.5 sheet");
  await expect(page.getByTestId("material-cost").filter({ visible: true })).toHaveText("$63.60");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/part.png`, fullPage: true });

  // Change a quantity: 3 brackets → 0.75 sheet → $90 + $3.60
  const cRow = page.getByTestId("bom-row").filter({ visible: true }).filter({ hasText: "PART-C" });
  await cRow.getByLabel("Quantity per").fill("3");
  await cRow.getByLabel("Quantity per").press("Enter");
  await expect(page.getByTestId("material-cost").filter({ visible: true })).toHaveText("$93.60");

  // B is used in A; putting A inside B would be a loop
  await page.getByTestId("bom-row").filter({ visible: true }).getByRole("link", { name: "PART-B" }).click();
  await expect(page.getByRole("heading", { name: "PART-B" })).toBeVisible();
  await expect(page.getByTestId("part-used-in").filter({ visible: true })).toContainText("PART-A");
  await page.getByRole("button", { name: "Add component", exact: true }).click();
  const dialog = page.getByTestId("part-search").filter({ visible: true });
  await dialog.getByLabel("Search for a part").fill("PART-A");
  await dialog.getByLabel("Qty per").fill("1");
  await dialog.getByRole("button", { name: "Add PART-A" }).click();
  await expect(dialog.getByRole("alert")).toContainText("That would make the part contain itself");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("bom-row").filter({ visible: true })).toHaveCount(1);

  // Purchased parts have no routing or BOM, just "used in"
  await page.getByTestId("bom-row").filter({ visible: true }).getByRole("link", { name: "RB-1.0" }).click();
  await expect(page.getByRole("heading", { name: "RB-1.0" })).toBeVisible();
  await expect(page.getByTestId("part-routing").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId("part-bom").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId("part-used-in").filter({ visible: true })).toContainText("PART-B");
});
