import { expect, test } from "@playwright/test";
import { addUserAndLogIn, formWith, signUpCompany, goMenu } from "./helpers";

test("admin sets up work centers with exact rates", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await goMenu(page, "Engineering", "Work centers");
  const add = formWith(page, "Add work center");
  await add.getByLabel("Work center name").fill("Haas VF-2");
  await add.getByLabel("Standard rate ($/h)").fill("95.5");
  await add.getByRole("button", { name: "Add work center" }).click();
  await expect(page.getByRole("status")).toContainText("Haas VF-2 added");

  const add2 = formWith(page, "Add work center");
  await add2.getByLabel("Work center name").fill("Bad rate");
  await add2.getByLabel("Standard rate ($/h)").fill("ninety");
  await add2.getByRole("button", { name: "Add work center" }).click();
  await expect(page.getByText("Enter a dollar amount like 95 or 95.50.")).toBeVisible();

  const row = page.getByTestId("work-center-row").filter({ hasText: "Haas VF-2" });
  await expect(row).toContainText("$95.50");
  await row.getByRole("link", { name: "Edit" }).click();
  const edit = formWith(page, "Save changes");
  await edit.getByLabel("Standard rate ($/h)").fill("1,200");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit.getByRole("status")).toHaveText("Saved.");
  await page.goto("/work-centers");
  await expect(page.getByTestId("work-center-row").filter({ hasText: "Haas VF-2" })).toContainText("$1,200.00");
});

test("office user manages a customer and its contacts", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  const page = await addUserAndLogIn(browser, admin, "OFFICE");

  await goMenu(page, "Sales", "Customers");
  await page.getByRole("link", { name: "New customer" }).click();
  const form = formWith(page, "Create customer");
  await form.getByLabel("Customer name").fill("Dayton Hydraulics");
  await form.getByLabel("Payment terms").selectOption("NET_45");
  await form.getByLabel("Phone").fill("937-555-0100");
  await form.getByLabel("Address line 1").fill("100 Industrial Pkwy");
  await form.getByLabel("City").fill("Dayton");
  await form.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Dayton Hydraulics" })).toBeVisible();

  const edit = formWith(page, "Save changes");
  await edit.getByLabel("Email").fill("orders@dayton.example");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");

  // Contacts are a grid: the last row adds one, cells are edited in place
  const add = page.getByTestId("add-contact");
  await add.getByLabel("New contact name").fill("Ann Buyer");
  await add.getByLabel("New contact email").fill("ann@dayton.example");
  await add.getByRole("button", { name: "Add contact" }).click();
  const ann = page.getByTestId("contact-row").filter({ has: page.locator('input[value="Ann Buyer"]') });
  await expect(ann).toContainText("Primary"); // the first contact is the primary one
  await ann.getByLabel("Title of Ann Buyer").fill("Purchasing manager");
  await ann.getByLabel("Title of Ann Buyer").press("Enter");
  await expect(ann.getByRole("status")).toHaveText("Contact saved.");
  await add.getByLabel("New contact name").fill("Bob Backup");
  await add.getByRole("button", { name: "Add contact" }).click();
  const bob = page.getByTestId("contact-row").filter({ has: page.locator('input[value="Bob Backup"]') });
  await bob.getByRole("button", { name: "Make primary" }).click();
  await expect(bob).toContainText("Primary");
  await expect(ann.getByRole("button", { name: "Make primary" })).toBeVisible();
  await ann.getByRole("button", { name: "Make primary" }).click();
  await expect(ann.getByRole("button", { name: "Make primary" })).toHaveCount(0);

  await page.getByRole("link", { name: "← Customers" }).click();
  const row = page.getByTestId("customer-row").filter({ hasText: "Dayton Hydraulics" });
  await expect(row).toContainText("Ann Buyer");
  await expect(row).toContainText("Net 45");

  // Office can see work centers but not change them
  await goMenu(page, "Engineering", "Work centers");
  await expect(page.getByRole("button", { name: "Add work center" })).toHaveCount(0);
});

test("shop floor users cannot open customers or work centers", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  const page = await addUserAndLogIn(browser, admin, "SHOP_FLOOR");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sales" })).toHaveCount(0);
  await page.goto("/customers");
  await expect(page.getByText("You don't have access to this page.")).toBeVisible();
  await page.goto("/work-centers");
  await expect(page.getByText("You don't have access to this page.")).toBeVisible();
});

test("one company cannot open another company's customer by its address", async ({ browser }) => {
  const a = await signUpCompany(browser, "Alpha");
  const b = await signUpCompany(browser, "Bravo");
  await b.page.goto("/customers/new");
  const form = formWith(b.page, "Create customer");
  await form.getByLabel("Customer name").fill("Bravo Secret Customer");
  await form.getByRole("button", { name: "Create customer" }).click();
  await expect(b.page.getByRole("heading", { name: "Bravo Secret Customer" })).toBeVisible();
  const url = b.page.url();

  await a.page.goto(url);
  await expect(a.page.getByText("Customer not found.")).toBeVisible();
  await expect(a.page.getByText("Bravo Secret Customer")).toHaveCount(0);
});
