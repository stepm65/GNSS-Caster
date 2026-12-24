import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { station } from "../fixtures.mjs";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const reply = (json) => (route) => route.fulfill({ json });
async function qr(page) {
  const texts = [];
  await page.route("**/api/qr", (route) => {
    texts.push(route.request().postDataJSON().text);
    return route.fulfill({ json: { image: PNG } });
  });
  return texts;
}
async function accessible(page) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => 0))),
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
}

test("a new rover gets a card with its password and a QR code", async ({
  page,
}) => {
  const texts = await qr(page);
  let body;
  await page.route("**/api/rovers/create", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { message: "ok", id: 9 } });
  });
  await page.goto("/rovers");
  await page.getByRole("button", { name: "Add rover" }).click();
  await page.getByLabel("Username").fill("rover9");
  await page.getByRole("button", { name: "Generate" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  const card = page.getByRole("dialog", { name: "Access for rover9" });
  await expect(
    card.getByAltText("QR code with the access details"),
  ).toBeVisible();
  expect(body.password).toMatch(/^[A-Za-z2-9]{16}$/);
  await expect(card.getByText(body.password, { exact: true })).toBeVisible();
  expect(texts.at(-1)).toBe(
    `NTRIP\nHost: gnss.example.com\nPort: 2101\nMountpoint: BASE88\nUser: rover9\nPassword: ${body.password}`,
  );
  await accessible(page);
});

test("the card of an existing rover asks before changing the password", async ({
  page,
}) => {
  await qr(page);
  let body;
  await page.route("**/api/rovers/1/update", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { message: "Rover updated" } });
  });
  await page.goto("/rovers");
  await page.getByRole("button", { name: "QR code" }).click();
  const card = page.getByRole("dialog");
  await expect(card.getByText(/will not reconnect/)).toBeVisible();
  await expect(card.getByRole("img")).toHaveCount(0);
  expect(body).toBeUndefined();
  await card.getByRole("button", { name: /Set a new password/ }).click();
  await expect(card.getByAltText(/QR code/)).toBeVisible();
  expect(Object.keys(body)).toEqual(["password"]);
});

test("the public address is asked once and saved", async ({ page }) => {
  await page.route("**/api/ntrip/address", reply({ host: "", port: 2101 }));
  let body;
  await page.route("**/api/system/settings/update", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { message: "saved" } });
  });
  await page.goto("/rovers");
  await page.getByRole("button", { name: "QR code" }).click();
  await page.getByLabel("Public address").fill("caster.example.org");
  await page.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByText("caster.example.org")).toBeVisible();
  expect(body).toEqual({
    caster_host: "caster.example.org",
    caster_port: 2101,
  });
});

test("session history shows work, breaks and why it ended", async ({
  page,
}) => {
  const asked = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto("/rovers");
  await page.getByRole("tab", { name: "Session history" }).click();
  await expect(page.getByText("5 h 53 min")).toBeVisible();
  await expect(page.getByText("3, total 7 min")).toBeVisible();
  await expect(page.getByText("Connection lost")).toBeVisible();
  await page.getByLabel("Period").click();
  await page.getByRole("option", { name: "30 d" }).click();
  await expect
    .poll(() => asked.some((u) => u.endsWith("/api/rovers/sessions?days=30")))
    .toBe(true);
  await expect(page.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
    "href",
    "/api/rovers/sessions/export?days=30",
  );
  await accessible(page);
});

test("the wizard leads from an empty caster to rover access", async ({
  page,
}) => {
  const stations = [],
    mounts = [],
    rovers = [],
    sent = [];
  await qr(page);
  await page.route("**/api/base_stations", (r) =>
    r.fulfill({ json: stations }),
  );
  await page.route("**/api/mountpoints", (r) => r.fulfill({ json: mounts }));
  await page.route("**/api/rovers", (r) => r.fulfill({ json: rovers }));
  const post = (path, action) =>
    page.route(`**${path}`, (route) => {
      const body = route.request().postDataJSON();
      sent.push([path, body]);
      return route.fulfill({ json: action(body) || { message: "ok", id: 1 } });
    });
  await post("/api/base_stations/create", (b) => {
    stations.push({ ...station, ...b, id: 1 });
  });
  await post("/api/base_stations/1/update", () => {});
  await post("/api/base_stations/1/apply_config", () => {});
  await post("/api/mountpoints/create", (b) => {
    mounts.push({ ...b, id: 1, is_active: true });
  });
  await post("/api/rovers/create", (b) => {
    rovers.push({ ...b, id: 1 });
  });
  await page.goto("/setup");
  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Connected by USB" }).click();
  await page.getByLabel("Station name").fill("Крыша 1");
  await page.getByRole("button", { name: "Save station" }).click();
  await expect(page.getByRole("radio", { name: "Крыша 1" })).toBeChecked();
  await accessible(page);
  await next.click();
  await page.getByLabel("Position Mode").click();
  await page.getByRole("option", { name: "Known position" }).click();
  const send = page.getByRole("button", {
    name: "Save and send to the receiver",
  });
  await expect(send).toBeDisabled();
  await page.getByLabel("Latitude").fill("55.1");
  await page.getByLabel("Longitude").fill("82.9");
  await send.click();
  await expect(page.getByLabel("Mountpoint")).toHaveValue("KRYSHA_1");
  await page.getByRole("button", { name: "Create mountpoint" }).click();
  await page.getByLabel("Rover name").fill("rover1");
  await page.getByRole("button", { name: "Create access" }).click();
  await expect(page.getByAltText(/QR code/)).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(
    page.getByText("The station is ready", { exact: false }),
  ).toBeVisible();
  expect(sent.map(([path]) => path)).toEqual([
    "/api/base_stations/create",
    "/api/base_stations/1/update",
    "/api/base_stations/1/apply_config",
    "/api/mountpoints/create",
    "/api/rovers/create",
  ]);
  expect(sent[1][1]).toMatchObject({
    position_mode: "manual",
    manual_lat: 55.1,
    manual_lon: 82.9,
  });
  expect(sent[4][1].mountpoints).toEqual(["KRYSHA_1"]);
});

test("coordinates that the receiver refused stay on their step", async ({
  page,
}) => {
  await page.route("**/api/base_stations/1/update", reply({ message: "ok" }));
  await page.route("**/api/base_stations/1/apply_config", (r) =>
    r.fulfill({
      status: 409,
      json: { success: false, message: "Station is not connected" },
    }),
  );
  await page.goto("/setup");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: /Save and send/ }).click();
  await expect(page.getByText("Station is not connected")).toBeVisible();
  await expect(page.getByText(/saved in the caster/)).toBeVisible();
});

test("the overview points to the wizard only while something is missing", async ({
  page,
}) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Rovers online")).toBeVisible();
  await expect(page.getByText("Setup is not finished")).toHaveCount(0);
  await page.route("**/api/status", async (route) => {
    const json = await (await route.fetch()).json();
    json.database = { base_stations: 1, mountpoints: 0, rovers: 0 };
    return route.fulfill({ json });
  });
  await page.reload();
  await expect(
    page.getByText("Still missing: a mountpoint, a rover"),
  ).toBeVisible();
  await page.goto("/setup?role=viewer");
  await expect(page.getByText(/Only an operator/)).toBeVisible();
});
