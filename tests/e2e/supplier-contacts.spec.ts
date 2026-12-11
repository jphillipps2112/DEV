import { expect, test } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

test("a supplier keeps several contacts; the primary one is printed on purchase orders", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill("Midwest Steel");
  await s.getByLabel("Contact").fill("Lee Sales");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name: "Midwest Steel" })).toBeVisible();

  // The first contact came from the new-supplier form and is the primary one; the header no longer asks for a contact
  const rows = page.getByTestId("supplier-contact-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Primary");
  await expect(page.getByTestId("record-header").getByLabel("Contact", { exact: true })).toHaveCount(0);

  // Add two more, typed into the grid's last row
  const add = page.getByTestId("add-supplier-contact");
  for (const [name, title, email] of [["Pat Accounts", "Accounts payable", "ap@midweststeel.com"], ["Sam Shipping", "Shipping", ""]]) {
    await add.getByLabel("New contact name").fill(name);
    await add.getByLabel("New contact title").fill(title);
    if (email) await add.getByLabel("New contact email").fill(email);
    await add.getByRole("button", { name: "Add contact" }).click();
    await expect(rows.filter({ has: page.getByLabel(`Name of ${name}`) })).toHaveCount(1);
  }
  await expect(rows).toHaveCount(3);

  // Change a phone number in place
  const lee = rows.filter({ has: page.getByLabel("Name of Lee Sales") });
  await lee.getByLabel("Phone of Lee Sales").fill("937-555-0142");
  await lee.getByLabel("Phone of Lee Sales").press("Enter");
  await expect(lee.getByRole("status")).toHaveText("Contact saved.");

  // Pat becomes primary; Sam is deleted
  const pat = rows.filter({ has: page.getByLabel("Name of Pat Accounts") });
  await pat.getByRole("button", { name: "Make primary" }).click();
  await expect(pat).toContainText("Primary");
  await expect(lee.getByRole("button", { name: "Make primary" })).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await rows.filter({ has: page.getByLabel("Name of Sam Shipping") }).getByRole("button", { name: "Delete" }).click();
  await expect(rows).toHaveCount(2);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/supplier.png`, fullPage: true });

  // The suppliers list shows the primary contact; a PO prints "Attn: Pat Accounts"
  await page.goto("/suppliers");
  await expect(page.getByTestId("supplier-row").filter({ hasText: "Midwest Steel" })).toContainText("Pat Accounts");
  await page.getByRole("link", { name: "Midwest Steel" }).click();
  await page.getByRole("link", { name: "New purchase order" }).click();
  await formWith(page, "Start purchase order").getByRole("button", { name: "Start purchase order" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
  await page.goto(page.url() + "/print");
  await expect(page.getByTestId("print-attn")).toHaveText("Attn: Pat Accounts");
});
