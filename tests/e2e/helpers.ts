import { expect, type Browser, type Page } from "@playwright/test";

export const unique = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

// Next.js keeps recently visited pages hidden in the page, so target forms by their submit button.
export const formWith = (page: Page, button: string | RegExp) =>
  page.locator("form").filter({ has: page.getByRole("button", { name: button }) });

/** Signs up a fresh company in its own browser context and returns the logged-in page. */
export async function signUpCompany(browser: Browser, name = "Acme") {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const id = unique();
  const email = `admin-${id}@example.com`;
  await page.goto("/signup");
  const form = formWith(page, "Create company");
  await form.getByLabel("Company name").fill(`${name} ${id}`);
  await form.getByLabel("Your name").fill(`${name} Admin`);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel(/Password/).fill("correct horse battery");
  await form.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  return { page, email, id };
}

/** Adds a user from the Users page, then returns a new logged-in page for them. */
export async function addUserAndLogIn(browser: Browser, admin: Page, role: "OFFICE" | "SHOP_FLOOR") {
  const email = `${role.toLowerCase()}-${unique()}@example.com`;
  await admin.goto("/settings/users");
  const form = formWith(admin, "Add user");
  await form.getByLabel("Name", { exact: true }).fill(`${role} Person`);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Role", { exact: true }).selectOption(role);
  await form.getByLabel(/Starting password/).fill("starting password 1");
  await form.getByRole("button", { name: "Add user" }).click();
  await expect(admin.getByRole("status")).toContainText("was added");

  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  const login = formWith(page, "Log in");
  await login.getByLabel("Email").fill(email);
  await login.getByLabel("Password").fill("starting password 1");
  await login.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  return page;
}
