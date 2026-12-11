import { expect, test } from "@playwright/test";
import { addUserAndLogIn, formWith, setUpShop, signUpCompany } from "./helpers";

test("set up alternates, machine rates, employees with work centers, PIN and pay classes; pay is Admin-only", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // Mill $95, Deburr $40

  // An alternates group, and a second mill in it
  await page.goto("/work-centers");
  const g = formWith(page, "Add group");
  await g.getByLabel("New group").fill("3-axis mills");
  await g.getByRole("button", { name: "Add group" }).click();
  await expect(page.getByTestId("wc-group")).toHaveCount(1);
  const add = formWith(page, "Add work center");
  await add.getByLabel("Work center name").fill("Mill 2");
  await add.getByLabel("Hourly rate ($)").fill("105");
  await add.getByLabel("Machine and overhead rate ($/h)").fill("55");
  await add.getByLabel("Alternates group").selectOption({ label: "3-axis mills" });
  await add.getByRole("button", { name: "Add work center" }).click();
  await expect(page.getByTestId("work-center-row").filter({ hasText: "Mill 2" })).toContainText("$55.00");

  // Put the first mill in the group too, with its own machine rate
  await page.getByTestId("work-center-row").filter({ hasText: /^Mill\b(?! 2)/ }).getByRole("link", { name: "Edit" }).click();
  const edit = formWith(page, "Save changes");
  await edit.getByLabel("Machine and overhead rate ($/h)").fill("40");
  await edit.getByLabel("Alternates group").selectOption({ label: "3-axis mills" });
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/work-centers$/);
  await expect(page.getByTestId("wc-group")).toContainText("Mill, Mill 2");

  // An employee who may run both mills, with a PIN
  await page.getByRole("link", { name: "Employees" }).click();
  await page.getByRole("link", { name: "Add employee" }).click();
  const e = formWith(page, "Add employee");
  await e.getByLabel("Badge number").fill("104");
  await e.getByLabel("Name").fill("Maria Lopez");
  await e.getByLabel("Pay rate ($/hour)").fill("28.50");
  await e.getByLabel("Mill (3-axis mills)", { exact: true }).check();
  await e.getByLabel("Mill 2 (3-axis mills)").check();
  await e.getByLabel("PIN (4–8 digits)").fill("12");
  await e.getByRole("button", { name: "Add employee" }).click();
  await expect(page.getByText("A PIN is 4 to 8 digits.")).toBeVisible();
  const e2 = formWith(page, "Add employee");
  await e2.getByLabel("Badge number").fill("104");
  await e2.getByLabel("Name").fill("Maria Lopez");
  await e2.getByLabel("Pay rate ($/hour)").fill("28.50");
  await e2.getByLabel("Mill (3-axis mills)", { exact: true }).check();
  await e2.getByLabel("Mill 2 (3-axis mills)").check();
  await e2.getByLabel("PIN (4–8 digits)").fill("4321");
  await e2.getByRole("button", { name: "Add employee" }).click();
  await expect(page).toHaveURL(/\/employees$/);
  const row = page.getByTestId("employee-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Mill, Mill 2");
  await expect(row).toContainText("$28.50/h");
  await expect(row).toContainText("PIN set");

  // Edit: Deburr only; the PIN is kept
  await row.getByRole("link", { name: "Edit" }).click();
  const ed = formWith(page, "Save changes");
  await expect(ed.getByLabel("Mill 2 (3-axis mills)")).toBeChecked();
  await ed.getByLabel("Mill (3-axis mills)", { exact: true }).uncheck();
  await ed.getByLabel("Mill 2 (3-axis mills)").uncheck();
  await ed.getByLabel("Deburr").check();
  await ed.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/employees$/);
  await expect(row).toContainText("Deburr");
  await expect(row).toContainText("PIN set");

  // Pay classes and burden
  await page.getByRole("link", { name: "Pay classes & burden" }).click();
  const classes = page.getByTestId("rate-class-row");
  await expect(classes).toHaveCount(3);
  await expect(classes.nth(1).getByLabel("Pay class name")).toHaveValue("Overtime");
  await classes.nth(1).getByLabel("Multiplier for Overtime").fill("1.75");
  await classes.nth(1).getByRole("button", { name: "Save" }).click();
  await expect(classes.nth(1).getByRole("status")).toHaveText("Saved.");
  const nc = page.getByTestId("add-rate-class");
  await nc.getByLabel("New pay class").fill("Holiday");
  await nc.getByLabel("Multiplier").fill("2.5");
  await nc.getByRole("button", { name: "Add pay class" }).click();
  await expect(classes).toHaveCount(4);
  const b = page.getByTestId("burden-form");
  await b.getByLabel("Labor burden %").fill("30");
  await b.getByRole("button", { name: "Save" }).click();
  await expect(b.getByText("Saved.")).toBeVisible();

  // Office sees employees and their work centers, but no pay and no changes
  const office = await addUserAndLogIn(browser, page, "OFFICE");
  await office.goto("/employees");
  await expect(office.getByTestId("employee-row")).toContainText("Maria Lopez");
  await expect(office.getByText("$28.50")).toHaveCount(0);
  await expect(office.getByRole("link", { name: "Add employee" })).toHaveCount(0);
  await office.goto("/employees/pay");
  await expect(office.getByText("You don't have access")).toBeVisible();

  // Shop Floor can't open the employee list
  const floor = await addUserAndLogIn(browser, page, "SHOP_FLOOR");
  await floor.goto("/employees");
  await expect(floor.getByText("You don't have access")).toBeVisible();
});
