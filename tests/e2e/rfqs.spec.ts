import { expect, test, type Page } from "@playwright/test";
import { formWith, goMenu, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

async function addSupplier(page: Page, name: string) {
  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill(name);
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("RFQ: ask two suppliers for a job's material, print, compare and turn it into a PO", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill("BAR-7");
  await f.getByLabel("Description").fill("Bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-7" })).toBeVisible();

  // A job needing 60 in of BAR-7 (none in stock: a job requirement).
  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await jf.getByLabel("Quick job (no part record)").check();
  await jf.getByLabel("What is being made").fill("Spacer");
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill("2099-03-01");
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-100/ })).toBeVisible();
  await searchAndAdd(page, "BAR-7", { within: page.getByTestId("material-add"), qty: "6" });
  await expect(page.getByTestId("job-material-row").filter({ visible: true }).filter({ hasText: "BAR-7" })).toHaveCount(1);

  await addSupplier(page, "Valley Metals");
  await addSupplier(page, "Midwest Steel");
  // The supplier screen's Create RFQ starts one with that supplier.
  await page.getByRole("link", { name: "Create RFQ" }).click();
  const nf = formWith(page, "Start RFQ");
  await expect(nf.getByLabel("First supplier to ask")).toHaveValue(/.+/);
  await nf.getByLabel("Respond by").fill("2099-02-01");
  await nf.getByLabel("Notes (printed on the RFQ)").fill("Certs required");
  await nf.getByRole("button", { name: "Start RFQ" }).click();
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toBeVisible();

  const add = page.getByTestId("add-rfq-supplier");
  await add.getByLabel("Ask another supplier").selectOption({ label: "Valley Metals" });
  await add.getByRole("button", { name: "Add supplier" }).click();
  await expect(page.getByTestId("rfq-supplier")).toHaveCount(2);

  await page.getByRole("button", { name: /^Search job requirements/ }).click();
  const dialog = page.getByTestId("requirement-search").filter({ visible: true });
  await expect(dialog.getByTestId("requirement-option")).toHaveCount(1);
  await dialog.getByLabel("Tick all shown").check();
  await dialog.getByRole("button", { name: "Add 1 to this RFQ" }).click();
  await expect(dialog).toHaveCount(0);
  const lines = page.getByTestId("rfq-line").filter({ visible: true });
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText("BAR-7");
  await expect(lines.first().getByTestId("rfq-line-jobs")).toContainText("J-1001: 60 in");

  // Printable copy for one supplier.
  const href = await page.getByTestId("rfq-supplier").filter({ hasText: "Midwest Steel" }).getByRole("link", { name: "Print RFQ" }).getAttribute("href");
  const print = await page.context().newPage();
  await print.goto(href!);
  await expect(print.getByTestId("print-rfq")).toHaveCount(1);
  await expect(print.getByTestId("print-rfq-to")).toHaveText("Midwest Steel");
  await expect(print.getByTestId("print-rfq-row")).toContainText("60 in");
  await expect(print.getByText("Certs required")).toBeVisible();
  await print.close();

  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByTestId("rfq-replies")).toBeVisible();

  for (const [name, price, lead] of [["Midwest Steel", "0.45", "5"], ["Valley Metals", "0.40", "10"]]) {
    const replies = page.getByTestId("rfq-replies");
    await replies.locator("summary", { hasText: name }).click();
    const form = page.getByRole("form", { name: `${name}'s prices` });
    await form.getByLabel(`${name} price, line 1`).fill(price);
    await form.getByLabel(`${name} lead time, line 1`).fill(lead);
    await form.getByRole("button", { name: `Save ${name}'s prices` }).click();
    await expect(page.getByTestId("rfq-compare-row").getByTestId("rfq-quote").filter({ hasText: `$${price}` })).toHaveCount(1);
  }
  // Valley is lowest; pick Midwest instead (shorter lead time).
  await expect(page.getByTestId("rfq-order-from")).toContainText("Lowest price (Valley Metals)");
  await page.getByLabel("Order from").selectOption({ label: "Midwest Steel: $0.45" });
  await expect(page.getByTestId("rfq-order-from")).not.toContainText("(Valley Metals)"); // saved: no longer "lowest"

  await page.getByTestId("rfq-compare").getByRole("button", { name: "Create purchase orders" }).click();
  await expect(page.getByTestId("rfq-pos")).toContainText("PO-1001 (Midwest Steel)");
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toContainText("Closed");
  await expect(page.getByTestId("rfq-order-from")).toContainText("On PO-1001");

  await page.getByRole("link", { name: "On PO-1001" }).click();
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
  const po = page.getByTestId("po-line").filter({ visible: true });
  await expect(po).toHaveCount(1);
  await expect(po.first().getByTestId("po-line-jobs")).toContainText("For J-1001: 60 in");

  await goMenu(page, "Purchasing", "RFQs");
  await expect(page.getByText("No RFQs here.")).toBeVisible(); // open ones only by default
  await page.getByLabel("Status", { exact: true }).selectOption("ALL");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId("rfq-row")).toContainText("RFQ-1001");
  await expect(page.getByTestId("rfq-row")).toContainText("Closed");
});
