import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

const open = (page) => page.goto("/system_configuration?tab=power");
const answer = (page, change) =>
  page.route(/\/api\/system\/power(\?|$)/, (route) =>
    route.fulfill({
      json: { ...structuredClone(fixture("/api/system/power")), ...change() },
    }),
  );

test("the power tab shows drops and nothing else", async ({ page }) => {
  await open(page);
  await expect(page.getByText("The voltage is fine now")).toBeVisible();
  await expect(page.getByText(/^Drops in this period: 11/)).toBeVisible();
  await expect(page.locator("[data-drops]")).toHaveCount(24);
  await expect(page.getByText(/Wi-Fi|temperature/i)).toHaveCount(0);
  const chart = page.getByRole("slider", { name: "Voltage drops" });
  await chart.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await expect(chart).toHaveAttribute("aria-valuetext", /Drops: 4/);
  await page.getByRole("button", { name: "30 d", exact: true }).click();
  await expect(page.locator("[data-drops]")).toHaveCount(30);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
});

test("a computer without the sensor says so", async ({ page }) => {
  await answer(page, () => ({ supported: false, hours: [], rovers: 0 }));
  await open(page);
  await expect(
    page.getByText(/^This computer does not report voltage drops/),
  ).toBeVisible();
  await expect(page.locator("[data-drops]")).toHaveCount(0);
  await expect(page.getByText("No rovers are connected now.")).toBeVisible();
});

test("the service restarts and the page tells when it is back", async ({
  page,
}) => {
  let process = "a1",
    sent;
  await answer(page, () => ({ process }));
  await page.route("**/api/system/power/restart", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { message: "ok" } });
  });
  await open(page);
  await page.getByRole("button", { name: "Restart", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "No rovers are connected now.",
  );
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/^The service is restarting/)).toBeVisible();
  expect(sent).toEqual({ confirm: "restart" });
  await expect(
    page.getByRole("button", { name: "Shutdown", exact: true }),
  ).toBeDisabled();
  process = "b2";
  await expect(page.getByText(/^The caster is working again/)).toBeVisible();
});

test("a connected rover or field work closes the actions", async ({ page }) => {
  let blocked = "rovers";
  await answer(page, () => ({ blocked, rovers: 2 }));
  await open(page);
  await expect(page.getByText(/^Rovers connected now: 2/)).toBeVisible();
  for (const name of ["Restart", "Reboot", "Shutdown"])
    await expect(
      page.getByRole("button", { name, exact: true }),
    ).toBeDisabled();
  blocked = "field";
  await page.reload();
  await expect(page.getByText(/^Field work is on/)).toBeVisible();
});

test("a restart that the guard refused is not waited for", async ({ page }) => {
  await page.clock.install();
  await page.route("**/api/system/power/restart", (route) =>
    route.fulfill({ status: 202, json: { message: "ok" } }),
  );
  await open(page);
  await page.getByRole("button", { name: "Restart", exact: true }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/^The service is restarting/)).toBeVisible();
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(2000);
    await page.waitForTimeout(50);
  }
  await expect(page.getByText(/^Nothing was restarted/)).toBeVisible();
});

test("a silent sensor keeps the history", async ({ page }) => {
  await answer(page, () => ({ supported: false }));
  await open(page);
  await expect(page.getByText("No data from the sensor now")).toBeVisible();
  await expect(page.locator("[data-drops]")).toHaveCount(24);
});

test("switching off needs the word", async ({ page }) => {
  let sent;
  await page.route("**/api/system/power/shutdown", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { message: "ok" } });
  });
  await open(page);
  await page.getByRole("button", { name: "Shutdown", exact: true }).click();
  const confirm = page.getByRole("button", { name: "Confirm" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type switch off to confirm").fill("switch off");
  await confirm.click();
  await expect(page.getByText(/^The computer is switching off/)).toBeVisible();
  expect(sent).toEqual({ confirm: "shutdown" });
});
