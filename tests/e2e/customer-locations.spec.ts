import { expect, test } from "@playwright/test";
import { formWith, goMenu, signUpCompany } from "./helpers";

test("customer locations, contacts at a location, and the quote's contact and address", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await goMenu(page, "Sales", "Customers");
  await page.getByRole("link", { name: "New customer" }).click();
  const form = formWith(page, "Create customer");
  await form.getByLabel("Customer name").fill("Dayton Hydraulics");
  await form.getByLabel("Address line 1").fill("100 Industrial Pkwy");
  await form.getByLabel("City").fill("Dayton");
  await form.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Dayton Hydraulics" })).toBeVisible();

  // The address became the default location, Main
  const main = page.getByTestId("location-row").filter({ has: page.locator('input[value="Main"]') });
  await expect(main).toContainText("Default");
  await expect(main.getByLabel("Address line 1 for Main")).toHaveValue("100 Industrial Pkwy");

  // Add a second location from the grid's last row
  const add = page.getByTestId("add-location");
  await add.getByLabel("New location name").fill("Plant 2");
  await add.getByLabel("New address line 1").fill("50 River Rd");
  await add.getByLabel("New city").fill("Miamisburg");
  await add.getByLabel("New state").fill("OH");
  await add.getByLabel("New state").press("Enter");
  const plant2 = page.getByTestId("location-row").filter({ has: page.locator('input[value="Plant 2"]') });
  await expect(plant2).toBeVisible();
  // Edit a cell in place
  await plant2.getByLabel("ZIP for Plant 2").fill("45342");
  await plant2.getByLabel("ZIP for Plant 2").press("Enter");
  await expect(plant2.getByRole("status")).toHaveText("Saved");

  // Contacts: Ann at Main (primary, the first one), Sam at Plant 2
  const addContact = page.getByTestId("add-contact");
  await addContact.getByLabel("New contact name").fill("Ann Buyer");
  await addContact.getByRole("button", { name: "Add contact" }).click();
  const ann = page.getByTestId("contact-row").filter({ has: page.locator('input[value="Ann Buyer"]') });
  await expect(ann).toContainText("Primary");
  await expect(ann.getByLabel("Location of Ann Buyer")).toHaveValue(/.+/);
  await addContact.getByLabel("New contact name").fill("Sam Receiving");
  await addContact.getByLabel("New contact location").selectOption({ label: "Plant 2 — 50 River Rd, Miamisburg, OH 45342" });
  await addContact.getByRole("button", { name: "Add contact" }).click();
  const sam = page.getByTestId("contact-row").filter({ has: page.locator('input[value="Sam Receiving"]') });
  await expect(sam.getByLabel("Location of Sam Receiving").locator("option:checked")).toHaveText(/^Plant 2/);

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/customer.png`, fullPage: true });

  // A new quote starts with the primary contact and their location's address
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const header = page.getByTestId("quote-contact");
  await expect(header.getByLabel("Contact")).toHaveValue(/.+/);
  await expect(header.getByLabel("Address line 1")).toHaveValue("100 Industrial Pkwy");

  // Picking Sam fills in Plant 2's address
  await header.getByLabel("Contact").selectOption({ label: "Sam Receiving (Plant 2)" });
  await expect(header.getByLabel("Address line 1")).toHaveValue("50 River Rd");
  await expect(header.getByLabel("City")).toHaveValue("Miamisburg");

  // Typed over on the quote only
  await header.getByLabel("Address line 2").fill("Door 3");
  await header.getByLabel("Address line 2").press("Enter");
  await expect(page.getByTestId("quote-address").getByRole("status")).toHaveText("Saved.");

  // Printed with the contact and the address
  const print = await page.context().newPage();
  await print.goto(page.url() + "/print");
  const printed = print.getByTestId("print-address");
  await expect(printed).toContainText("Attn: Sam Receiving");
  await expect(printed).toContainText("50 River Rd");
  await expect(printed).toContainText("Door 3");
  await expect(printed).toContainText("Miamisburg, OH, 45342");
  await print.close();

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/quote-contact.png`, fullPage: true });
});
