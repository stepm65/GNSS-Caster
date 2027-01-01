import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { along } from "../src/aim.js";

test("a place by a line: the page counts as the bot does", () => {
  const cases = JSON.parse(
    readFileSync(new URL("../../tests/lines.json", import.meta.url)),
  );
  for (const item of cases) {
    const [x, y, h] = item.place,
      go = along(item.line, { x, y, h }, item.step);
    for (const key of ["way", "station", "length"])
      assert.ok(Math.abs(go[key] - item[key]) < 1e-4, `${key} ${go[key]}`);
    assert.equal(go.side, item.side);
    if (item.up == null) assert.equal(go.up, null);
    else assert.ok(Math.abs(go.up - item.up) < 1e-6);
    if (item.stake == null) assert.equal(go.stake, null);
    else {
      assert.equal(go.stake.station, item.stake);
      assert.ok(Math.abs(go.stake.way - item.stakeWay) < 1e-3);
    }
  }
  assert.equal(
    along(
      [
        [1, 1, 1],
        [1, 1, 1],
      ],
      { x: 0, y: 0, h: 0 },
    ),
    null,
  );
});
