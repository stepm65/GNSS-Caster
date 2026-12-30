import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clean,
  flatten,
  pack,
  readDrawing,
  reasonOf,
  rgb,
  seen,
  unfold,
} from "../src/drawing.js";

const file = (name) =>
    new Uint8Array(readFileSync(new URL(`plans/${name}`, import.meta.url))),
  round = (value) =>
    JSON.parse(
      JSON.stringify(value, (_, v) =>
        typeof v === "number" ? Number(v.toFixed(3)) : v,
      ),
    ),
  X = 2388000,
  Y = 602000;

test("DXF and DWG of every kind give the same plan", () => {
  const plan = flatten(readDrawing(file("plan.dxf")));
  assert.deepEqual(plan.layers, ["Забор", "Сети", "0"]); // the hidden one is left out
  assert.deepEqual([plan.paths.length, plan.texts.length], [15, 2]);
  assert.equal(plan.away, 1); // a line forgotten at zero
  for (const year of ["2000", "2004", "2018"]) {
    const model = readDrawing(file(`${year}.dwg`));
    assert.equal(model.lost, 0);
    assert.deepEqual(round(flatten(model)), round(plan), year);
  }
});

test("curves, blocks and texts are where they were drawn", () => {
  const { paths, texts, layers } = flatten(readDrawing(file("2018.dwg"))),
    [fence, bend] = paths;
  assert.deepEqual(fence, {
    layer: 0,
    colour: 30,
    closed: true,
    points: [X, Y, X + 20, Y, X + 20, Y + 10, X, Y + 10],
  });
  // A half of a circle below its chord, then a straight piece.
  const low = Math.min(...bend.points.filter((_, i) => i % 2));
  assert.ok(Math.abs(low - (Y + 15)) < 0.02);
  assert.deepEqual(bend.points.slice(-4), [X + 10, Y + 20, X + 15, Y + 20]);
  // A tree twice as large, turned, in a block of another block: its base is the corner.
  const trunk = round(paths[11]);
  assert.equal(layers[trunk.layer], "Забор");
  assert.deepEqual(trunk.points, [X + 50, Y, X + 46, Y]);
  const mirrored = round(paths[13].points);
  assert.deepEqual(
    mirrored,
    round([X + 60, Y, X + 60 - Math.SQRT2, Y + Math.SQRT2]),
  );
  assert.deepEqual(
    texts.map((i) => [i.text, i.x - X, i.y - Y, i.across, i.down]),
    [
      ["Склад №2", 5, 5, 1, 2],
      ["Школа\nул. Садовая", 12, 8, 1, 2],
    ],
  );
});

test("marks of the look are taken out of a text", () => {
  assert.deepEqual(clean("{\\C5;d-110}\\PA\\~b \\S1^2; \\\\ \\{x\\}", true), [
    "d-110",
    "A b 1/2 \\ {x}",
  ]);
  assert.deepEqual(clean("%%c57 90%%d \\U+0424"), ["Ø57 90° Ф"]);
});

test("a plan goes to the caster in whole millimetres and comes back to its place", () => {
  const plan = flatten(readDrawing(file("2004.dwg"))),
    { x, y, layers, parts } = pack(plan);
  assert.deepEqual([x, y, layers.length, parts.length], [Y - 1, X, 3, 1]);
  assert.ok(
    parts[0].paths.every((p) =>
      p[3].every((v) => Number.isInteger(v) && v >= 0),
    ),
  );
  // The map here is a plain square: a degree is 100 km.
  const edges = [Y, Y + 40, y, y + 80],
    grid = [0, 20, 40].flatMap((n) =>
      [0, 40, 80].map((e) => [50 + n / 1e5, 80 + e / 1e5]),
    ),
    back = unfold({ id: 1, x, y, layers, edges, grid, parts });
  const fence = [...back.paths[0].at].map(
    (v, i) => Math.round((v - (i % 2 ? 80 : 50)) * 1e5 * 100) / 100,
  );
  assert.deepEqual(fence, [0, 0, 0, 20, 10, 20, 10, 0, 0, 0]);
  assert.deepEqual(back.texts[1].lines, ["Школа", "ул. Садовая"]);
  assert.equal(back.corners.length, 4);
});

test("a long line is divided without a gap", () => {
  const points = Array.from({ length: 200_000 }, (_, i) => i / 10),
    { parts } = pack({
      layers: ["0"],
      paths: [{ layer: 0, colour: 7, closed: true, points }],
      texts: [],
    });
  assert.ok(parts.length > 1);
  const pieces = parts.flatMap((p) => p.paths.map((i) => i[3]));
  pieces
    .slice(1)
    .forEach((p, i) => assert.deepEqual(p.slice(0, 2), pieces[i].slice(-2)));
  assert.deepEqual(pieces.at(-1).slice(-2), pieces[0].slice(0, 2)); // closed
});

test("a damaged file is refused or read in part, but never hangs the page", () => {
  const good = file("2018.dwg");
  assert.equal(readDrawing(new TextEncoder().encode("PK not a plan")), null);
  const old = good.slice();
  old.set(new TextEncoder().encode("AC1021"));
  assert.throws(
    () => readDrawing(old),
    (error) => reasonOf(error) === "version",
  );
  let seed = 7;
  const chance = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (const name of ["2000.dwg", "2004.dwg", "2018.dwg", "plan.dxf"])
    for (let i = 0; i < 60; i++) {
      const bytes = file(name).slice(0, i % 3 ? undefined : 200 + chance(5000));
      for (let j = 0; j < 8; j++)
        bytes[6 + chance(bytes.length - 6)] = chance(256);
      const start = Date.now();
      try {
        const model = readDrawing(bytes);
        if (model) flatten(model);
      } catch (error) {
        assert.ok(reasonOf(error), `${name} ${i}: ${error.stack}`);
      }
      assert.ok(Date.now() - start < 3000, `${name} ${i}`);
    }
});

test("colours of AutoCAD are seen on any ground", () => {
  assert.deepEqual([10, 30, 90, 170, 34].map(rgb), [
    [255, 0, 0],
    [255, 128, 0],
    [0, 255, 0],
    [0, 0, 255],
    [129, 65, 0],
  ]);
  assert.equal(seen(7, true), "#14181d");
  assert.equal(seen("#000000", false), "#eceef1");
  const bright = (text) => {
    const [r, g, b] = text.match(/\d+/g).map(Number);
    return (0.3 * r + 0.59 * g + 0.11 * b) / 255;
  };
  for (let i = 1; i < 256; i++) {
    if (seen(i, true)[0] !== "#") assert.ok(bright(seen(i, true)) < 0.57, i);
    if (seen(i, false)[0] !== "#") assert.ok(bright(seen(i, false)) > 0.42, i);
  }
});
