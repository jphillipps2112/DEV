import { expect, test, type Page } from "@playwright/test";
import { goMenu } from "./helpers";

// Next.js keeps recently visited pages hidden in the page, so always target
// the form by its submit button.
const formWith = (page: Page, button: string) =>
  page.locator("form").filter({ has: page.getByRole("button", { name: button }) });

const unique = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

test("a shop signs up, adds a shop-floor user, and that user logs in", async ({ page }) => {
  const id = unique();
  const adminEmail = `owner-${id}@example.com`;
  const operatorEmail = `operator-${id}@example.com`;

  // Sign up a new company
  await page.goto("/signup");
  await page.getByLabel("Company name").fill(`Acme Machining ${id}`);
  await page.getByLabel("Your name").fill("Pat Owner");
  await page.getByLabel("Email").fill(adminEmail);
  await page.getByLabel(/Password/).fill("correct horse battery");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByTestId("company-name")).toHaveText(`Acme Machining ${id}`);

  // Add a Shop Floor user
  await goMenu(page, "Setup", "Users");
  const addForm = formWith(page, "Add user");
  await addForm.getByLabel("Name", { exact: true }).fill("Olga Operator");
  await addForm.getByLabel("Email").fill(operatorEmail);
  await addForm.getByLabel("Role", { exact: true }).selectOption("SHOP_FLOOR");
  await addForm.getByLabel(/Starting password/).fill("operator password 1");
  await addForm.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status")).toContainText("Olga Operator was added");
  await expect(page.getByTestId("member-row")).toHaveCount(2);

  // Log out, log in as the operator
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
  const loginForm = formWith(page, "Log in");
  await loginForm.getByLabel("Email").fill(operatorEmail);
  await loginForm.getByLabel("Password").fill("operator password 1");
  await loginForm.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByText("Olga Operator · Shop Floor")).toBeVisible();

  // Shop Floor users cannot manage users
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Setup" })).toHaveCount(0);
  await page.goto("/settings/users");
  await expect(page.getByText("Only Admins can manage users.")).toBeVisible();
});

test("wrong password is rejected and signed-out visitors are sent to login", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("Email").fill(`nobody-${unique()}@example.com`);
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
});

test("two companies never see each other's users", async ({ browser }) => {
  const signUp = async (name: string) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = `${name.toLowerCase()}-${unique()}@example.com`;
    await page.goto("/signup");
    await page.getByLabel("Company name").fill(`${name} Co ${unique()}`);
    await page.getByLabel("Your name").fill(`${name} Admin`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel(/Password/).fill("correct horse battery");
    await page.getByRole("button", { name: "Create company" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/settings/users");
    return { page, email };
  };
  const a = await signUp("Alpha");
  const b = await signUp("Bravo");
  await expect(a.page.getByTestId("member-row")).toHaveCount(1);
  await expect(a.page.getByText(b.email)).toHaveCount(0);
  await expect(b.page.getByText(a.email)).toHaveCount(0);
});
