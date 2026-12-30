import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

const open = async (page) => {
  await page.goto("/survey");
  await expect(plan(page)).toBeVisible();
};
const plan = (page) => page.getByRole("group", { name: /Plan of points/ });
const table = (page) => page.getByRole("button", { name: /^Table: / }).click();
const axe = async (page) => {
  // Colours are only meaningful once transitions have ended.
  await page.waitForFunction(() =>
    document.getAnimations().every((item) => item.playState !== "running"),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
};
const catchPosts = async (page, ...paths) => {
  const sent = [];
  for (const path of paths)
    await page.route(`**/api/rovers/${path}`, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent.push([path, route.request().postDataJSON()]);
      return route.fulfill({ json: { id: 7, message: "ok" } });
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
  await table(page);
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
  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menuitem", { name: "DXF" })).toHaveAttribute(
    "href",
    /survey=2%2C1&format=dxf/,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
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
  await expect(page.getByRole("region", { name: "Point 102" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show everything" }).click();
  await expect
    .poll(async () => Math.abs((await place("102"))[0] - x))
    .toBeLessThan(2);
  await page.getByRole("button", { name: "Closer" }).click();
  await expect
    .poll(async () => Math.abs((await place("102"))[0] - x))
    .toBeGreaterThan(5);
});

test("a line is drawn by taps, closed, saved and undone", async ({ page }) => {
  const sent = await catchPosts(
    page,
    "surveys/2/lines",
    "surveys/2/lines/7/delete",
  );
  await open(page);
  await page.getByRole("button", { name: "Line", exact: true }).click();
  for (const name of ["105", "103", "104"]) await dot(page, name).click();
  await expect(page.locator('[data-line="draft"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Remove the last" }).click();
  await dot(page, "101").click();
  // The first point again closes the line, and the area appears.
  await dot(page, "105").click();
  await expect(page.getByRole("form", { name: "Line" })).toContainText("m²");
  await axe(page);
  await page.getByRole("textbox", { name: "Name of the line" }).fill("Yard");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator('[data-line="draft"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0][1]).toEqual({ ids: [5, 3, 1], closed: true, name: "Yard" });
  // Without a name it gets a number; Enter is enough.
  await dot(page, "103").click();
  await dot(page, "104").click();
  await page.getByRole("textbox", { name: "Name of the line" }).press("Enter");
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2][1]).toEqual({ ids: [3, 4], closed: false, name: "Line 1" });
});

test("a line is opened by a tap, changed and deleted", async ({ page }) => {
  const sent = await catchPosts(
    page,
    "surveys/2/lines",
    "surveys/2/lines/1/delete",
    "surveys/2/update",
  );
  await open(page);
  const hit = (name) =>
    page.locator(`[data-line="${name}"] [data-hit]`).dispatchEvent("click");
  await hit("House");
  const card = page.getByRole("region", { name: "Line House" });
  await expect(card).toContainText("m²");
  await card.getByRole("button", { name: "Edit" }).click();
  await dot(page, "105").click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0][1]).toEqual({
    kind: "building",
    id: 1,
    ids: [1, 2, 4, 5],
    closed: false,
    name: "House",
  });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await hit("House");
  await card.getByRole("button", { name: "Delete the line" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2][1]).toEqual({
    kind: "building",
    id: 1,
    ids: [1, 2, 4],
    closed: true,
    name: "House",
  });
  // A line of a code becomes a drawn one when it is changed.
  await hit("corner");
  await page
    .getByRole("region", { name: "Line corner" })
    .getByRole("button", { name: "Edit" })
    .click();
  await dot(page, "103").click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3][1]).toMatchObject({ ids: [1, 2, 3], instead: "corner" });
});

test("a distance is measured and nothing is saved", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Measure" }).click();
  await dot(page, "101").click();
  await dot(page, "102").click();
  const status = page.getByRole("status");
  await expect(status).toContainText(/^[\d.]+ m/);
  await dot(page, "104").click();
  await dot(page, "101").click();
  await expect(status).toContainText("m²");
  await page.keyboard.press("Escape");
  await expect(status).toContainText("Tap two or more points");
});

test("the plan takes the whole screen and gives it back", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("navigation")).toBeVisible();
  const before = await plan(page).boundingBox();
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect
    .poll(async () => (await plan(page).boundingBox()).x)
    .toBeLessThan(before.x);
  await expect(page.getByRole("button", { name: "House 12" })).toBeVisible();
  await dot(page, "103").click();
  await page.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Collapse" }).click();
  await expect
    .poll(async () => (await plan(page).boundingBox()).x)
    .toBe(before.x);
});

