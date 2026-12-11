import { expect, test, type Page } from "@playwright/test";
import { addEmployee, buildWonQuote, formWith, goMenu, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

/** J-1001 for 10 (Mill → Deburr → outside plating), from a won quote. */
async function makeJob(page: Page) {
  await setUpShop(page);
  await buildWonQuote(page);
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for VB-1 Rev A").fill("10");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
}

/** Scans a badge (types it as a scanner would, ending with Enter) and the PIN. */
async function signIn(station: ReturnType<Page["getByTestId"]>, badge: string, pin: string) {
  await station.getByLabel(/Scan your badge/).fill(badge);
  await station.getByLabel(/Scan your badge/).press("Enter");
  await expect(station.getByLabel("PIN")).toBeFocused();
  await station.getByLabel("PIN").fill(pin);
  await station.getByLabel("PIN").press("Enter");
  await expect(station.getByTestId("scan-who")).toBeVisible();
}

test("scan station: badge + PIN, scan a step to start, stop with setup % and scrap; step 0 adds unplanned work", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await makeJob(page);
  const jobUrl = page.url();
  await addEmployee(page, { badge: "7", name: "Pat Diaz", pin: "4321", workCenters: ["Mill", "Deburr"] });

  // Company setup: a scrap reason of the shop's own that asks for a note.
  await page.goto("/settings/company");
  const add = page.getByTestId("add-scrap-reason");
  await add.getByLabel("New scrap reason").fill("Wrong material");
  await add.getByLabel("Ask for a note").check();
  await add.getByRole("button", { name: "Add reason" }).click();
  await expect(page.getByTestId("scrap-reason-row")).toHaveCount(5);

  await goMenu(page, "Production", "Shop floor");
  const station = page.getByTestId("scan-station");

  // Wrong PIN.
  await station.getByLabel(/Scan your badge/).fill("EMP*7");
  await station.getByLabel("PIN").fill("1111");
  await station.getByRole("button", { name: "Sign in" }).click();
  await expect(station.getByTestId("scan-error")).toContainText("don't match");
  await station.getByLabel("PIN").fill("");

  // Start setup by scanning the step barcode on the traveler.
  await signIn(station, "EMP*7", "4321");
  await expect(station.getByTestId("scan-who")).toHaveText("Pat Diaz");
  await station.getByRole("button", { name: "Start setup" }).click();
  await station.getByLabel(/scan the step barcode/).fill("J-1001*10*MILL");
  await station.getByLabel(/scan the step barcode/).press("Enter");
  await expect(station.getByTestId("scan-done")).toHaveText("Pat Diaz clocked on: J-1001 step 10 (Mill) · Setup.");
  await expect(station.getByLabel(/Scan your badge/)).toHaveValue(""); // cleared for the next person

  // Stop: setup 60% this time.
  await signIn(station, "7", "4321");
  await expect(station.getByTestId("scan-running")).toContainText("J-1001 step 10 (Mill) · Setup");
  await station.getByRole("button", { name: "Stop" }).click();
  await station.getByLabel("Setup % complete").fill("60");
  await station.getByRole("button", { name: "Stop time" }).click();
  await expect(station.getByTestId("scan-done")).toContainText("Stopped: J-1001 step 10 (Mill)");

  // Step 0: scan the job, enter 0, pick the work center from the list.
  await signIn(station, "EMP*7", "4321");
  await station.getByRole("button", { name: "Start production" }).click();
  await station.getByLabel(/scan the step barcode/).fill("J-1001");
  await station.getByLabel(/scan the step barcode/).press("Enter");
  await expect(station.getByLabel("or pick")).toContainText("Step 20: Deburr");
  await station.getByLabel(/Step number/).fill("0");
  await station.getByLabel(/Step number/).press("Enter");
  await station.getByLabel("or pick").selectOption({ label: "Deburr (DEBURR)" });
  await station.getByRole("button", { name: "Start production" }).click();
  await expect(station.getByTestId("scan-done")).toHaveText("Pat Diaz clocked on: J-1001 new step 40 (Deburr, unplanned work) · Production.");

  // Stop it with scrap: the shop's own reason asks what happened.
  await signIn(station, "7", "4321");
  await station.getByRole("button", { name: "Stop" }).click();
  const stop = station.getByTestId("scan-stop-form");
  await stop.getByLabel("Good pieces").fill("2");
  await stop.getByLabel("Scrap pieces").fill("1");
  await stop.getByLabel("Scrap reason").selectOption({ label: "Wrong material (say what)" });
  await stop.getByLabel("This step is finished").check();
  await stop.getByRole("button", { name: "Stop time" }).click();
  await expect(station.getByTestId("scan-error")).toContainText("Say what happened (scrap reason Wrong material).");
  await stop.getByLabel("What happened").fill("Got 4130");
  await stop.getByRole("button", { name: "Stop time" }).click();
  await expect(station.getByTestId("scan-done")).toContainText("2 good on the step, step finished");

  // The job shows the new step and both entries.
  await page.goto(jobUrl);
  await expect(page.getByText("Unplanned work (added on the shop floor by Pat Diaz)").first()).toBeVisible();
  const entries = page.getByTestId("time-entry-row");
  await expect(entries).toHaveCount(2);
  await expect(entries.first().getByTestId("setup-percent")).toHaveText("setup 60% complete");
  await expect(entries.nth(1)).toContainText("Wrong material (Got 4130)");
  await expect(page.getByTestId("short-badge")).toHaveCount(0);
});

