import { expect, test } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

test("new supplier from a new PO, order bar stock and tooling, receive in two shipments with heat numbers, print", async ({ browser }) => {
  const { page } = await signUpCompany(browser);

  // Bar stock bought by the bar
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel("Buy unit").selectOption("bar");
  await f.getByLabel("in per bar").fill("144");
  await f.getByLabel(/^Cost per/).fill("86.40");
  await f.getByLabel("Part number").fill("BAR-1");
  await f.getByLabel("Description").fill("1 in 1018 bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-1" })).toBeVisible();

  // Start a PO, add the supplier on the way
  await page.goto("/purchasing/new");
  await page.getByRole("link", { name: "Add a supplier first." }).click();
  const s = formWith(page, "Create supplier and start PO");
  await s.getByLabel("Supplier name").fill("Midwest Steel");
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier and start PO" }).click();
  await expect(page).toHaveURL(/\/purchasing\/new\?supplier=/);
  const n = formWith(page, "Start purchase order");
  await expect(n.getByLabel("Supplier").locator("option:checked")).toHaveText("Midwest Steel");
  await n.getByRole("button", { name: "Start purchase order" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();

  // Lines, typed straight into the grid: 3 bars at the part's cost; 2 end mills typed in
  const add = page.getByTestId("add-po-line").filter({ visible: true });
  const item = add.getByLabel("Item");
  await item.selectOption((await item.locator("option", { hasText: /^BAR-1/ }).getAttribute("value"))!);
  await add.getByLabel("Quantity").fill("3");
  await add.getByRole("button", { name: "Add line" }).click();
  await expect(page.getByTestId("po-line").filter({ visible: true })).toHaveCount(1);
  await expect(add.getByLabel("Item")).toHaveValue("");
  await add.getByLabel("Item").selectOption({ label: "Something else (type it in)" });
  await add.getByLabel("What").fill("1/2 in end mill");
  await add.getByLabel("Quantity").fill("2");
  await add.getByLabel("Price ($)").fill("38.50");
  await add.getByLabel("Price ($)").press("Enter");
  const lines = page.getByTestId("po-line").filter({ visible: true });
  await expect(lines).toHaveCount(2);
  await expect(page.getByText("total $336.20")).toBeVisible(); // 3 × 86.40 + 2 × 38.50

  // Edit in the grid: Tab out of a changed cell saves it; header notes save the same way
  const mills = lines.nth(1).getByLabel("Quantity (ea)");
  await mills.fill("4");
  await mills.press("Tab");
  await expect(page.getByText("total $413.20")).toBeVisible();
  await lines.nth(1).getByLabel("Quantity (ea)").fill("2");
  await lines.nth(1).getByLabel("Quantity (ea)").press("Enter");
  await expect(page.getByText("total $336.20")).toBeVisible();
  const header = page.getByTestId("po-header").filter({ visible: true });
  await header.getByLabel("Notes (printed on the PO)").fill("Certs required");
  await header.getByLabel("Due date").focus();
  await expect(header.getByRole("status")).toHaveText("Saved.");

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/po-draft.png`, fullPage: true });
  await page.getByRole("button", { name: "Mark as ordered" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ }).getByText("Ordered", { exact: true })).toBeVisible();

  // 2 bars arrive (heat 4471), then the last bar at a new price (heat 5120), then the end mills
  let r = lines.first().getByTestId("receive-form");
  await r.getByLabel("Receive (bar)").fill("2");
  await r.getByLabel("Lot / heat number").fill("HEAT 4471");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(lines.first().getByTestId("po-line-received")).toHaveText("Received 2 of 3 bar");
  await expect(page.getByText("Partly received")).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/po-receiving.png`, fullPage: true });
  r = lines.first().getByTestId("receive-form");
  await expect(r.getByLabel("Receive (bar)")).toHaveValue("1");
  await r.getByLabel("Price if changed ($)").fill("93.60");
  await r.getByLabel("Lot / heat number").fill("HEAT 5120");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(lines.first().getByTestId("po-line-received")).toHaveText("Received 3 of 3 bar");
  await lines.nth(1).getByTestId("receive-form").getByRole("button", { name: "Receive" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ }).getByText("Received", { exact: true })).toBeVisible();

  // Stock: 432 in in two heats; value 2 × 86.40 + 93.60 = 266.40 (average cost)
  await lines.first().getByRole("link", { name: /BAR-1/ }).click();
  const stock = page.getByTestId("part-stock").filter({ visible: true });
  await expect(stock.getByTestId("on-hand")).toContainText("432 in");
  await expect(stock.getByTestId("stock-value")).toHaveText("$266.40");
  await expect(stock.getByTestId("lot-row")).toHaveCount(2);
  await expect(stock.getByTestId("lot-row").nth(1)).toContainText("HEAT 5120");

  // Printable PO
  await page.goto("/purchasing");
  await page.getByLabel("Status").selectOption("ALL");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: "PO-1001" }).click();
  await expect(page).toHaveURL(/\/purchasing\/[^/?]+$/);
  await page.goto(page.url() + "/print");
  await expect(page.getByTestId("print-po-number")).toHaveText("PO-1001");
  await expect(page.getByTestId("print-attn")).toHaveText("Attn: Lee"); // the supplier's primary contact
  await expect(page.getByTestId("print-po-row")).toHaveCount(2);
  await expect(page.getByText("Midwest Steel")).toBeVisible();

  // Supplier page lists the order
  await page.goto("/suppliers");
  await page.getByRole("link", { name: "Midwest Steel" }).click();
  await expect(page.getByRole("link", { name: "PO-1001" })).toBeVisible();
});
