import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

const file = (name) =>
  fileURLToPath(new URL(`../plans/${name}`, import.meta.url));

/** A caster that keeps plans: the base stands at the first corner of the plan. */
async function caster(page) {
  const kept = { posts: [], plans: [], parts: {} };
  const view = () => ({
    drawings: kept.plans,
    flat: true,
    system: "msk22-2",
    title: "МСК-22, зона 2",
  });
  await page.route("**/api/rovers/drawings**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (request.method() === "GET") {
      const number = path.match(/(\d+)\/body$/)?.[1];
      if (!number) return route.fulfill({ json: view() });
      const { x, y, layers, parts } = kept.parts[number];
      const grid = [0, 50, 100].flatMap((n) =>
        [0, 50, 100].map((e) => [53.36 + n / 111320, 83.79 + e / 66450]),
      );
      return route.fulfill({
        json: {
          id: number,
          x,
          y,
          layers,
          grid,
          parts,
          edges: [x, x + 100, y, y + 100],
        },
      });
    }
    const body = request.postDataJSON();
    kept.posts.push([path, body]);
    if (path.endsWith("/delete")) kept.plans = [];
    else if (path.endsWith("/system"))
      kept.plans = kept.plans.map((p) => ({ ...p, system: body.system }));
    else {
      const id = kept.posts.length;
      kept.parts[id] = { ...body, parts: [body] };
      kept.plans = [
        {
          id,
          name: body.name,
          layers: body.layers,
          system: "msk22-1",
          title: "МСК-22, зона 1",
          points: 9,
          loaded: 1_800_000_000,
          away: 0,
          lat: 53.3605,
          lon: 83.7905,
          reach: 70,
        },
      ];
      return route.fulfill({
        json: { ...view(), id, message: "The plan is loaded" },
      });
    }
    return route.fulfill({ json: { ...view(), message: "Done" } });
  });
  return kept;
}
const canvas = (page) => page.locator("canvas[data-plans]");

test("an old DWG is read in the browser and lies under the points", async ({
  page,
}) => {
  const kept = await caster(page);
  await page.goto("/survey");
  await page.getByRole("button", { name: "Layers" }).click();
  const layers = page.getByRole("region", { name: "Layers" });
  await layers.getByRole("button", { name: "Add an old plan" }).click();
  const form = page.getByRole("dialog", { name: "Old plans" }),
    input = form.locator('input[type="file"]');
  await input.setInputFiles({
    name: "a.dwg",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("AC1021 and nothing more"),
  });
  await expect(form.getByText(/version of DWG is not read/)).toBeVisible();
  await input.setInputFiles({
    name: "b.dxf",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(form.getByText(/no lines found/)).toBeVisible();
  expect(kept.posts).toEqual([]);

  await input.setInputFiles(file("2018.dwg"));
  await expect(form.getByText(/Lines and texts loaded: 17/)).toBeVisible();
  const [, sent] = kept.posts[0];
  expect([sent.name, sent.layers, sent.last]).toEqual([
    "2018.dwg",
    ["Забор", "Сети", "0"],
    true,
  ]);
  expect([sent.paths.length, sent.texts.length]).toEqual([15, 2]);
  await form.getByLabel("System of 2018.dwg").click();
  await page.getByRole("option", { name: "As in the survey" }).click();
  await expect.poll(() => kept.posts.at(-1)[1]).toEqual({ system: "" });
  await form.getByRole("button", { name: "Close", exact: true }).click();

  await expect(canvas(page)).toHaveAttribute("data-plans", "1");
  // Something is drawn, not only an empty sheet.
  const drawn = () =>
    canvas(page).evaluate((c) =>
      c
        .getContext("2d")
        .getImageData(0, 0, c.width, c.height)
        .data.some((v) => v),
    );
  expect(await drawn()).toBe(true);
  await layers.getByLabel("2018.dwg").click();
  await expect(canvas(page)).toHaveCount(0);
  await page.reload(); // the choice stays in this browser
  await expect(
    page.getByRole("button", { name: /^Point / }).first(),
  ).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);
});

test("the way of a rover shows its direction, solution and time", async ({
  page,
}) => {
  const asked = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/rovers/ways"))
      asked.push(new URL(r.url()).searchParams);
  });
  await page.goto("/survey");
  await page.getByRole("button", { name: "Layers" }).click();
  const layers = page.getByRole("region", { name: "Layers" });
  await layers.getByLabel("Track of the rover").first().click();
  const way = layers.getByRole("group", { name: "Track of the rover" });
  await expect(
    way.getByText("rover1: 1 h 33 min, 1,234 m, FIX 89 %"),
  ).toBeVisible();
  await expect(way.getByText("without corrections")).toBeVisible();
  expect(asked[0].get("rover")).toBe("1");
  await expect(canvas(page)).toHaveAttribute("data-ways", "1");
  expect(
    Number(await canvas(page).getAttribute("data-arrows")),
  ).toBeGreaterThan(3);
  await way.getByLabel("Colour").click();
  await page.getByRole("option", { name: "By the time at a place" }).click();
  await expect(way.getByText("longer than 10 min")).toBeVisible();

  await way.getByRole("combobox", { name: /^Time / }).click();
  await page.getByRole("option", { name: "A chosen day" }).click();
  await way.getByLabel("Date").fill("2026-12-05");
  await expect
    .poll(() => {
      const last = asked.at(-1);
      return [
        Number(last.get("until")) - Number(last.get("since")),
        last.get("rover"),
        new Date(last.get("since") * 1000).getDate(),
      ];
    })
    .toEqual([86399, null, 5]);
});