test("a map goes under the plan only when it is asked for", async ({
  page,
}) => {
  const asked = [];
  await page.route("https://tile.openstreetmap.org/**", (route) => {
    asked.push(route.request());
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    });
  });
  await open(page);
  const bar = page.getByText(/^\d+ m$/);
  await expect(bar).not.toHaveText("100 m");
  await page.getByRole("button", { name: "Layers" }).click();
  expect(asked).toEqual([]);
  await page.getByRole("combobox", { name: "Map" }).click();
  await page.getByRole("option", { name: "OpenStreetMap" }).click();
  // The closing menu is still in the page for a moment.
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
  await expect.poll(() => asked.length).toBeGreaterThan(3);
  expect(asked[0].url()).toMatch(/\/1[5-9]\/\d+\/\d+\.png$/);
  await expect(bar).toHaveText("100 m");
  // Another object opens at the same scale, however close the last one was.
  for (let i = 0; i < 12; i++)
    await page.getByRole("button", { name: "Closer" }).click();
  await expect(page.locator("img").first()).toBeAttached();
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: /^No name/ }).click();
  await expect(bar).toHaveText("100 m");
  expect(asked[0].headers().referer).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  await expect(
    page.getByRole("link", { name: "© OpenStreetMap" }),
  ).toBeVisible();
  await axe(page);
  await page.getByRole("switch", { name: "Lines and areas" }).click();
  await expect(page.locator('[data-line="House"]')).toHaveCount(0);
  await page.reload();
  await expect.poll(() => page.locator("img").count()).toBeGreaterThan(3);
});

test("Rosreestr layers are set up and proxied through the caster", async ({
  page,
}) => {
  const direct = [],
    proxied = [];
  await page.route("https://nspd.gov.ru/**", (route) => {
    direct.push(route.request());
    return route.fulfill({ status: 403, body: "" });
  });
  await page.route("**/api/rovers/map/tile?*", (route) => {
    proxied.push(new URL(route.request().url()));
    return route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
  });
  let saved = null;
  await page.route("**/api/rovers/map/nspd", (route) => {
    if (route.request().method() === "POST") {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: saved || { referer: "", layers: [] } });
  });
  await open(page);
  await page.getByRole("button", { name: "Layers" }).click();
  await page
    .getByRole("button", { name: "Add Rosreestr (NSPD) layers" })
    .click();
  // The referer that the portal accepts is pre-filled.
  await expect(page.getByRole("textbox", { name: "Referer" })).toHaveValue(
    /nspd\.gov\.ru\/map\?theme_id=1/,
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  expect(saved.referer).toContain("nspd.gov.ru/map?theme_id=1");
  expect(saved.layers.map((l) => [l.key, l.id, l.name])).toEqual([
    ["parcels", "36048", "Земельные участки из ЕГРН"],
    ["buildings", "36049", "Здания"],
    ["quarters", "36071", "Кадастровые кварталы"],
  ]);
  // Turn on two layers; tiles come from the caster, never straight from nspd.
  await page.getByRole("switch", { name: "Земельные участки из ЕГРН" }).click();
  await page.getByRole("switch", { name: "Здания" }).click();
  await expect
    .poll(() =>
      [...new Set(proxied.map((u) => u.searchParams.get("nspd")))].sort(),
    )
    .toEqual(["buildings", "parcels"]);
  expect(proxied[0].pathname).toBe("/api/rovers/map/tile");
  expect(direct).toEqual([]);
});

test("a refusal of the map server is told in words", async ({ page }) => {
  const layers = [{ key: "parcels", name: "Parcels", id: "36048" }];
  let failed = false;
  await page.route("**/api/rovers/map/tile?*", (route) => {
    failed = true;
    return route.fulfill({ status: 502, body: "x" });
  });
  await page.route("**/api/rovers/map/nspd", (route) =>
    route.fulfill({
      json: {
        referer: "https://nspd.gov.ru/map",
        layers,
        problem: failed ? "The map server refused: 403" : "",
      },
    }),
  );
  await open(page);
  await page.getByRole("button", { name: "Layers" }).click();
  await page.getByRole("switch", { name: "Parcels" }).click();
  await expect(page.getByText("The map server refused: 403")).toBeVisible();
  // No torn pictures over the plan.
  expect(await page.locator("img:visible").count()).toBe(0);
  await axe(page);
});

