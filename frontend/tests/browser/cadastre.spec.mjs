import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { deflateRawSync } from "node:zlib";
import { fixture } from "../fixtures.mjs";

const corner = (x, y, delta = 0.1) =>
  `<ordinate><x>${x}</x><y>${y}</y><ord_nmb>1</ord_nmb><num_geopoint>1</num_geopoint><delta_geopoint>${delta}</delta_geopoint></ordinate>`;
const ring = (...corners) =>
  `<spatial_element><ordinates>${corners.map((c) => corner(...c)).join("")}</ordinates></spatial_element>`;
const contour = (...rings) =>
  `<contours><contour><number_pp>1</number_pp><entity_spatial><sk_id>МСК-22, зона 2</sk_id><spatials_elements>${rings.join("")}</spatials_elements></entity_spatial></contour></contours>`;
const box = (x, y, size) =>
  ring([x, y], [x, y + size], [x + size, y + size, 0.3], [x + size, y], [x, y]);
const record = (tag, number, inner) =>
  `<${tag}><object><common_data><type><code>1</code><value>Участок</value></type><cad_number>${number}</cad_number></common_data></object>${inner}</${tag}>`;
// Made by the published scheme of a cadastral plan of the territory.
const plan = `<?xml version="1.0" encoding="UTF-8"?>
<extract_cadastral_plan_territory guid="x"><details_statement><group_top_requisites><date_formation>2026-12-20</date_formation></group_top_requisites></details_statement>
<cadastral_blocks><cadastral_block><cadastral_number>22:01:010101</cadastral_number><record_data><base_data>
<land_records>${record(
  "land_record",
  "22:01:010101:5",
  `<cad_links><common_land><common_land_cad_number><cad_number>22:01:000000:1</cad_number></common_land_cad_number></common_land></cad_links>
  <params><area><value>400</value><inaccuracy>7</inaccuracy></area><permitted_use><permitted_use_established><by_document>Для ИЖС &amp; сада</by_document></permitted_use_established></permitted_use></params>
  <address_location><address><readable_address>ул. Садовая, 12</readable_address></address></address_location>
  <contours_location>${contour(box(602630, 2388130, 20), box(602635, 2388140, 3))}</contours_location>`,
)}${record("land_record", "22:01:010101:6", "<params><area><value>9</value></area></params>")}</land_records>
<build_records>${record("build_record", "22:01:010101:77", `<params><area>81.5</area><purpose><value>Жилое</value></purpose></params>${contour(box(602632, 2388132, 6))}`)}</build_records>
<spatial_data><entity_spatial><sk_id>МСК-22, зона 2</sk_id><spatials_elements>${box(602500, 2388000, 400)}</spatials_elements></entity_spatial></spatial_data>
</base_data></record_data></cadastral_block></cadastral_blocks></extract_cadastral_plan_territory>`;

