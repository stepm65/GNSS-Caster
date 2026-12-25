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
