import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

const axe = async (page) => {
  await page.waitForFunction(() =>
    document.getAnimations().every((item) => item.playState !== "running"),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
};
async function rover(page, place) {
  const live = fixture("/api/rovers/live");
  await page.route("**/api/rovers/live", (route) =>
    route.fulfill({
      json: { ...live, items: [{ ...live.items[0], ...place }] },
    }),
  );
}

test("a person is led along a line of the project, from stake to stake", async ({
  page,
}) => {
  await rover(page, { x: 8, y: 1, h: 101.8 });
  const asked = [];
  await page.route("**/api/rovers/way/*", (route) => {
    asked.push(route.request().url().split("/").at(-1));
    return route.fulfill({
      json: {
        name: "A1 – A2",
        line: [
          [0, 2, 100],
          [40, 2, 104],
        ],
      },
    });
  });
  await page.goto("/stakeout");
  await page.getByRole("button", { name: "Along a line" }).click();
  await axe(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Lead", exact: true })
    .click();
  const main = page.getByRole("main");
  await expect(main.getByText("Along the line A1 – A2")).toBeVisible();
  await expect(main.getByText("1.00 m", { exact: true })).toBeVisible();
  await expect(
    main.getByText("to the east, you are to the left of the line"),
  ).toBeVisible();
  await expect(main.getByText(/Height: fill up 0.80 m/)).toBeVisible();
  await main.getByLabel("Stakes").click();
  await page.getByRole("option", { name: "every 10 m" }).click();
  await expect(main.getByText(/Stake 10 m:/)).toBeVisible();
  await expect(main.getByText("2.24 m", { exact: true })).toBeVisible();
  await axe(page);
  expect(asked[0]).toBe("l11-12");
  await page.unroute("**/api/rovers/way/*");
  await page.route("**/api/rovers/way/*", (route) =>
    route.fulfill({ status: 404, json: { error: "Line not found" } }),
  );
  await expect(page.getByText(/The way is stopped/)).toBeVisible({
    timeout: 15000,
  });
});

test("a measured line is opened from the survey", async ({ page }) => {
  await page.goto("/survey");
  await page.getByRole("button", { name: /^Table:/ }).click();
  const lead = page.getByRole("link", { name: /^Lead along the line/ }).first();
  await expect(lead).toHaveAttribute("href", /stakeout\?line=w\d+-\d+$/);
});

test("a volume is counted against a level and refused with words", async ({
  page,
}) => {
  const asked = [];
  let refuse = true;
  await page.route("**/api/rovers/volume?*", (route) => {
    asked.push(new URL(route.request().url()).searchParams);
    return route.fulfill(
      refuse
        ? {
            status: 400,
            json: { error: "Invalid edge: its sides cross each other" },
          }
        : {
            json: {
              above: 120.5,
              below: 20.25,
              area: 400,
              points: 55,
              rare: 12.3,
            },
          },
    );
  });
  await page.goto("/survey");
  await page.getByRole("button", { name: "Volume", exact: true }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Compare with").click();
  await page.getByRole("option", { name: "A level" }).click();
  await expect(form.getByRole("button", { name: "Count" })).toBeDisabled();
  await form.getByLabel("Height of the level, m").fill("135,5");
  await form.getByRole("button", { name: "Count" }).click();
  await expect(form.getByText(/sides cross each other/)).toBeVisible();
  refuse = false;
  await form.getByRole("button", { name: "Count" }).click();
  await expect(form.getByText("120.5 m³")).toBeVisible();
  await expect(form.getByText("20.3 m³")).toBeVisible();
  await expect(form.getByText(/changes the volume by 8.0 m³/)).toBeVisible();
  await axe(page);
  expect([asked[1].get("by"), asked[1].get("level")]).toEqual([
    "level",
    "135,5",
  ]);
});

test("measurements are recorded and taken as RINEX", async ({ page }) => {
  const data = structuredClone(fixture("/api/base_stations/1/observations")),
    sent = [];
  await page.route("**/api/base_stations/1/observations", (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      data.items.unshift({
        ...data.items[0],
        name: "20270102_080000_1",
        started: data.now - 100,
        ended: 0,
        epochs: 0,
      });
    }
    return route.fulfill({ json: data });
  });
  await page.goto("/base_stations/1");
  await page.getByRole("tab", { name: "RINEX" }).click();
  await expect(page.getByText("6 h 0 min")).toBeVisible();
  await page.getByRole("button", { name: "File RINEX" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Name of the point (Latin letters)").fill("OMEGA");
  await form.getByLabel("Height of the antenna above the point, m").fill("1.5");
  await expect(form.getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    "/api/observations/20270101_080000_1/file?marker=OMEGA&antenna=&height=1.5",
  );
  await axe(page);
  await form.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Begin recording" }).click();
  await expect(
    page.getByText(/The receiver sends no measurements/),
  ).toBeVisible();
  expect(sent).toEqual([{ interval: 30, hours: 6 }]);
  await expect(
    page.getByRole("button", { name: "Begin recording" }),
  ).toHaveCount(0);
});
