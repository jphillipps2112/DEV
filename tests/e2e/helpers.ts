import { expect, type Browser, type Locator, type Page } from "@playwright/test";

export const unique = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

// Next.js keeps recently visited pages hidden in the page, so target forms by their submit button.
// Grid add rows (tbody[data-add-row]) count as forms too: their boxes and button sit in the row.
export const formWith = (page: Page, button: string | RegExp) =>
  page.locator("form, [data-add-row]").filter({ has: page.getByRole("button", { name: button, exact: true }), visible: true });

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

/** Creates two work centers, a customer and a part; ends on the customer page. */
export async function setUpShop(page: Page) {
  // Work centers
  await page.goto("/work-centers");
  for (const [name, rate] of [["Mill", "95"], ["Deburr", "40"]]) {
    const f = formWith(page, "Add work center");
    await f.getByLabel("Work center name").fill(name);
    await f.getByLabel("Standard rate ($/h)").fill(rate);
    await f.getByRole("button", { name: "Add work center" }).click();
    await expect(page.getByRole("status")).toContainText(`${name} added`);
  }
  // Customer + part
  await page.goto("/customers/new");
  const c = formWith(page, "Create customer");
  await c.getByLabel("Customer name").fill("Dayton Hydraulics");
  await c.getByLabel("Address line 1").fill("100 Industrial Pkwy");
  await c.getByLabel("City").fill("Dayton");
  await c.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Dayton Hydraulics" })).toBeVisible();
  await page.getByRole("link", { name: "Add part" }).click();
  const p = formWith(page, "Create part");
  await p.getByLabel("Part number").fill("VB-1");
  await p.getByLabel("Revision").fill("A");
  await p.getByLabel("Description").fill("Valve body");
  await p.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "VB-1 Rev A" })).toBeVisible();
  await page.getByRole("link", { name: "Dayton Hydraulics" }).click();
}

// ---------- quote grid ----------

/** Adds a part to the open draft quote from the grid's last row (copies its routing unless `copy: false`). */
export async function addPartToQuote(page: Page, label: string | RegExp, { copy = true }: { copy?: boolean } = {}) {
  await openAllSections(page);
  const lines = page.getByTestId("quote-line");
  const before = await lines.count();
  const add = page.getByTestId("add-line").filter({ visible: true });
  const item = add.getByLabel("Item");
  if (typeof label === "string") await item.selectOption({ label });
  else await item.selectOption((await item.locator("option", { hasText: label }).first().getAttribute("value"))!);
  if (!copy) await add.getByLabel("Copy the part’s routing and materials").uncheck();
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(lines).toHaveCount(before + 1);
  return lines.nth(before);
}

/** Adds a quick (freeform) line to the open draft quote. */
export async function addQuickQuoteLine(page: Page, description: string, number = "") {
  await openAllSections(page);
  const lines = page.getByTestId("quote-line");
  const before = await lines.count();
  const add = page.getByTestId("add-line").filter({ visible: true });
  await add.getByLabel("Item").selectOption({ label: "Quick line (no part record)" });
  if (number) await add.getByLabel("Customer part number").fill(number);
  await add.getByLabel("What is being made").fill(description);
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(lines).toHaveCount(before + 1);
  return lines.nth(before);
}

/** Quote sections start closed; open them all (lines added afterwards open too). */
export async function openAllSections(page: Page) {
  await page.getByRole("button", { name: "Open all sections" }).click();
}

/** A quote line's own row in the grid (not its steps and pricing underneath). */
export const lineRow = (line: Locator) => line.locator(":scope > tr").first();

/** The status (Saved. / error) of a quote line's own row. */
export const lineRowStatus = (line: Locator) => line.locator(":scope > tr").first().locator("td").last();

/** Types a line's material cost and/or markup into the grid and waits for the save. */
export async function setQuoteLineCosts(line: Locator, { material, markup }: { material?: string; markup?: string }) {
  if (material !== undefined) await line.getByLabel("Material cost per piece ($)").first().fill(material);
  if (markup !== undefined) await line.getByLabel("Markup %").first().fill(markup);
  await (markup !== undefined ? line.getByLabel("Markup %") : line.getByLabel("Material cost per piece ($)")).first().press("Enter");
  await expect(lineRowStatus(line)).toContainText("Saved.");
}

export async function addQuoteStep(line: Locator, workCenter: string, setup = "", run = "", description = "") {
  const add = line.getByTestId("add-step");
  await add.getByLabel("Work center", { exact: true }).selectOption({ label: workCenter });
  if (description) await add.getByLabel("Step description").fill(description);
  if (setup) await add.getByLabel("Setup hours").fill(setup);
  if (run) await add.getByLabel("Run min/pc").fill(run);
  const rows = line.getByTestId("operation-row");
  const before = await rows.count();
  await add.getByRole("button", { name: "Add step" }).click();
  await expect(rows).toHaveCount(before + 1);
}

export async function addQuoteService(line: Locator, s: { service: string; vendor?: string; perPiece?: string; lot?: string }) {
  // Outside services are added on the routing grid's add row, as "Outside service".
  const add = line.getByTestId("add-step");
  await add.getByLabel("Outside service").check();
  await add.getByLabel("Service", { exact: true }).fill(s.service);
  if (s.vendor) await add.getByLabel("Vendor").fill(s.vendor);
  if (s.perPiece) await add.getByLabel("Cost/pc ($)").fill(s.perPiece);
  if (s.lot) await add.getByLabel("Lot charge ($)").fill(s.lot);
  await add.getByRole("button", { name: "Add step" }).click();
  // The service's name sits in an editable box, so match the box's value.
  await expect(line.getByTestId("outside-row").filter({ has: line.page().locator(`input[value="${s.service}"]`) })).toHaveCount(1);
}

