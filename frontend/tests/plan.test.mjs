import test from "node:test";
import assert from "node:assert/strict";
import {
  HEIGHT,
  WIDTH,
  measure,
  pan,
  plan,
  WIDE,
  tiles,
  zoom,
} from "../src/plan.js";

const at = (north, east, more = {}) => ({
  lat: 53 + north / 111320,
  lon: 83 + east / (111320 * Math.cos((53 * Math.PI) / 180)),
  ...more,
});
const point = (id, north, east) => at(north, east, { id, name: String(id) });

test("north is up, east is right, and the scale bar is true", () => {
  const drawing = plan([point(1, 0, 0), point(2, 100, 50)]);
  const [a, b] = drawing.points;
  assert.ok(b.y < a.y && b.x > a.x);
  const metre = drawing.scale.pixels / drawing.scale.metres;
  assert.ok(Math.abs((a.y - b.y) / metre - 100) < 1);
  assert.ok(Math.abs((b.x - a.x) / metre - 50) < 1);
  for (const p of drawing.points)
    assert.ok(
      p.x >= 0 && p.x <= drawing.width && p.y >= 0 && p.y <= drawing.height,
    );
});

test("one point, nothing at all, and a distant base", () => {
  assert.equal(plan([]), null);
  assert.ok(Number.isFinite(plan([point(1, 0, 0)]).points[0].x));
  const drawing = plan(
    [point(1, 0, 0), point(2, 30, 30)],
    [],
    [at(4000, 0, { name: "far" }), at(40, 0, { name: "near" })],
  );
  assert.deepEqual(drawing.far, ["far"]);
  assert.deepEqual(
    drawing.bases.map((b) => b.name),
    ["near"],
  );
});

test("the way of a rover alone may be fitted", () => {
  const far = [at(5000, 5000), at(5010, 5010)],
    both = plan([at(0, 0)], far),
    only = plan([at(0, 0)], [], [], [], null, { ...WIDE, only: far });
  assert.ok(only.frame.k > both.frame.k * 100);
  assert.equal(plan([]), null);
  assert.ok(plan([], [], [], [], null, { ...WIDE, only: far }));
});

test("a zoom keeps the place under the pointer, a drag moves by pixels", () => {
  const points = [point(1, 0, 0), point(2, 100, 50)],
    first = plan(points),
    spot = first.points[1];
  const closer = zoom(first.frame, 3, spot.x, spot.y),
    after = plan(points, [], [], [], closer);
  assert.ok(Math.abs(after.points[1].x - spot.x) < 0.3);
  assert.ok(Math.abs(after.points[1].y - spot.y) < 0.3);
  assert.ok(Math.abs(after.frame.k / first.frame.k - 3) < 1e-9);
  const dragged = plan(points, [], [], [], pan(closer, 40, -25));
  assert.ok(Math.abs(dragged.points[1].x - spot.x - 40) < 0.3);
  assert.ok(Math.abs(dragged.points[1].y - spot.y + 25) < 0.3);
  assert.ok(zoom(first.frame, 1e9).k <= 2000);
});

test("lines go through their points and tell lengths where there is room", () => {
  const own = (id, x, y) => ({ ...point(id, x, y), x_plane: x, y_plane: y });
  const drawing = plan(
    [own(1, 0, 0), own(2, 30, 40), own(3, 30, 0)],
    [],
    [],
    [
      { code: "a", closed: true, ids: [1, 2, 3] },
      { code: "b", closed: false, ids: [1, 3, 99] },
    ],
  );
  assert.deepEqual(
    drawing.lines[0].sides.map((s) => Math.round(s.metres)),
    [50, 40, 30],
  );
  assert.equal(drawing.lines[0].path.split(" ").length, 3);
  assert.equal(drawing.lines[1].path.split(" ").length, 2);
});

test("names do not cover one another", () => {
  const drawing = plan([point(1, 0, 0), point(2, 0.01, 0), point(3, 90, 0)]);
  assert.deepEqual(
    drawing.points.map((p) => p.label),
    [true, false, true],
  );
  const near = plan(
    [point(1, 0, 0), point(2, 0.01, 0)],
    [],
    [],
    [],
    zoom(drawing.frame, 1e9),
  );
  assert.ok(near.points.every((p) => !p.inside || p.y < HEIGHT + 20));
  assert.equal(near.width, WIDTH);
});

