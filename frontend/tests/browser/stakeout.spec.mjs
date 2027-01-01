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
  const seen = {
    layout: "nxyh",
    options: ["nyxh"],
    swap: "nyxh",
    flat: 1,
    twins: 0,
    far: { name: "К9", metres: 5200 },
    count: 2,
    exists: false,
    rows: [{ name: "К1", x: 602010, y: 2388015, h: null, code: "45" }],
  };
  await page.route("**/api/rovers/targets/preview", (route) => {
    const asked = route.request().postDataJSON();
    sent.push(asked);
    return route.fulfill(
      refuse
        ? { status: 400, json: { error: "Invalid line of a list: hello" } }
        : {
            json: {
              ...seen,
              exists: asked.name === "House",
              ...(asked.layout && { layout: "nyxh", options: ["nxyh"] }),
            },
          },
    );
  });
  await page.route("**/api/rovers/targets", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 3, message: "The list is loaded" } });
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
  const text = "К1 602010 2388015 130";
  await form.getByRole("button", { name: "Check the list" }).click();
  await expect(form.getByText(/hello/)).toBeVisible();
  refuse = false;
  await form.getByRole("button", { name: "Check the list" }).click();
  await expect(form.getByText("602,010.000")).toBeVisible();
  await expect(
    form.getByText("The point К9 is 5.20 km away from the others."),
  ).toBeVisible();
  await expect(form.getByText("Points without a height: 1")).toBeVisible();
  await form.getByLabel("What the columns are").click();
  await page.getByRole("option", { name: "Name, Y, X, height" }).click();
  await form.getByRole("button", { name: "Right, load" }).click();
  await expect(form).toHaveCount(0);
  expect(sent.splice(0)).toEqual([
    { name: "Склад", text },
    { name: "Склад", text },
    { name: "Склад", text, layout: "nyxh" },
    { name: "Склад", text, layout: "nyxh" },
  ]);
  // The name is taken: nothing is replaced in silence.
  await page.getByRole("button", { name: "Load points" }).click();
  await form.getByLabel("Name of the list").fill("House");
  await form.getByLabel("Points", { exact: true }).fill(text);
  await form.getByRole("button", { name: "Check the list" }).click();
  await expect(form.getByText(/There is a list with this name/)).toBeVisible();
  await expect(form.getByRole("button", { name: "Right, load" })).toHaveCount(
    0,
  );
  await form.getByRole("button", { name: "Keep both" }).click();
  await expect(form).toHaveCount(0);
  expect(sent.splice(0)[1].same).toBe("both");
  await page.route("**/api/rovers/targets/3/delete", (route) => {
    sent.push("deleted");
    return route.fulfill({ json: { message: "The list is deleted" } });
  });
  await page.getByRole("button", { name: "Delete the list" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(sent[0]).toBe("deleted");
});

test("after another tie a list leads nobody until it is checked", async ({
  page,
}) => {
  const targets = structuredClone(fixture("/api/rovers/targets"));
  let agreed = 0;
  await page.route("**/api/rovers/targets", (route) =>
    route.fulfill({ json: targets }),
  );
  await page.route("**/api/rovers/targets/3/agree", (route) => {
    agreed += 1;
    Object.assign(targets.lists[0], { same: true, check: false });
    return route.fulfill({ json: { message: "The list is confirmed" } });
  });
  await rover(page, { x: 602010, y: 2388021.5, h: 137.5 });
  await page.goto("/stakeout");
  const lead = page.getByRole("button", { name: "Lead to the point A1" });
  await lead.click();
  await expect(page.getByText("To the point A1")).toBeVisible();
  Object.assign(targets.lists[0], { same: false, check: true });
  await expect(page.getByText(/The way is stopped/)).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByText("To the point A1")).toHaveCount(0);
  await expect(lead).toBeDisabled();
  await page.getByRole("button", { name: "Checked" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(lead).toBeEnabled();
  expect(agreed).toBe(1);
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
