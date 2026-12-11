import { expect, test } from "@playwright/test";
import { addQuickPart, formWith, signUpCompany } from "./helpers";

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

  const lines = page.getByTestId("po-line").filter({ visible: true });
  // One-time buy
  await addQuickPart(page, { what: "1/2 in end mill", qty: "2", unit: "ea", price: "38.50" });
  await expect(lines).toHaveCount(1);

  // Into the part master: needs a part number
  await addQuickPart(page, { what: "Special lock nut", qty: "10", price: "1.20", partNumber: "" }, false);
  await expect(page.getByTestId("quick-part")).toContainText("Give it a part number");
  await page.getByTestId("quick-part").getByLabel("Part number").fill("NUT-9");
  await page.getByTestId("quick-part").getByRole("button", { name: "Add to PO" }).click();
  await expect(page.getByTestId("quick-part")).toHaveCount(0);
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1)).toContainText("NUT-9 — Special lock nut");

  await page.goto("/parts");
  await expect(page.getByTestId("part-row")).toHaveCount(1);
  await expect(page.getByTestId("part-row")).toContainText("NUT-9");
  await expect(page.getByTestId("part-row")).toContainText("Purchased");
});