test("panels at the sides do not cover the points", () => {
  const { points } = plan(
    [point(1, 0, 0), point(2, 90, 90)],
    [],
    [],
    [],
    null,
    {
      w: 900,
      h: 600,
      pad: [80, 0, 60, 300],
    },
  );
  for (const p of points) {
    assert.ok(p.x > 340 && p.x < 860);
    assert.ok(p.y > 120 && p.y < 500);
  }
});

test("length and area are measured on the plane", () => {
  const corners = [
    [0, 0],
    [0, 4],
    [3, 4],
  ].map(([x, y]) => ({ x: 600000 + x, y: 2300000 + y }));
  assert.deepEqual(measure(corners, false), { length: 7, area: 0 });
  assert.deepEqual(measure(corners, true), { length: 12, area: 6 });
  const angles = measure([at(0, 0), at(30, 40)], false).length;
  assert.ok(Math.abs(angles - 50) < 0.01);
});

test("tiles of a map lie under the place they show", () => {
  const size = { w: 800, h: 600 },
    frame = { lat: 53, lon: 83, k: 6 };
  const list = tiles(frame, size, "https://m/{z}/{x}/{y}.png");
  const middle = list.find(
    (i) =>
      i.left <= 400 &&
      i.left + i.width > 400 &&
      i.top <= 300 &&
      i.top + i.height > 300,
  );
  const n = 2 ** 19,
    y = Math.floor(
      ((1 - Math.asinh(Math.tan((53 * Math.PI) / 180)) / Math.PI) / 2) * n,
    );
  assert.equal(
    middle.src,
    `https://m/19/${Math.floor((263 / 360) * n)}/${y}.png`,
  );
  // They cover the whole view without gaps.
  assert.ok(Math.min(...list.map((i) => i.left)) <= 0);
  assert.ok(Math.max(...list.map((i) => i.left + i.width)) >= 800);
  assert.ok(Math.min(...list.map((i) => i.top)) <= 0);
  assert.ok(Math.max(...list.map((i) => i.top + i.height)) >= 600);
  assert.ok(list.every((i) => Math.abs(i.width - i.height) < 1));
  const [west, south, east, north] = tiles(
    frame,
    size,
    "https://m/?b={bbox}",
  )[0]
    .src.split("=")[1]
    .split(",")
    .map(Number);
  const here = {
    x: (83 / 180) * Math.PI * 6378137,
    y: 6378137 * Math.log(Math.tan((143 / 360) * Math.PI)),
  };
  assert.ok(Math.abs(here.x - west) < 500 && Math.abs(here.y - north) < 500);
  assert.ok(Math.abs(east - west - (north - south)) < 1e-6);
  // The caster takes only such numbers, see api_map_tile.
  for (const k of [0.01, 0.7, 7, 60, 2000])
    for (const i of tiles({ ...frame, k }, size, null, 19, "/t?"))
      assert.match(i.src, /^\/t\?bbox=-?\d+\.\d{3}(,-?\d+\.\d{3}){3}$/);
  // The map stays however close one looks.
  for (const link of ["https://m/{z}/{x}/{y}.png", "https://m/?{bbox}"])
    assert.ok(tiles({ ...frame, k: 2000 }, size, link).length > 0);
  assert.deepEqual(tiles(frame, size, ""), []);
});

test("over a map the scale bar is 100 metres, a large object is seen whole", () => {
  const points = [point(1, 0, 0), point(2, 2, 3)];
  for (const w of [374, 900, 1192, 1440, 2560]) {
    const size = { w, h: 700, bar: 100 };
    assert.equal(plan(points, [], [], [], null, size).scale.metres, 100);
    const wide = plan([...points, point(3, 5000, 0)], [], [], [], null, size);
    assert.ok(wide.points.every((p) => p.y >= 0 && p.y <= 700));
  }
  const { frame } = plan(points, [], [], [], null, {
    w: 900,
    h: 700,
    bar: 100,
  });
  // What a person has chosen stays.
  const own = plan(
    points,
    [],
    [],
    [],
    { ...frame, k: 90 },
    { w: 900, h: 700, bar: 100 },
  );
  assert.equal(own.frame.k, 90);
  assert.ok(plan(points).scale.metres < 5);
});
