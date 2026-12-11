import { expect, test, type Page } from "@playwright/test";
import { addEmployee, buildWonQuote, formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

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
