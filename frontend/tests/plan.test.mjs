import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "../src/plan.js";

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