function zip(name, body) {
  const data = deflateRawSync(Buffer.from(body)),
    title = Buffer.from(name),
    local = Buffer.alloc(30),
    central = Buffer.alloc(46),
    end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(title.length, 26);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(title.length, 28);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + title.length + data.length, 16);
  return Buffer.concat([local, title, data, central, title, end]);
}
const axe = async (page) => {
  await page.waitForFunction(() =>
    document.getAnimations().every((item) => item.playState !== "running"),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
};

test("a file of Rosreestr is read here and laid under the points", async ({
  page,
}) => {
  const sent = [];
  // What the caster would answer: the same boundaries with places on the map.
  const placed = () =>
    sent
      .flatMap((part) => part.items)
      .map((item, i) => ({
        ...item,
        id: i + 1,
        plan: "22:01:010101",
        formed: "2026-12-20",
        rings: item.rings.map((r) =>
          r.map(([x, y]) => [
            x,
            y,
            53.36 + (x - 602641.251) / 111320,
            83.79 + (y - 2388135.986) / 66450,
          ]),
        ),
      }))
      .reverse();
  await page.route("**/api/rovers/cadastre", (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { id: 3, message: "ok" } });
    }
    return route.fulfill({
      json: {
        flat: true,
        system: "МСК-22, зона 2",
        plans: sent.length
          ? [
              {
                id: 3,
                name: "22:01:010101",
                formed: "2026-12-20",
                system: "МСК-22, зона 2",
                objects: 3,
                away: 1300,
              },
            ]
          : [],
      },
    });
  });
  await page.route("**/api/rovers/cadastre/objects?*", (route) =>
    route.fulfill({ json: { items: placed(), truncated: false } }),
  );
  await page.goto("/survey");
  await page.getByRole("button", { name: "Layers" }).click();
  await page.getByRole("button", { name: "Add Rosreestr boundaries" }).click();
  const input = page.locator('input[type="file"]');
  await input.setInputFiles({
    name: "report.xml",
    mimeType: "text/xml",
    buffer: Buffer.from("<html><body>no</body></html>"),
  });
  await expect(page.getByText(/report.xml: no boundaries found/)).toBeVisible();
  expect(sent).toEqual([]);
  // An archive in an archive, as the portal sends it.
  await input.setInputFiles({
    name: "answer.zip",
    mimeType: "application/zip",
    buffer: zip("inner.zip", zip("plan.xml", plan)),
  });
  await expect(
    page.getByText(
      "Boundaries loaded: 3. Without coordinates in Rosreestr: 1.",
    ),
  ).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    name: "22:01:010101",
    formed: "2026-12-20",
    system: "МСК-22, зона 2",
    last: true,
  });
  expect(sent[0].items.map((i) => [i.kind, i.number, i.rings.length])).toEqual([
    ["land", "22:01:010101:5", 2],
    ["building", "22:01:010101:77", 1],
    ["quarter", "22:01:010101", 1],
  ]);
  expect(sent[0].items[0]).toMatchObject({
    area: 400,
    purpose: "Для ИЖС & сада",
    address: "ул. Садовая, 12",
    accuracy: 0.3,
  });
  expect(sent[0].items[1]).toMatchObject({ area: 81.5, purpose: "Жилое" });
  await axe(page);
  await page.getByRole("button", { name: "Close" }).last().click();
  await page
    .locator('[data-border="22:01:010101:5"] path')
    .dispatchEvent("click");
  const card = page.getByRole("region", { name: "Parcel 22:01:010101:5" });
  await expect(card).toContainText("ул. Садовая, 12");
  await expect(card).toContainText("accuracy of corners 0.30 m");
  await axe(page);
  // A measured point is compared with the nearest boundary.
  await page.locator('[data-point="101"] circle').last().click();
  await expect(page.getByRole("region", { name: "Point 101" })).toContainText(
    /[\d.]+ m to the boundary of (Parcel|Building) 22:01:010101:\d+, (in|out)side/,
  );
  await page.getByRole("button", { name: "Layers" }).click();
  await page.getByRole("switch", { name: "Rosreestr boundaries" }).click();
  await expect(page.locator("[data-border]")).toHaveCount(0);
});

test("a plane system is needed and a distant plan is told", async ({
  page,
}) => {
  await page.route("**/api/rovers/cadastre", (route) =>
    route.fulfill({
      json: {
        flat: false,
        plans: [
          {
            id: 1,
            name: "22:01:010101",
            formed: "",
            system: "",
            objects: 1,
            away: 1000000,
          },
        ],
      },
    }),
  );
  await page.goto("/survey");
  await page.getByRole("button", { name: "Layers" }).click();
  await page.getByRole("button", { name: "Rosreestr files: 1" }).click();
  await expect(
    page.getByText(/Choose the regional coordinate system/),
  ).toBeVisible();
  await expect(
    page.getByText(/22:01:010101: the boundaries are 1,000/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete 22:01:010101" }),
  ).toBeVisible();
  expect(fixture("/api/rovers/cadastre").plans).toEqual([]);
});