export async function addQuoteQuantity(line: Locator, qty: string, unitPrice = "") {
  const add = line.getByTestId("add-quantity");
  await add.getByLabel("Add quantity").fill(qty);
  if (unitPrice) await add.getByLabel("Unit price ($)").fill(unitPrice);
  await add.getByRole("button", { name: "Add quantity" }).click();
  await expect(line.getByTestId("price-row").filter({ hasText: new RegExp(`^${qty}`) })).toBeVisible();
}

/** Builds a one-part quote (10 and 100 pcs) for the shop from setUpShop, then sends and wins it. */
export async function buildWonQuote(page: Page) {
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const line = await addPartToQuote(page, "VB-1 Rev A — Valve body");
  await setQuoteLineCosts(line, { material: "12.3456" });
  await addQuoteStep(line, "Mill ($95.00/h)", "1.5", "6");
  await addQuoteStep(line, "Deburr ($40.00/h)", "", "1.5");
  await addQuoteService(line, { service: "Anodize", vendor: "Plating Co", perPiece: "2.25", lot: "75" });
  for (const qty of ["10", "100"]) await addQuoteQuantity(line, qty);
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText(/is sent and locked/)).toBeVisible();
  await page.getByRole("button", { name: "Mark won" }).click();
  await expect(page.getByText(/is won and locked/)).toBeVisible();
}

/** Opens a top-menu group (e.g. "Sales") and clicks one of its items. */
export async function goMenu(page: Page, group: string, item: string) {
  const nav = page.getByRole("navigation", { name: "Main" });
  // Menu links carry a short hint after their name ("Parts Routings and bills of material").
  const name = new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`);
  const link = nav.getByRole("link", { name });
  // A click that lands while the page is still loading, or just as an earlier navigation finishes
  // (which closes menus), doesn't leave the menu open, so open it again until the item shows.
  // The click itself is retried too: the menu can close between finding the item and clicking it.
  await expect(async () => {
    if (!(await link.isVisible())) await nav.getByRole("button", { name: group }).click();
    await link.click({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

/** Admin: adds a shop employee who may run the given work centers. */
export async function addEmployee(
  page: Page,
  e: { badge: string; name: string; pay?: string; pin?: string; workCenters: string[] },
) {
  await page.goto("/employees/new");
  const f = formWith(page, "Add employee");
  await f.getByLabel("Badge number").fill(e.badge);
  await f.getByLabel("Name").fill(e.name);
  if (e.pay) await f.getByLabel("Pay rate ($/hour)").fill(e.pay);
  if (e.pin) await f.getByLabel("PIN (4–8 digits)").fill(e.pin);
  for (const wc of e.workCenters) await f.getByLabel(wc, { exact: true }).check();
  await f.getByRole("button", { name: "Add employee" }).click();
  await expect(page).toHaveURL(/\/employees$/);
  await expect(page.getByTestId("employee-row").filter({ hasText: e.name })).toHaveCount(1);
}

/** On a shop floor card: clock on with badge + PIN as Setup or Production. */
export async function clockOn(card: Locator, badge: string, pin: string, kind: "Setup" | "Production") {
  const f = card.getByTestId("clock-on-form");
  await f.getByLabel("Badge number").fill(badge);
  if (pin) await f.getByLabel("PIN").fill(pin);
  await f.getByLabel(new RegExp(`^${kind}`)).check();
  await f.getByRole("button", { name: "Clock on" }).click();
  await expect(card.getByTestId("running-entry")).toContainText(kind);
}

/** On a shop floor card: stop the (first) running entry with the pieces made. Expects success unless `expectError`. */
export async function stopTime(
  card: Locator,
  o: { pin?: string; good?: string; scrap?: string; reason?: string; note?: string; setupComplete?: boolean; finish?: boolean; over?: boolean; expectError?: RegExp },
) {
  const entry = card.getByTestId("running-entry").first();
  if (await entry.getByRole("button", { name: "Stop", exact: true }).isVisible()) await entry.getByRole("button", { name: "Stop", exact: true }).click();
  if (o.pin !== undefined && (await entry.getByLabel("PIN").count())) await entry.getByLabel("PIN").fill(o.pin);
  if (o.good !== undefined) await entry.getByLabel("Good pieces").fill(o.good);
  if (o.scrap !== undefined) await entry.getByLabel("Scrap pieces").fill(o.scrap);
  if (o.reason) await entry.getByLabel("Scrap reason").selectOption({ label: o.reason });
  if (o.note) await entry.getByLabel("What happened").fill(o.note);
  if (o.setupComplete) await entry.getByLabel("Setup 100% complete").check();
  if (o.finish) await entry.getByLabel("This step is finished").check();
  if (o.over) await entry.getByLabel("Yes, more than the job quantity").check();
  await entry.getByRole("button", { name: "Stop time" }).click();
  if (o.expectError) await expect(entry.getByRole("alert")).toContainText(o.expectError);
}
