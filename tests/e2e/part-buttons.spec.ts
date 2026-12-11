import { expect, test } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

test("part screen: Create quote, Create sales order, Create stock job and Create purchase order start with the part", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // ends on Dayton Hydraulics, with VB-1 Rev A (their part)
  // A second customer, who must not be offered for Dayton's part
  await page.goto("/customers/new");
  const c = formWith(page, "Create customer");
  await c.getByLabel("Customer name").fill("Toledo Tool");
  await c.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Toledo Tool" })).toBeVisible();
  // A supplier
  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill("Midwest Steel");
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name: "Midwest Steel" })).toBeVisible();

  const openPart = async () => {
    await page.goto("/parts");
    await page.getByRole("link", { name: "VB-1" }).first().click();
    await expect(page.getByRole("heading", { name: "VB-1 Rev A" })).toBeVisible();
  };
  const buttons = page.getByTestId("part-create");

  // Create quote: Dayton is the only customer offered; the part is the first line
  await openPart();
  await buttons.getByRole("link", { name: "Create quote" }).click();
  await expect(page.getByTestId("starting-part")).toContainText("VB-1 Rev A");
  const q = formWith(page, "Start quote");
  await expect(q.getByLabel("Customer").locator("option")).toHaveText(["Choose a customer…", "Dayton Hydraulics"]);
  await q.getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  await expect(page.getByTestId("quote-line")).toHaveCount(1);
  await expect(page.getByTestId("quote-line")).toContainText("VB-1");

  // Create sales order: the part is ready in the add row
  await openPart();
  await buttons.getByRole("link", { name: "Create sales order" }).click();
  const o = formWith(page, "Create sales order");
  await expect(o.getByLabel("Customer", { exact: true }).locator("option:checked")).toHaveText("Dayton Hydraulics");
  await o.getByLabel("Customer PO").fill("PO-9");
  await o.getByLabel("Promise date (what you commit to)").fill("2099-05-01");
  await o.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  // The part search opens by itself with the part typed in
  let dialog = page.getByTestId("part-search").filter({ visible: true });
  await expect(dialog.getByLabel("Search for a part")).toHaveValue("VB-1");
  await dialog.getByLabel("Quantity").fill("40");
  await dialog.getByLabel("Unit price ($)").fill("9.50");
  await dialog.getByRole("button", { name: "Add VB-1 Rev A" }).click();
  await expect(dialog.getByRole("status")).toContainText("added to the order");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("so-line")).toHaveCount(1);
  await expect(page.getByTestId("so-total")).toContainText("$380.00");

  // Create stock job: Stock only, the part chosen
  await openPart();
  await buttons.getByRole("link", { name: "Create stock job" }).click();
  await expect(page.getByRole("heading", { name: "New stock job" })).toBeVisible();
  await expect(page.getByTestId("from-sales-order")).toHaveCount(0);
  const j = formWith(page, "Create job");
  await expect(j.getByLabel("Stock only")).toBeChecked();
  await expect(j.getByTestId("job-part-chosen")).toContainText("VB-1 Rev A");
  await j.getByLabel("Quantity to make for stock").fill("20");
  await j.getByLabel("Due date").fill("2099-07-01");
  await j.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByTestId("job-quantity").filter({ visible: true })).toContainText("All for stock");

  // Create purchase order (a made part can be bought too): choose the supplier, the part is ready in the add row
  await openPart();
  await buttons.getByRole("link", { name: "Create purchase order" }).click();
  const p = formWith(page, "Start purchase order");
  await p.getByLabel("Supplier").selectOption({ label: "Midwest Steel" });
  await p.getByRole("button", { name: "Start purchase order" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
  dialog = page.getByTestId("part-search").filter({ visible: true });
  await expect(dialog.getByLabel("Search for a part")).toHaveValue("VB-1");
  await dialog.getByLabel("Quantity").fill("5");
  await dialog.getByLabel("Unit price ($)").fill("7");
  await dialog.getByRole("button", { name: "Add VB-1 Rev A" }).click();
  await expect(dialog.getByRole("status")).toContainText("added to the PO");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("po-line").filter({ visible: true })).toHaveCount(1);
});
