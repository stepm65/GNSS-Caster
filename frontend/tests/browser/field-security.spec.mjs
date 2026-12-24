import { test, expect } from "@playwright/test";

test("automatic refresh is marked, opening a page is not", async ({ page }) => {
  await page.clock.install();
  const seen = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/diagnostics"))
      seen.push(request.headers()["x-background-refresh"] || "");
  });
  await page.goto("/rovers");
  await expect(page.getByRole("heading", { name: "Rovers" })).toBeVisible();
  await expect.poll(() => seen.length).toBe(1);
  await page.clock.runFor(16000);
  await expect.poll(() => seen.length).toBe(2);
  expect(seen).toEqual(["", "1"]);
});

test("another session can be ended after confirmation", async ({ page }) => {
  let body;
  await page.route("**/api/user/sessions/revoke", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { success: true, removed: 1 } });
  });
  await page.goto("/user_settings");
  const current = page.getByRole("row", { name: /Chrome · Windows/ });
  await expect(current.getByText("This session")).toBeVisible();
  await expect(current.getByRole("button")).toHaveCount(0);
  await page
    .getByRole("row", { name: /Safari · iPhone/ })
    .getByRole("button", { name: "End session" })
    .click();
  expect(body).toBeUndefined();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /confirm|continue|end/i })
    .last()
    .click();
  await expect.poll(() => body).toEqual({ id: "b".repeat(64) });
});

test("overview scales to many stations and names those not ready", async ({
  page,
}) => {
  const stations = Array.from({ length: 24 }, (_, i) => ({
    id: i + 1,
    name: `BASE-${String(i + 1).padStart(2, "0")}`,
    receiver: "ok",
    rtcm: i === 20 ? "stale" : "ok",
    last_frame_age_seconds: i === 20 ? 95 : 0.5,
    frames_parsed: 10,
    crc_failures: 0,
  }));
  await page.route("**/api/diagnostics", async (route) => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, stations } });
  });
  await page.route("**/api/system/readiness", (route) =>
    route.fulfill({
      json: {
        ready: false,
        issues: [],
        stations: stations.map((s) => ({
          ...s,
          ready: s.rtcm === "ok",
          issues: s.rtcm === "ok" ? [] : ["receiver is not connected"],
        })),
      },
    }),
  );
  await page.goto("/dashboard");
  const main = page.getByRole("main");
  await expect(
    main.getByText("Ready for field work: 23 of 24 stations"),
  ).toBeVisible();
  await expect(
    main.getByText("BASE-21: receiver is not connected"),
  ).toBeVisible();
  // The station with a problem comes first in the table and in the menu.
  await expect(
    main.getByRole("table").first().getByRole("row").nth(1),
  ).toContainText("BASE-21");
  const menu = page.getByRole("navigation", { name: "Main navigation" });
  await expect(menu.getByText(/^BASE-/)).toHaveCount(6);
  await expect(menu.getByText(/^BASE-/).first()).toHaveText("BASE-21");
  await expect(
    menu.getByRole("link", { name: "All stations (24)" }),
  ).toBeVisible();
});

test("administrator is warned about an unencrypted connection", async ({
  page,
}) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Ready for field work")).toBeVisible();
  await expect(page.getByText(/not encrypted/)).toHaveCount(0);
  await page.addInitScript(() =>
    Object.defineProperty(window, "isSecureContext", { value: false }),
  );
  await page.reload();
  await expect(page.getByText(/not encrypted/)).toBeVisible();
});
