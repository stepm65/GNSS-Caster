import test from "node:test";
import assert from "node:assert/strict";
import {
  append,
  counts,
  frameName,
  matcher,
  parseFrame,
  parseLine,
  visible,
} from "../src/console.js";

const GGA =
  "$GNGGA,120000.00,5501.68,N,08255.27,E,7,31,0.6,143.2,M,-36.1,M,,*5A";

test("lines are told apart by what they are", () => {
  assert.equal(parseLine(GGA).type, "GGA");
  assert.equal(parseLine(GGA).clean, GGA);
  // Left over from binary corrections in front of the sentence.
  const dirty = parseLine("C\u0001>}q" + GGA);
  assert.deepEqual([dirty.kind, dirty.clean], ["nmea", GGA]);
  assert.equal(parseLine("$command,VERSION,response: OK*04").kind, "replies");
  assert.equal(parseLine("#VERSION,97,GPS,FINE;UM980").kind, "replies");
  assert.equal(parseLine("q\u0002\u0007;").kind, "other");
});

test("each mode shows its own lines and RAW leaves nothing readable out", () => {
  const items = [
    parseLine(GGA),
    parseLine("$GNRMC,1,A*00"),
    parseLine("$command,X,response: OK*04"),
    parseLine("\u0002zz"),
    parseFrame("1077 214"),
    parseFrame("1005 25"),
  ];
  const show = (x) => x.text;
  const count = (mode, types = [], query = "") =>
    visible(items, mode, types, matcher(query).test, show).length;
  assert.deepEqual(
    ["raw", "nmea", "replies", "rtcm"].map((m) => count(m)),
    [4, 2, 1, 2],
  );
  assert.equal(count("nmea", ["RMC"]), 1);
  assert.equal(count("raw", [], "gngga"), 1);
  assert.equal(count("raw", [], "/GGA|RMC/"), 2);
  assert.equal(count("rtcm", ["1077"]), 1);
  assert.deepEqual(counts(items, "nmea"), [
    ["GGA", 1],
    ["RMC", 1],
  ]);
});

test("a broken expression hides nothing, the buffer is bounded", () => {
  assert.equal(matcher("/(/").error, true);
  assert.equal(matcher("/(/").test("x"), true);
  let list = [];
  for (let i = 0; i < 12; i++) list = append(list, i, 10);
  assert.deepEqual([list.length, list[0], list.at(-1)], [10, 2, 11]);
});

test("correction messages have names", () => {
  assert.equal(frameName(1077), "GPS MSM7");
  assert.equal(frameName(1124), "BeiDou MSM4");
  assert.equal(frameName(1005), "Base position");
  assert.equal(frameName(4072), "");
});
