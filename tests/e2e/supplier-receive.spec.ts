import { expect, test } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

test("supplier screen: Create PO, then Receive material lists the supplier's open lines from every PO", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("ea");
  await f.getByLabel(/^Cost per/).fill("2");
  await f.getByLabel("Part number").fill("SHCS-1/4");
  await f.getByLabel("Description").fill("Cap screw");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "SHCS-1/4" })).toBeVisible();

  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill("Fastenal Depot");
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name: "Fastenal Depot" })).toBeVisible();
  const supplierUrl = page.url();

  await page.getByRole("link", { name: "Receive material" }).click();
  await expect(page.getByTestId("receive-lines")).toContainText("Nothing to receive");

  // Two ordered POs (one line each) and a draft that isn't offered
  for (const qty of ["100", "40", "7"]) {
    await page.goto(supplierUrl);
    await page.getByRole("link", { name: "Create PO" }).click();
    await formWith(page, "Start purchase order").getByRole("button", { name: "Start purchase order" }).click();
    await expect(page.getByRole("heading", { name: /PO-100/ })).toBeVisible();
    const add = page.getByTestId("add-po-line").filter({ visible: true });
    const item = add.getByLabel("Item");
    await item.selectOption((await item.locator("option", { hasText: /^SHCS-1\/4/ }).getAttribute("value"))!);
    await add.getByLabel("Quantity").fill(qty);
    await add.getByRole("button", { name: "Add line" }).click();
    await expect(page.getByTestId("po-line").filter({ visible: true })).toHaveCount(1);
    if (qty !== "7") await page.getByRole("button", { name: "Mark as ordered" }).click();
    if (qty !== "7") await expect(page.getByRole("button", { name: "Back to draft" })).toBeVisible();
  }

  await page.goto(supplierUrl);
  await page.getByRole("link", { name: "Receive material" }).click();
  await expect(page.getByRole("heading", { name: "Receive material from Fastenal Depot" })).toBeVisible();
  const lines = page.getByTestId("receive-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("PO-1001");
  await expect(lines.nth(1)).toContainText("PO-1002");

  // Part of the first, all of the second
  let r = lines.nth(0).getByTestId("receive-form");
  await r.getByLabel("Receive (ea)").fill("60");
  await r.getByLabel("Lot / heat number").fill("L-1");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(lines.nth(0)).toContainText("40 ea");
  r = lines.nth(1).getByTestId("receive-form");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(lines).toHaveCount(1);

  await page.goto("/inventory");
  await expect(page.getByText("SHCS-1/4").first()).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "SHCS-1/4" })).toContainText("100");
});
