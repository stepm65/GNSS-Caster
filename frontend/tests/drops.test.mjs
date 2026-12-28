import test from "node:test";
import assert from "node:assert/strict";
import { axisTop, dropBars } from "../src/pages/drops.js";

const hour = (ts, drops, seen = 3600) => ({
  ts,
  drops,
  seen,
  low: drops * 2,
  last: drops ? ts + 60 : 0,
});

test("a day is 24 hours up to the current one", () => {
  const now = 1_800_001_234,
    current = Math.floor(now / 3600) * 3600;
  const bars = dropBars(
    [
      hour(current, 1),
      hour(current - 23 * 3600, 2),
      hour(current - 24 * 3600, 9),
    ],
    1,
    now,
  );
  assert.equal(bars.length, 24);
  assert.deepEqual(
    [bars[0].drops, bars[1].seen, bars.at(-1).drops, bars.at(-1).last],
    [2, 0, 1, current + 60],
  );
});

test("longer periods are whole days of the viewer", () => {
  const noon = new Date(2027, 2, 10, 12) / 1000,
    midnight = new Date(2027, 2, 10) / 1000;
  const bars = dropBars(
    [hour(midnight, 3), hour(midnight - 3600, 4), hour(noon, 1)],
    7,
    noon,
  );
  assert.equal(bars.length, 7);
  assert.deepEqual([bars[5].drops, bars[6].drops, bars[6].low], [4, 4, 8]);
  assert.equal(dropBars([], 30, noon).length, 30);
});

test("the axis has whole numbers in the middle", () => {
  for (const [drops, top] of [
    [0, 4],
    [5, 6],
    [11, 12],
  ])
    assert.equal(axisTop([{ drops }]), top);
});
