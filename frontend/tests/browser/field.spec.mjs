import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { fixture } from "../fixtures.mjs";

const axe = async (page) => {
  // A colour that is still changing is not the colour people read.
  await page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect.getTiming().iterations !== Infinity)
        .map((a) => a.finished),
    );
  });
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
};

test("a rover now: solution, recording and what prevents it", async ({
  page,
}) => {
  let sent;
  await page.route("**/api/rovers/1/recording", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { settings: sent } });
  });
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Now" }).click();
  await expect(page.getByText("Fixed", { exact: true })).toBeVisible();
  await expect(page.getByText("Point recorded, averaging: 14")).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Recording of points" }).click();
  await page.getByLabel(/^Pole height/).fill("2");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(sent).toMatchObject({ record: true, pole: 2, hold: 5 });
  await page.route("**/api/rovers/live", (route) => {
    const data = fixture("/api/rovers/live");
    Object.assign(data.items[0], {
      fresh: false,
      fix: null,
      standing: null,
      problem: "no_position",
    });
    return route.fulfill({ json: data });
  });
  await expect(page.getByText(/turn on sending of NMEA GGA/)).toBeVisible({
    timeout: 8000,
  });
});

test("points are shown on a plan, named, exported and deleted", async ({
  page,
}) => {
  const sent = [];
  for (const path of ["points/5/update", "points/delete"])
    await page.route(`**/api/rovers/${path}`, (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { message: "Deleted points: 1" } });
    });
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Points" }).click();
  await expect(page.getByRole("img", { name: /Plan of points/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "TXT for CAD" })).toHaveAttribute(
    "href",
    /points\/export\?survey=2&format=txt/,
  );
  const row = page
    .getByRole("row")
    .filter({ has: page.getByRole("checkbox", { name: "Select 105" }) });
  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel(/^Line or note/).fill("tree");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select 105" }).check();
  await page.getByRole("button", { name: "Delete selected (1)" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Deleted points: 1")).toBeVisible();
  expect(sent).toEqual([
    { name: "105", code: "tree", pole: 1.8 },
    { ids: [5] },
  ]);
  await axe(page);
});

test("the plane is tied to the true coordinates of the base", async ({
  page,
}) => {
  const sent = [];
  await page.route("**/api/rovers/coordinates", (route) => {
    if (route.request().method() === "POST")
      sent.push(route.request().postDataJSON());
    return route.fulfill({ json: fixture("/api/rovers/coordinates") });
  });
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Points" }).click();
  await expect(page.getByText(/^Tied. Shift/)).toBeVisible();
  await page.getByLabel(/^True X/).fill("601516,635");
  await page.getByLabel(/^True Y/).fill("2387490.7");
  await page.getByLabel(/^True H/).fill("199");
  await page.getByRole("button", { name: "Tie", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({
    system: "msk22-2",
    known: { base_id: 1, x: "601516,635" },
  });
  await page.getByRole("combobox", { name: "Known mark" }).click();
  await page.getByRole("option", { name: /Measured point 103/ }).click();
  await expect(
    page.getByText(/height of the ground at this mark/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Tie", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].known).toMatchObject({ point_id: 3, h: "199" });
});

test("a zone is found by its region and must fit the base", async ({
  page,
}) => {
  let sent;
  await page.route("**/api/rovers/coordinates", (route) => {
    if (route.request().method() === "POST")
      sent = route.request().postDataJSON();
    return route.fulfill({ json: fixture("/api/rovers/coordinates") });
  });
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Points" }).click();
  const field = page.getByRole("combobox", { name: "System" });
  await field.fill("новосиб");
  await page.getByRole("option", { name: /МСК-54, зона 1/ }).click();
  await expect(
    page.getByText(/axis of this zone is 601 km away/),
  ).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => sent).toMatchObject({ system: "msk54-1", dx: 0 });
});

test("several marks are calculated, looked at, and only then saved", async ({
  page,
}) => {
  const sent = [];
  let saved = false;
  const mark = (name, dx, used = true) => ({
    ...{ name, lat: 53, lon: 83, alt: 1, x: 1, y: 1, h: 1 },
    ...{ dx, dy: 0.01, dh: -0.02, used },
  });
  await page.route("**/api/rovers/coordinates", (route) => {
    const body = fixture("/api/rovers/coordinates");
    if (route.request().method() === "POST") {
      const data = route.request().postDataJSON();
      sent.push(data);
      if (!data.check) saved = true;
      body.marks = [mark("A", 0.02), mark("B", -0.31), mark("C", 0.03)];
      if (data.marks)
        body.marks = data.marks.map((m) => ({ ...m, dx: 0, dy: 0, dh: 0 }));
      body.config.marks = [];
    } else if (saved) {
      body.marks = [mark("A", 0.02)];
      body.visits = [
        { name: "A", point: "7", started: 1, dx: 0.004, dy: 0, dh: 0.011 },
      ];
    }
    return route.fulfill({ json: body });
  });
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Points" }).click();
  // An exported file: any extension, names in either encoding.
  const choose = async (buffer) => {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByText("Open a file").click(),
    ]);
    await chooser.setFiles({ name: "list.cot", mimeType: "", buffer });
  };
  await choose(Buffer.from([0xee, 0xec, 0xe7, 0x31, 0x2c, 0x35]));
  await expect(page.getByLabel("List of marks")).toHaveValue("омз1,5");
  await choose(Buffer.from("омз2,5"));
  await expect(page.getByLabel("List of marks")).toHaveValue("омз2,5");
  await page.getByLabel("List of marks").fill("A;1;2;3;4;5;6");
  await page.getByRole("button", { name: "Calculate" }).click();
  await expect(page.getByText(/^Not saved yet. Marks: 3/)).toBeVisible();
  expect(sent[0]).toMatchObject({
    system: "msk22-2",
    check: true,
    marks_text: "A;1;2;3;4;5;6",
  });
  await axe(page);
  await page.getByRole("checkbox", { name: "Use B" }).click();
  await expect(page.getByText(/^Not saved yet. Marks: 2/)).toBeVisible();
  await expect(page.getByText(/only the shift is used/)).toBeVisible();
  expect(sent[1].marks.map((m) => m.used)).toEqual([true, false, true]);
  await page.getByRole("button", { name: "Use this tie" }).click();
  await expect(page.getByText(/^Tied. Marks: 1/)).toBeVisible();
  expect(sent[2].check).toBeUndefined();
  await expect(page.getByRole("row", { name: /^A 7 .*0\.004/ })).toBeVisible();
  await axe(page);
});
