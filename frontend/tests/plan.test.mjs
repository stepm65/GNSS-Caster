import test from "node:test";
import assert from "node:assert/strict";
import { HEIGHT, WIDTH, pan, plan, zoom } from "../src/plan.js";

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

test("the track is broken by a long silence", () => {
  const track = [0, 10, 20, 900, 910].map((ts, i) => at(i, i, { ts }));
  assert.equal(plan([], track).track.length, 2);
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
