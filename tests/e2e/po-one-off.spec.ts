import { expect, test } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

test("PO one-off items: a one-time buy stays off the part master; ticking Add to part master makes a purchased part", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill("Tool Supply");
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await page.getByRole("link", { name: "Create PO" }).click();
  await formWith(page, "Start purchase order").getByRole("button", { name: "Start purchase order" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();

  const add = page.getByTestId("add-po-line").filter({ visible: true });
  const lines = page.getByTestId("po-line").filter({ visible: true });
  // One-time buy
  await add.getByLabel("What").fill("1/2 in end mill");
  await add.getByLabel("Quantity").fill("2");
  await add.getByLabel("Unit", { exact: true }).fill("ea");
  await add.getByLabel("Price ($)").fill("38.50");
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(lines).toHaveCount(1);

  // Into the part master: needs a part number
  await add.getByLabel("What").fill("Special lock nut");
  await add.getByLabel("Add to part master").check();
  await add.getByLabel("Quantity").fill("10");
  await add.getByLabel("Price ($)").fill("1.20");
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(add).toContainText("Give it a part number");
  await add.getByLabel("Part number").fill("NUT-9");
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1)).toContainText("NUT-9 — Special lock nut");

  await page.goto("/parts");
  await expect(page.getByTestId("part-row")).toHaveCount(1);
  await expect(page.getByTestId("part-row")).toContainText("NUT-9");
  await expect(page.getByTestId("part-row")).toContainText("Purchased");
});