test("a slow and failing portal still gives the whole map", async ({
  page,
}) => {
  const layers = [{ key: "parcels", name: "Parcels", id: "36048" }];
  const tries = new Map();
  let now = 0,
    most = 0;
  await page.route("**/api/rovers/map/tile?*", async (route) => {
    const url = route.request().url(),
      turn = (tries.get(url) || 0) + 1;
    tries.set(url, turn);
    const lost = turn === 1 && tries.size % 2;
    most = Math.max(most, ++now);
    await new Promise((done) => setTimeout(done, 300));
    now--;
    // Every other square is lost the first time.
    if (lost) return route.fulfill({ status: 502, body: "x" });
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"/>',
    });
  });
  await page.route("**/api/rovers/map/nspd", (route) =>
    route.fulfill({ json: { referer: "https://nspd.gov.ru/map", layers } }),
  );
  await open(page);
  await page.getByRole("button", { name: "Layers" }).click();
  await page.getByRole("switch", { name: "Parcels" }).click();
  const left = page.getByText(/^The map is loading, squares left: \d+$/);
  await expect(left).toBeVisible();
  await expect(left).toHaveCount(0, { timeout: 15000 });
  const all = await page.locator("img").count();
  expect(all).toBeGreaterThan(3);
  expect(await page.locator("img:visible").count()).toBe(all);
  expect(Math.max(...tries.values())).toBe(2);
  expect(most).toBeLessThanOrEqual(4);
  // Leaving in the middle of the work gives the doors back.
  await page.getByRole("button", { name: "Closer" }).click();
  await page.waitForTimeout(250);
  await page.getByRole("button", { name: "Closer" }).click();
  await expect(left).toBeVisible();
  await expect(left).toHaveCount(0, { timeout: 15000 });
});

test("a plan is made on a sheet with a stamp", async ({ page }) => {
  const asked = [];
  let refuse = true;
  await page.route("**/api/rovers/drawings", (route) =>
    route.fulfill({
      json: {
        drawings: [{ id: 5, name: "school.dwg", system: "", away: 0 }],
        flat: true,
        system: "msk22-2",
        title: "МСК-22, зона 2",
      },
    }),
  );
  await page.route("**/api/rovers/sheet/file?*", (route) => {
    asked.push(new URL(route.request().url()).searchParams);
    if (refuse)
      return route.fulfill({
        status: 400,
        json: {
          error:
            "The drawing does not fit the paper: choose a smaller scale or a larger format",
        },
      });
    return route.fulfill({
      contentType: "application/pdf",
      headers: {
        "content-disposition": "attachment; filename=plan_1-1000.pdf",
        "x-labels-skipped": "3",
      },
      body: "%PDF-1.5",
    });
  });
  const sent = await catchPosts(page, "sheet");
  await open(page);
  await page.getByRole("button", { name: "Download" }).click();
  await page.getByRole("menuitem", { name: /Topographic plan/ }).click();
  const form = page.getByRole("dialog");
  await expect(form.getByRole("textbox", { name: "Object" })).toHaveValue(
    "House 12",
  );
  await axe(page);
  await form.getByRole("combobox", { name: "Paper" }).click();
  await page.getByRole("option", { name: "A4" }).click();
  await form.getByRole("button", { name: "Download PDF" }).click();
  await expect(form.getByText(/does not fit the paper/)).toBeVisible();
  expect(sent).toEqual([]);
  refuse = false;
  await form.getByRole("combobox", { name: /^Scale/ }).click();
  await page.getByRole("option", { name: "1:1000", exact: true }).click();
  await form.getByRole("textbox", { name: "Surname 5" }).fill("Петров");
  const download = page.waitForEvent("download");
  await form.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toBe("plan_1-1000.pdf");
  await expect(form.getByText(/Labels without room: 3/)).toBeVisible();
  const settings = JSON.parse(asked.at(-1).get("settings"));
  expect(settings).toMatchObject({ scale: 1000, format: "A4", interval: 0 });
  expect(settings.roles[4]).toEqual(["Инженер", "Петров"]);
  expect(asked.at(-1).get("survey")).toBe("2");
  expect(sent[0][1].scale).toBe(1000);
  expect(settings.legend).toBe(false);
  expect(settings.plans || []).toEqual([]);
  await form.getByLabel("Table of signs on the sheet").click();
  await form.getByLabel("Old plan under the survey: school.dwg").click();
  // Any other scale.
  await form.getByRole("combobox", { name: /^Scale/ }).click();
  await page.getByRole("option", { name: "Another one" }).click();
  await form.getByRole("spinbutton", { name: "Scale 1:" }).fill("750");
  await form.getByRole("button", { name: "Download DXF" }).click();
  await expect.poll(() => asked.at(-1).get("format")).toBe("dxf");
  expect(JSON.parse(asked.at(-1).get("settings"))).toMatchObject({
    scale: 750,
    legend: true,
    plans: [5],
  });
  await form.getByRole("button", { name: "Download DWG" }).click();
  await expect.poll(() => asked.at(-1).get("format")).toBe("dwg");
  expect(JSON.parse(asked.at(-1).get("settings")).font).toBe("D431");
  // A font of one's own for PDF, and back.
  const fonts = [];
  await page.route("**/api/rovers/sheet/font", (route) => {
    const size = route.request().postDataBuffer()?.length || 0;
    fonts.push(size);
    return route.fulfill(
      size === 3
        ? {
            status: 400,
            json: {
              error:
                "Invalid font: a TrueType file with Russian letters is needed",
            },
          }
        : {
            json: {
              message: size ? "Font saved" : "Font removed",
              font: size ? "D431" : null,
            },
          },
    );
  });
  const file = (buffer) => ({ name: "a.ttf", mimeType: "font/ttf", buffer });
  // The drawing is still being taken: until then a file is not looked at.
  await expect(form.getByText("Load a TTF file")).toBeEnabled();
  await form
    .locator('input[type="file"]')
    .setInputFiles(file(Buffer.from("bad")));
  await expect(form.getByText(/with Russian letters/)).toBeVisible();
  await form
    .locator('input[type="file"]')
    .setInputFiles(file(Buffer.alloc(50)));
  await expect(form.getByText("Font in PDF: D431")).toBeVisible();
  await form.getByRole("button", { name: "Use the built-in one" }).click();
  await expect(form.getByText("Font in PDF: built-in")).toBeVisible();
  expect(fonts).toEqual([3, 50, 0]);
});

