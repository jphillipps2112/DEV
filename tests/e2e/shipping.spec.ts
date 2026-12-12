import { expect, test, type Page } from "@playwright/test";
import { addUserAndLogIn, formWith, setUpShop, signUpCompany, searchAndAdd } from "./helpers";

async function newJob(page: Page, quantity: string, po: string) {
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ index: 1 });
  await searchAndAdd(page, "VB-1", { within: f, pick: true });
  await f.getByLabel("Quantity").fill(quantity);
  await f.getByLabel("Unit price ($)").fill("40");
  await f.getByLabel("Due date").fill("2099-06-01");
  await f.getByLabel("Customer PO").fill(po);
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-10\d\d/ })).toBeVisible();
}

const heading = (page: Page, text: RegExp) => page.getByRole("heading", { name: text });

test("partial shipment from a job, then a combined final shipment, packing slip, and void", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await newJob(page, "25", "PO-A");
  await newJob(page, "10", "PO-B");

  // Ship 10 of J-1001 from the job page
  await page.goto("/jobs");
  await page.getByRole("link", { name: "J-1001" }).click();
  await page.getByTestId("job-shipping").filter({ visible: true }).getByRole("link", { name: "Ship" }).click();
  await expect(heading(page, /New shipment — Dayton Hydraulics/)).toBeVisible();
  const form = formWith(page, "Ship");
  await expect(form.getByLabel("Ship now for J-1001")).toHaveValue("25");
  await expect(form.getByLabel("Ship now for J-1002")).toHaveValue("");
  await expect(form.getByLabel("Address line 1")).toHaveValue("100 Industrial Pkwy");
  await form.getByLabel("Ship now for J-1001").fill("10");
  await form.getByLabel("Carrier").fill("UPS Ground");
  await form.getByRole("button", { name: "Ship" }).click();
  await expect(heading(page, /S-1001/)).toBeVisible();
  await expect(page.getByTestId("shipment-line")).toHaveCount(1);
  await expect(page.getByTestId("shipment-line")).toContainText("25010"); // ordered 25, before 0, now 10 …
  await expect(page.getByTestId("shipment-line").locator("td").nth(6)).toHaveText("15"); // backordered
  // The tracking number came later: typed into the header, saved on Enter
  const header = page.getByTestId("shipment-header").filter({ visible: true });
  await expect(header.getByLabel("Carrier")).toHaveValue("UPS Ground");
  await header.getByLabel("Tracking number").fill("1Z555");
  await header.getByLabel("Tracking number").press("Enter");
  await expect(header.getByRole("status")).toHaveText("Saved.");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/shipment.png`, fullPage: true });

  await page.getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByTestId("job-shipping").filter({ visible: true })).toContainText("10 of 25 shipped");
  await expect(heading(page, /J-1001/).getByText("Open")).toBeVisible();

  // Combined shipment: the rest of J-1001, and 8 of J-1002 marked final (closing it short)
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Shipping" }).click();
  await page.getByRole("link", { name: "New shipment" }).click();
  await formWith(page, "Continue").getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await page.getByRole("button", { name: "Continue" }).click();
  const f2 = formWith(page, "Ship");
  await f2.getByLabel("Ship now for J-1001").fill("15");
  await f2.getByLabel("Ship now for J-1002").fill("8");
  await f2.getByLabel("Final shipment for J-1002").check();
  await f2.getByLabel("Tracking number").fill("1Z999AA1");
  await f2.getByRole("button", { name: "Ship" }).click();
  await expect(heading(page, /S-1002/)).toBeVisible();
  await expect(page.getByTestId("shipment-line")).toHaveCount(2);

  // Packing slip: no prices
  await page.getByRole("link", { name: "Print packing slip" }).click();
  await expect(page.getByTestId("slip-number")).toHaveText("S-1002");
  await expect(page.getByTestId("slip-row")).toHaveCount(2);
  await expect(page.getByTestId("slip-row").first()).toContainText("PO-A");
  await expect(page.getByTestId("slip-ship-to")).toContainText("100 Industrial Pkwy");
  await expect(page.getByText("$")).toHaveCount(0);

  // Both jobs are shipped
  await page.goto("/jobs?status=SHIPPED");
  await expect(page.getByTestId("job-row")).toHaveCount(2);

  // Void S-1002: J-1001 goes back to open with 10 shipped
  await page.goto("/shipments");
  await expect(page.getByTestId("shipment-row")).toHaveCount(2);
  await page.getByRole("link", { name: "S-1002" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Void shipment" }).click();
  await expect(page.getByText("This shipment was voided")).toBeVisible();
  await expect(page.getByTestId("shipment-header")).toHaveCount(0); // void: nothing to edit
  await page.getByRole("link", { name: "J-1001" }).click();
  await expect(heading(page, /J-1001/).getByText("Open")).toBeVisible();
  await expect(page.getByTestId("job-shipping").filter({ visible: true })).toContainText("10 of 25 shipped");
});

test("a shipment needs at least one quantity, and bad quantities are explained", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await newJob(page, "5", "PO-1");
  await page.goto("/shipments/new");
  await page.getByRole("button", { name: "Continue" }).click();
  const f = formWith(page, "Ship");
  await f.getByRole("button", { name: "Ship" }).click();
  await expect(f.getByRole("alert")).toContainText("at least one job");
  await f.getByLabel("Ship now for J-1001").fill("1.5");
  await f.getByRole("button", { name: "Ship" }).click();
  await expect(f.getByText("Enter a whole number.")).toBeVisible();
  await page.goto("/shipments");
  await expect(page.getByTestId("shipment-row")).toHaveCount(0);
});

test("shop floor can see shipments and print slips but not ship; other companies see nothing", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  await setUpShop(admin);
  await newJob(admin, "5", "PO-1");
  await admin.getByTestId("job-shipping").filter({ visible: true }).getByRole("link", { name: "Ship" }).click();
  await formWith(admin, "Ship").getByRole("button", { name: "Ship" }).click();
  await expect(heading(admin, /S-1001/)).toBeVisible();
  const url = admin.url();

  const floor = await addUserAndLogIn(browser, admin, "SHOP_FLOOR");
  await floor.getByRole("link", { name: "Shipping" }).click();
  await expect(floor.getByTestId("shipment-row")).toHaveCount(1);
  await expect(floor.getByRole("link", { name: "New shipment" })).toHaveCount(0);
  await floor.getByRole("link", { name: "S-1001" }).click();
  await expect(floor.getByRole("button", { name: "Void shipment" })).toHaveCount(0);
  await expect(floor.getByRole("link", { name: "Print packing slip" })).toBeVisible();
  await floor.goto("/shipments/new");
  await expect(floor.getByRole("button", { name: "Ship" })).toHaveCount(0);

  const other = await signUpCompany(browser, "Other");
  await other.page.goto(url);
  await expect(other.page.getByText("Shipment not found.")).toBeVisible();
  await other.page.goto(`${url}/print`);
  await expect(other.page.getByText("Shipment not found.")).toBeVisible();
  await other.page.goto("/shipments");
  await expect(other.page.getByTestId("shipment-row")).toHaveCount(0);
});
