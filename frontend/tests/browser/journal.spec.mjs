import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("the journal explains events, joins repeats and offers a way out", async ({
  page,
}) => {
  await page.goto("/logs");
  const list = page.getByRole("list", { name: "Event logs" });
  const off = list
    .getByRole("listitem")
    .filter({ hasText: "Receiver DIY-GNSS-MINI-88 is unavailable" });
  await expect(off).toHaveCount(1);
  await expect(off).toContainText("61 times");
  await off.getByRole("button").first().click();
  await expect(off).toContainText("Check that it is switched on");
  await expect(off.getByRole("link", { name: "Diagnostics" })).toHaveAttribute(
    "href",
    "/diagnostics",
  );
  await expect(off).toContainText("[Errno 112] Host is down");
  await expect(list).toContainText("admin changed settings");
  await expect(list).not.toContainText("payload");
  await page.waitForTimeout(400);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("filters go to the server and earlier records are added", async ({
  page,
}) => {
  const asked = [];
  const row = (id, message) => ({
    id,
    timestamp: 1766640000 + id * 7200,
    level: "INFO",
    module: "auth",
    message,
    ip_address: null,
  });
  await page.route("**/api/logs/page?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    asked.push(params);
    return route.fulfill({
      json: params.get("before")
        ? { items: [row(1, "User first logged in")], more: false, total: null }
        : { items: [row(9, "User last logged in")], more: true, total: 2 },
    });
  });
  await page.goto("/logs");
  await expect(page.getByText("last signed in")).toBeVisible();
  expect(asked[0].get("since")).toBeTruthy();
  await page.getByRole("button", { name: "Show earlier" }).click();
  await expect(page.getByText("first signed in")).toBeVisible();
  await expect(page.getByText("last signed in")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show earlier" })).toHaveCount(
    0,
  );
  expect(asked.at(-1).get("before")).toBe("9");
  await page.getByLabel("Importance").click();
  await page.getByRole("option", { name: "Only errors" }).click();
  await page.getByLabel("Search the whole journal").fill("wrong password");
  await expect
    .poll(() => asked.at(-1).get("q"), { timeout: 5000 })
    .toBe("wrong password");
  expect(asked.at(-1).get("level")).toBe("errors");
  expect(asked.at(-1).getAll("like")).toContain(
    "Failed login attempt for user %",
  );
  await page.getByText("Reset filters").click();
  await expect.poll(() => asked.at(-1).get("level")).toBe(null);
});

test("new events appear by themselves, wait during a pause and keep a line open", async ({
  page,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const off = "Base station B is unavailable: Host is down";
  const row = (id, message, level = "INFO") => ({
    id,
    timestamp: now - 100 + id,
    level,
    module: "bluetooth",
    message,
    ip_address: null,
  });
  let next = [];
  const asked = [];
  await page.route("**/api/logs/page?*", (route) => {
    const after = new URL(route.request().url()).searchParams.get("after");
    if (!after)
      return route.fulfill({
        json: {
          items: [row(5, off, "ERROR")],
          more: false,
          total: 1,
          newest: 5,
        },
      });
    asked.push(after);
    const items = next;
    next = [];
    return route.fulfill({ json: { items, more: false } });
  });
  await page.goto("/logs");
  const list = page.getByRole("list", { name: "Event logs" });
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await list.getByRole("button", { name: /Receiver B/ }).click();
  await expect(list).toContainText("switched on");
  next = [row(7, "User admin logged in"), row(6, off, "ERROR")];
  await expect(list).toContainText("admin signed in", { timeout: 8000 });
  await expect(list).toContainText("2 times");
  await expect(list).toContainText("switched on");
  await page.getByRole("button", { name: "Pause" }).click();
  next = [row(8, "User late logged in")];
  await expect(page.getByRole("button", { name: "Show new: 1" })).toBeVisible({
    timeout: 8000,
  });
  await expect(list).not.toContainText("late signed in");
  await page.getByRole("button", { name: "Show new: 1" }).click();
  await expect(list).toContainText("late signed in");
  await expect.poll(() => asked.at(-1), { timeout: 8000 }).toBe("8");
  expect(asked[0]).toBe("5");
});

test("the syslog server is tested before it is saved", async ({ page }) => {
  const sent = [];
  await page.route("**/api/logs/forward", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { config: null, state: {} } });
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      status: 400,
      json: { error: "The syslog server is unreachable: Connection refused" },
    });
  });
  await page.goto("/system_configuration?tab=journal");
  await expect(
    page.getByLabel("Keep actions of people for (days)"),
  ).toHaveValue("180");
  await page.getByRole("button", { name: "TLS" }).click();
  await page.getByLabel(/^Server/).fill("logs.example.com");
  await expect(page.getByLabel(/^Port/)).toHaveValue("6514");
  await page.getByRole("button", { name: "Test and turn on" }).click();
  await expect(page.getByText(/Connection refused/)).toBeVisible();
  expect(sent).toEqual([
    {
      protocol: "tls",
      host: "logs.example.com",
      port: 6514,
      level: "all",
      ca: "",
    },
  ]);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
});