test("what is written about lines and points is seen on the map", async ({
  page,
}) => {
  const answer = structuredClone(fixture("/api/rovers/points"));
  answer.lines[1].note = "d-110 PE, -1.8";
  answer.items.find((p) => p.name === "103").note = "KK-4";
  await page.route("**/api/rovers/points?*", (route) =>
    route.fulfill({ json: answer }),
  );
  const sent = await catchPosts(
    page,
    "surveys/2/lines",
    "surveys/2/update",
    "points/3/update",
  );
  await open(page);
  await expect(plan(page).getByText("d-110 PE, -1.8")).toBeVisible();
  await expect(plan(page).getByText("KK-4")).toBeVisible();
  const about = page.getByRole("textbox", {
      name: "Diameter, material, depth",
    }),
    hit = (name) =>
      page.locator(`[data-line="${name}"] [data-hit]`).dispatchEvent("click");
  await hit("House");
  await expect(about).toHaveValue("d-110 PE, -1.8");
  await about.fill("steel");
  await about.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual([
    "surveys/2/lines",
    { id: 1, name: "House", ids: [1, 2, 4], closed: true, note: "steel" },
  ]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => sent.at(-1)[1].note).toBe("d-110 PE, -1.8");
  await hit("corner");
  await expect(about).toHaveValue("");
  await about.fill(" d=57 ");
  await about.blur();
  await expect
    .poll(() => sent.at(-1)[1])
    .toEqual({ notes: { corner: "d=57" } });
  await dot(page, "103").click();
  await page.getByRole("button", { name: "Edit" }).click();
  const caption = page.getByRole("textbox", { name: "Caption on the plan" });
  await expect(caption).toHaveValue("KK-4");
  await caption.fill("top of the pipe");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.at(-1)[1].note).toBe("top of the pipe");
});

test("lines and points know what they are", async ({ page }) => {
  const sent = await catchPosts(
    page,
    "surveys/2/lines",
    "points/kind",
    "surveys/2/update",
  );
  const choose = async (name, option) => {
    await page.getByRole("combobox", { name }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
    await expect(page.locator('[role="listbox"]')).toHaveCount(0);
  };
  await open(page);
  // A new line: its kind gives it a name, a typed name stays.
  await page.getByRole("button", { name: "Line", exact: true }).click();
  await dot(page, "103").click();
  await dot(page, "104").click();
  const name = page.getByRole("textbox", { name: "Name of the line" });
  await choose("What it is", "Fence");
  await expect(name).toHaveValue("Fence");
  await name.fill("North side");
  await choose("What it is", "Water pipe");
  await expect(name).toHaveValue("North side");
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0][1]).toMatchObject({ kind: "water", name: "North side" });
  // A point: its card, and the way back.
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await dot(page, "103").click();
  await choose("What it is", "Water well");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1][1]).toEqual({ ids: [3], kind: "well_water" });
  await axe(page);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2][1]).toEqual({ ids: [3], kind: "" });
  // Several points at once.
  await page.getByRole("button", { name: "Select more" }).click();
  await dot(page, "104").click();
  await choose("What it is", "Tree");
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3][1]).toEqual({ ids: [3, 4], kind: "tree" });
});