test("scan station: issue material by scanning the job, the part tag and the bin", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  // BAR-7: 100 in, lot HEAT 5 in bin Rack 1.
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill("BAR-7");
  await f.getByLabel("Description").fill("Bar");
  await f.getByRole("button", { name: "Create part" }).click();
  const r = formWith(page, "Receive");
  await r.getByLabel(/^Quantity \(/).fill("100");
  await r.getByLabel(/^Cost per/).fill("0.50");
  await r.getByLabel("Lot / heat number").fill("HEAT 5");
  await r.getByLabel("Bin / location").fill("Rack 1");
  await r.getByRole("button", { name: "Receive" }).click();
  await expect(page.getByTestId("on-hand").filter({ visible: true })).toContainText("100");

  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await jf.getByLabel("Quick job (no part record)").check();
  await jf.getByLabel("What is being made").fill("Spacer");
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill("2099-03-01");
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  const jobUrl = page.url();
  await searchAndAdd(page, "BAR-7", { within: page.getByTestId("material-add"), qty: "6" });
  const row = page.getByTestId("job-material-row").filter({ visible: true }).filter({ hasText: "BAR-7" });
  await expect(row.getByTestId("material-reserved")).toContainText("Reserved: 60 in");
  await addEmployee(page, { badge: "7", name: "Pat Diaz", pin: "4321", workCenters: [] });

  await goMenu(page, "Production", "Shop floor");
  const station = page.getByTestId("scan-station");
  await station.getByLabel(/Scan your badge/).fill("EMP*7");
  await station.getByLabel("PIN").fill("4321");
  await station.getByRole("button", { name: "Sign in" }).click();
  await station.getByRole("button", { name: "Issue material" }).click();
  await station.getByLabel(/scan the job/).fill("J-1001");
  await station.getByLabel(/scan the job/).press("Enter");
  await expect(station.getByTestId("issue-materials")).toContainText("BAR-7 — Bar");

  // A part that isn't on the job is refused.
  await station.getByLabel(/Scan the part tag/).fill("P*SCR-1*");
  await station.getByLabel(/Scan the part tag/).press("Enter");
  await expect(station.getByTestId("scan-error")).toContainText("SCR-1 isn't on J-1001's materials");
  await station.getByLabel(/Scan the part tag/).fill("P*BAR-7*");
  await station.getByLabel(/Scan the part tag/).press("Enter");

  await expect(station.getByLabel(/^Quantity/)).toHaveValue("60"); // what's still needed
  await station.getByLabel(/Scan the lot or bin/).fill("BIN*Rack 1");
  await station.getByLabel(/^Quantity/).fill("25");
  await station.getByRole("button", { name: "Issue" }).click();
  await expect(station.getByTestId("scan-done")).toHaveText("Pat Diaz issued 25 in of BAR-7 from bin Rack 1 to J-1001.");

  await page.goto(jobUrl);
  await expect(row.getByTestId("material-reserved")).toContainText("Reserved: 35 in");
});
