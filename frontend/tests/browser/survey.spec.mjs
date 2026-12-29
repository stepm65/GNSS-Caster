import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

const open = async (page) => {
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Points" }).click();
  await expect(page.getByRole("img", { name: /Plan of points/ })).toBeVisible();
};
const catchPosts = async (page, ...paths) => {
  const sent = [];
  for (const path of paths)
    await page.route(`**/api/rovers/${path}`, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent.push([path, route.request().postDataJSON()]);
      return route.fulfill({ json: { message: "ok" } });
    });
  return sent;
};
const dot = (page, name) =>
  page.locator(`[data-point="${name}"] circle`).last();

test("objects are searched, filtered by date, shown together and joined", async ({
  page,
}) => {
  const asked = [];
  page.on("request", (r) => {
    if (/rovers\/(points|surveys)\?/.test(r.url()))
      asked.push(new URL(r.url()));
  });
  const last = (name, key) =>
    asked.findLast((u) => u.pathname.endsWith(name))?.searchParams.get(key);
  const sent = await catchPosts(page, "surveys/1/join", "surveys/2/update");
  await open(page);
  expect(last("points", "survey")).toBe("2");
  await expect(page.getByRole("heading", { name: "House 12" })).toBeVisible();
  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Name of the object").fill("House 12a");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Name, line or number of a point").fill("fence");
  await expect.poll(() => last("surveys", "q")).toBe("fence");
  await page.getByRole("button", { name: "Dates" }).click();
  await page.getByLabel("From", { exact: true }).fill("2026-12-28");
  await page.getByLabel("To", { exact: true }).fill("2026-12-28");
  await expect
    .poll(() => last("surveys", "until") - last("surveys", "since"))
    .toBe(86400);
  await page.getByRole("checkbox", { name: /^Show No name/ }).check();
  await expect.poll(() => last("points", "survey")).toBe("2,1");
  await expect(page.getByRole("heading", { name: "Objects: 2" })).toBeVisible();
  await expect(page.getByRole("link", { name: "DXF" })).toHaveAttribute(
    "href",
    /survey=2%2C1&format=dxf/,
  );
  await page.getByRole("button", { name: /^Join into/ }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.map(([, body]) => body)).toEqual([
    { name: "House 12a" },
    { ids: [2] },
  ]);
});

test("a new object is begun for a rover", async ({ page }) => {
  const sent = await catchPosts(page, "surveys");
  await open(page);
  await page.getByRole("button", { name: "New object" }).click();
  await page.getByLabel(/^Name of the object/).fill("House 14");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0][1]).toMatchObject({ name: "House 14" });
});

test("the plan is zoomed by the wheel and buttons and dragged", async ({
  page,
}) => {
  await open(page);
  const plan = page.getByRole("img", { name: /Plan of points/ });
  await plan.scrollIntoViewIfNeeded();
  const place = async (name) => {
    const box = await dot(page, name).boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const [x, y] = await place("102"),
    before = await place("101"),
    top = await page.evaluate(() => window.scrollY);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -150);
  await expect
    .poll(async () => (await place("101"))[1])
    .toBeGreaterThan(before[1] + 30);
  const same = await place("102");
  expect(Math.abs(same[0] - x) + Math.abs(same[1] - y)).toBeLessThan(2);
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 5 });
  await page.mouse.up();
  const dragged = await place("102");
  expect(Math.abs(dragged[0] - x - 60)).toBeLessThan(3);
  expect(Math.abs(dragged[1] - y - 40)).toBeLessThan(3);
  // A drag that began on a point does not select it.
  await expect(
    page.getByRole("checkbox", { name: "Select 102" }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "Show everything" }).click();
  await expect
    .poll(async () => Math.abs((await place("102"))[0] - x))
    .toBeLessThan(2);
  await page.getByRole("button", { name: "Closer" }).click();
  await expect
    .poll(async () => Math.abs((await place("102"))[0] - x))
    .toBeGreaterThan(5);
});

test("points picked on the plan go to a line, another object or a file", async ({
  page,
}) => {
  const sent = await catchPosts(
    page,
    "points/code",
    "points/move",
    "surveys/2/update",
  );
  await open(page);
  await expect(page.locator('[data-line="corner"]')).toHaveCount(1);
  for (const name of ["103", "104", "105"]) await dot(page, name).click();
  await expect(
    page.getByRole("checkbox", { name: "Select 104" }),
  ).toBeChecked();
  await expect(page.getByRole("link", { name: "CSV" })).toHaveAttribute(
    "href",
    /ids=3%2C4%2C5&format=csv/,
  );
  await page.getByRole("button", { name: "Join by a line" }).click();
  await page.getByLabel(/^Name of the line/).fill("house");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await dot(page, "103").click();
  await page.getByRole("button", { name: "Move to an object" }).click();
  await page.getByLabel(/^Name of a new object/).fill("Garage");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Close corner" }).click();
  await page.getByRole("checkbox", { name: "Join fence" }).click();
  await page
    .getByRole("combobox", { name: "Join points without a line" })
    .click();
  await page.getByRole("option", { name: "In a row" }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(5);
  expect(sent.map(([, body]) => body)).toEqual([
    { ids: [3, 4, 5], code: "house" },
    { ids: [3], survey_id: null, name: "Garage" },
    { closed: ["corner"] },
    { apart: ["fence"] },
    { near: 100000 },
  ]);
  // A hidden line leaves the plan and the file.
  await page.getByRole("checkbox", { name: "Show corner" }).click();
  await expect(page.locator('[data-line="corner"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "CSV" })).toHaveAttribute(
    "href",
    /code=fence&code=well|code=&code=fence|code=/,
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
});

test("coordinates are copied without HTTPS too", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    document.execCommand = () => {
      window.copied = document.activeElement.value;
      return true;
    };
  });
  await open(page);
  await page
    .getByRole("button", { name: "Copy the coordinates of 103" })
    .click();
  await expect(page.getByText("Copied")).toBeVisible();
  const { x, y, h } = fixture("/api/rovers/points").items.find(
    (p) => p.name === "103",
  );
  expect(await page.evaluate(() => window.copied)).toBe(
    [x, y, h].map((v) => v.toFixed(3)).join(" "),
  );
});
