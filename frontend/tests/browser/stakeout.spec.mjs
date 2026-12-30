import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

/** The rover stands where the test says. */
async function rover(page, place) {
  const live = fixture("/api/rovers/live");
  await page.route("**/api/rovers/live", (route) =>
    route.fulfill({
      json: { ...live, items: [{ ...live.items[0], ...place }] },
    }),
  );
}

test("a point of a project is found on the ground", async ({ page }) => {
  const place = { x: 602010, y: 2388021.5, h: 137.5 };
  await rover(page, place);
  await page.goto("/stakeout");
  await expect(page.getByText("Set out: 1 of 2")).toBeVisible();
  await expect(page.getByText("+1.2 / −0.4 / —")).toBeVisible();
  await page.getByRole("button", { name: "Lead to the point A1" }).click();
  const guide = page.getByRole("main");
  await expect(
    guide.getByText("2.50 m", { exact: true }).first(),
  ).toBeVisible();
  await expect(guide.getByText("to the north-west")).toBeVisible();
  await expect(guide.getByText(/North 2.00 m/)).toBeVisible();
  await expect(guide.getByText(/West 1.50 m/)).toBeVisible();
  // The pole of 1.8 m stands on 135.7, the project is 135.2.
  await expect(guide.getByText(/Height: cut 0.50 m/)).toBeVisible();
  await page.waitForFunction(() =>
    document.getAnimations().every((item) => item.playState !== "running"),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
  Object.assign(place, { x: 602011.99, y: 2388020 });
  await page.unroute("**/api/rovers/live");
  await rover(page, place);
  await expect(guide.getByText("On the spot")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(guide.getByText("On the spot")).toHaveCount(0);
});

test("a list is loaded from a file, refused with words and deleted", async ({
  page,
}) => {
  const sent = [];
  let refuse = true;
  await page.route("**/api/rovers/targets", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill(
      refuse
        ? { status: 400, json: { error: "Invalid line of a list: hello" } }
        : { json: { id: 3, message: "The list is loaded" } },
    );
  });
  await page.goto("/stakeout");
  await page.getByRole("button", { name: "Load points" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("File with points").setInputFiles({
    name: "Склад.txt",
    mimeType: "text/plain",
    // Windows-1251: К1
    buffer: Buffer.from([0xca, 0x31, ...Buffer.from(" 602010 2388015 130")]),
  });
  await expect(form.getByLabel("Name of the list")).toHaveValue("Склад");
  await form.getByRole("button", { name: "Load", exact: true }).click();
  await expect(form.getByText(/hello/)).toBeVisible();
  refuse = false;
  await form.getByRole("button", { name: "Load", exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(sent[1]).toEqual({ name: "Склад", text: "К1 602010 2388015 130" });
  await page.route("**/api/rovers/targets/3/delete", (route) => {
    sent.push("deleted");
    return route.fulfill({ json: { message: "The list is deleted" } });
  });
  await page.getByRole("button", { name: "Delete the list" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(sent[2]).toBe("deleted");
});

test("a measured point is found from its card, on a phone too", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const point = fixture("/api/rovers/points").items[0];
  await rover(page, { x: point.x - 3, y: point.y, h: null });
  await page.goto(`/stakeout?point=${point.id}`);
  await expect(
    page.getByText(`To the point ${point.name}`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("to the north", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
