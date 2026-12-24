import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { stepPath } from "../../src/pages/step.js";

test("a line is broken where nothing was recorded", () => {
  const points = [
    { ts: 0, v: 1 },
    { ts: 10, v: 2 },
    { ts: 30, v: 3 },
    { ts: 40, v: null },
    { ts: 50, v: 4 },
  ];
  const same = (v) => v;
  expect(stepPath(points, "v", 10, same, same)).toBe(
    "M0,1H10V2H20M30,3H40M50,4H60",
  );
});

test("quality charts share one cursor, periods and breaks", async ({
  page,
}) => {
  const asked = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto("/base_stations/1");
  await page.getByRole("tab", { name: "Quality" }).click();
  await expect(page.getByText("98.9 %")).toBeVisible();
  await expect(page.getByText("The caster was not running")).toBeVisible();
  const charts = page.getByRole("slider");
  await expect(charts).toHaveCount(4);
  await charts.first().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(charts.nth(3)).toHaveAttribute("aria-valuetext", /: \d/);
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => 0))),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  await page.getByLabel("Period").click();
  await page.getByRole("option", { name: "90 d" }).click();
  await expect
    .poll(() => asked.some((u) => u.endsWith("/quality?hours=2160")))
    .toBe(true);
});

test("a receiver without position still has a correction chart", async ({
  page,
}) => {
  await page.route("**/api/base_stations/1/quality?*", async (route) => {
    const json = await (await route.fetch()).json();
    json.points = json.points.map((p) => ({
      ...p,
      satellites: null,
      hdop: null,
      offset_m: null,
    }));
    return route.fulfill({ json });
  });
  await page.goto("/base_stations/1");
  await page.getByRole("tab", { name: "Quality" }).click();
  await expect(page.getByRole("slider")).toHaveCount(1);
  await expect(page.getByText(/output format is BOTH/)).toBeVisible();
});

test("outside monitoring can be tested and turned off", async ({ page }) => {
  let body;
  await page.route("**/api/system/settings/update", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { message: "saved" } });
  });
  await page.route("**/api/system/heartbeat", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 502,
          json: { error: "The monitoring service is unreachable" },
        })
      : route.fallback(),
  );
  await page.goto("/system_configuration");
  await page.getByRole("tab", { name: "Monitoring", exact: true }).click();
  await expect(page.getByText(/The last call was accepted/)).toBeVisible();
  await page.getByRole("button", { name: "Call now" }).click();
  await expect(
    page.getByText("The monitoring service is unreachable"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect.poll(() => body).toEqual({ heartbeat_url: "" });
});