test("a line of points gets a kind without being drawn anew", async ({
  page,
}) => {
  const sent = await catchPosts(page, "surveys/2/update");
  await open(page);
  await page
    .locator('[data-line="corner"] [data-hit]')
    .dispatchEvent("click", { bubbles: true });
  await page.getByRole("combobox", { name: "What it is" }).click();
  await page.getByRole("option", { name: "Kerb" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0][1]).toEqual({ kinds: { corner: "curb" } });
});

test("picked points go to a line, another object or a file", async ({
  page,
}) => {
  const sent = await catchPosts(
    page,
    "surveys/2/lines",
    "points/move",
    "surveys/2/update",
  );
  await open(page);
  await dot(page, "103").click();
  await page.getByRole("button", { name: "Select more" }).click();
  for (const name of ["104", "105"]) await dot(page, name).click();
  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menuitem", { name: "CSV" })).toHaveAttribute(
    "href",
    /ids=3%2C4%2C5&format=csv/,
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Join by a line" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await dot(page, "103").click();
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await page.getByLabel(/^Name of a new object/).fill("Garage");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await table(page);
  await page.getByRole("checkbox", { name: "Close corner" }).click();
  await page.getByRole("checkbox", { name: "Join fence" }).click();
  await page
    .getByRole("combobox", { name: "Join points without a line" })
    .click();
  await page.getByRole("option", { name: "In a row" }).click();
  // The closing menu is still in the page for a moment.
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(5);
  expect(sent.map(([, body]) => body)).toEqual([
    { ids: [3, 4, 5], closed: false, name: "Line 1" },
    { ids: [3], survey_id: null, name: "Garage" },
    { closed: ["corner"] },
    { apart: ["fence"] },
    { near: 100000 },
  ]);
  await axe(page);
  // Without its corners a drawn line leaves the plan and the file too.
  await page.getByRole("checkbox", { name: "Show corner" }).click();
  await expect(page.locator('[data-line="corner"]')).toHaveCount(0);
  await expect(page.locator('[data-line="House"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menuitem", { name: "DXF" })).toHaveAttribute(
    "href",
    /code=.*&hide=2%3A1&format=dxf/,
  );
});

test("everything is at hand on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page);
  await page.getByRole("button", { name: "House 12" }).click();
  await expect(page.getByRole("button", { name: "New object" })).toBeVisible();
  await page
    .getByRole("button", { name: /^House 12/ })
    .last()
    .click();
  await expect(page.getByRole("button", { name: "New object" })).toHaveCount(0);
  await dot(page, "103").click();
  await expect(page.getByRole("region", { name: "Point 103" })).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Line from here" }).click();
  await expect(page.getByRole("form", { name: "Line" })).toBeInViewport({
    ratio: 1,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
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
  await dot(page, "103").click();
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

test("photos of a point are seen, deleted and downloaded", async ({ page }) => {
  let ids = [31, 32];
  const kept = fixture("/api/rovers/points");
  await page.route("**/api/rovers/points?*", (route) =>
    route.fulfill({
      json: {
        ...kept,
        items: kept.items.map((p, i) => (i ? p : { ...p, photos: ids })),
      },
    }),
  );
  await page.route("**/api/rovers/photos/*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>',
    }),
  );
  const sent = await catchPosts(page, "photos/32/delete");
  await open(page);
  const name = kept.items[0].name;
  await dot(page, name).click();
  await page
    .getByRole("button", { name: `Photo 1 of point ${name}`, exact: true })
    .click();
  const shown = page.getByRole("dialog");
  await expect(shown.getByRole("img")).toHaveAttribute("src", /photos\/31$/);
  await axe(page);
  await shown.getByRole("button", { name: "Next" }).click();
  await expect(shown.getByRole("img")).toHaveAttribute("src", /photos\/32$/);
  await shown.getByRole("button", { name: "Delete" }).click();
  expect(sent).toEqual([]);
  ids = [31];
  await shown.getByRole("button", { name: "Yes, delete the photo" }).click();
  await expect(shown).toHaveCount(0);
  expect(sent.length).toBe(1);
  await expect(page.getByRole("button", { name: /^Photo \d of/ })).toHaveCount(
    1,
  );
  await page.getByRole("button", { name: "Download" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Photos (ZIP)" }),
  ).toHaveAttribute("href", /photos\/archive\?.*survey=2/);
});
