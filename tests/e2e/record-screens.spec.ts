import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany, searchAndAdd } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

async function newPart(page: Page, number: string, desc: string, purchased?: { stock: string; cost: string }) {
  await page.goto("/parts/new");
  const form = formWith(page, "Create part");
  if (purchased) {
    await form.getByLabel(/^Purchased/).check();
    await form.getByLabel("Stock unit").selectOption(purchased.stock);
    await form.getByLabel(/^Cost per/).fill(purchased.cost);
  } else {
    await form.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  }
  await form.getByLabel("Part number").fill(number);
  await form.getByLabel("Description").fill(desc);
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: number })).toBeVisible();
}

test("record screens: jump bar to every section; line grids sort, find and group like the list tables", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await newPart(page, "BAR-1", "Round bar", { stock: "in", cost: "0.50" });
  await newPart(page, "SCR-1", "Cap screw", { stock: "ea", cost: "0.10" });
  await newPart(page, "WSH-1", "Washer", { stock: "ea", cost: "0.05" });
  await newPart(page, "SHAFT-1", "Shaft");
  for (const [n, q] of [["BAR-1", "6"], ["SCR-1", "4"], ["WSH-1", "8"]]) {
    await searchAndAdd(page, n, { button: "Add material", qty: q });
  }
  const rows = visible(page, "bom-row");
  await expect(rows).toHaveCount(3);

  // The part's buttons sit top-right in the header; its details are a section of their own.
  await expect(visible(page, "record-header").getByRole("link", { name: "Create quote" })).toBeVisible();
  await expect(visible(page, "part-details").getByRole("button", { name: "Save changes" })).toBeVisible();

  // Jump bar: lists the sections and scrolls to one.
  const bar = visible(page, "jump-bar");
  for (const name of ["Top", "Details", "Revisions", "Routing", "Bill of materials", "Used in", "Stock"]) {
    await expect(bar.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await bar.getByRole("link", { name: "Stock", exact: true }).click();
  await expect(visible(page, "part-stock")).toBeInViewport();
  await expect(bar).toBeInViewport(); // it stays at the top while scrolling

  // Sort by quantity: click once for lowest first, again for highest first, a third time back to the BOM's order.
  const grid = visible(page, "bom-grid");
  const qtyHeader = grid.getByRole("button", { name: /Qty per/ });
  const order = async () => (await rows.allTextContents()).map((t) => t.match(/(BAR|SCR|WSH)-1/)![0]);
  await qtyHeader.click();
  await expect.poll(order).toEqual(["SCR-1", "BAR-1", "WSH-1"]);
  await qtyHeader.click();
  await expect.poll(order).toEqual(["WSH-1", "BAR-1", "SCR-1"]);
  await qtyHeader.click();
  await expect.poll(order).toEqual(["BAR-1", "SCR-1", "WSH-1"]);

  // Find: every word must match.
  const tools = visible(page, "bom-grid-tools");
  await tools.getByLabel("Find in these lines").fill("screw");
  await expect(rows).toHaveCount(1);
  await expect(tools.getByRole("status")).toHaveText("1 of 3 lines");
  await tools.getByLabel("Find in these lines").fill("");
  await expect(rows).toHaveCount(3);

  // Group by Description: a group per value with its count, collapsible.
  await tools.getByLabel("Group by").selectOption("Description");
  const groups = page.getByTestId("grid-group").filter({ visible: true });
  await expect(groups).toHaveCount(3);
  await expect(groups.first()).toContainText("Description: Cap screw (1)");
  await groups.first().getByRole("button").click();
  await expect(rows).toHaveCount(2);

  // Remembered in this browser for this kind of grid; Reset clears it.
  await page.reload();
  await expect(groups).toHaveCount(3);
  await visible(page, "bom-grid-tools").getByRole("button", { name: "Reset" }).click();
  await expect(groups).toHaveCount(0);
  await expect(rows).toHaveCount(3);
});
