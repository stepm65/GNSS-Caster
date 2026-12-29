import test from "node:test";
import assert from "node:assert/strict";
import { contains, decode, nearest, portions } from "../src/cadastre.js";

const square = (x, y, size) => [
  [x, y],
  [x, y + size],
  [x + size, y + size],
  [x + size, y],
  [x, y],
];
const parcel = { kind: "land", rings: [square(0, 0, 10), square(4, 4, 2)] };

test("a point is inside, outside or in a hole", () => {
  assert.equal(contains(parcel, { x: 1, y: 1 }), true);
  assert.equal(contains(parcel, { x: 5, y: 5 }), false);
  assert.equal(contains(parcel, { x: 11, y: 5 }), false);
});

test("the nearest boundary and the difference from its corner", () => {
  const found = nearest({ x: 10.03, y: -0.04 }, [
    { kind: "zone", rings: [square(10, 0, 1)] },
    parcel,
  ]);
  assert.equal(found.item, parcel);
  assert.equal(found.inside, false);
  assert.ok(Math.abs(found.distance - 0.05) < 1e-9);
  assert.ok(Math.abs(found.corner.dx - 0.03) < 1e-9);
  assert.ok(Math.abs(found.corner.dy + 0.04) < 1e-9);
  assert.equal(nearest({ x: 5, y: 0.5 }, [parcel]).distance, 0.5);
  assert.equal(nearest({ x: 500, y: 0 }, [parcel]), null);
  assert.equal(nearest({ x: null }, [parcel]), null);
});

test("a large file goes in portions, an old encoding is read", () => {
  const items = Array.from({ length: 50 }, (_, i) => ({
    i,
    text: "x".repeat(90),
  }));
  const parts = portions(items, 1000);
  assert.ok(parts.length > 4 && parts.every((p) => p.length));
  assert.deepEqual(parts.flat(), items);
  const old = Buffer.concat([
    Buffer.from('<?xml version="1.0" encoding="windows-1251"?>'),
    Buffer.from([0xc4, 0xee, 0xec]),
  ]);
  assert.ok(decode(old).endsWith("Дом"));
});
