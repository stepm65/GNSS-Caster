// What the receiver console shows. Pure functions: no React, easy to test.
export const MODES = ["raw", "nmea", "replies", "rtcm"];
export const LIMIT = 2000;

// Talker (two letters) and sentence (three), wherever it starts: binary
// corrections between the sentences leave stray characters in front of it.
const NMEA =
  /\$(?:G[ABEILNPQ]|BD|QZ|HE)([A-Z]{3}),[\x20-\x7e]*?(?:\*[0-9A-Fa-f]{2}|$)/;
const REPLY = /^(?:#|\$(?!(?:G[ABEILNPQ]|BD|QZ|HE)[A-Z]{3},)[A-Za-z]|<|\[)/;
const READABLE = /^[\x20-\x7e]{3,}$/;

export function parseLine(text, at) {
  const nmea = text.match(NMEA);
  if (nmea)
    return { at, text, kind: "nmea", type: nmea[1], clean: nmea[0].trim() };
  if (READABLE.test(text) && REPLY.test(text))
    return { at, text, kind: "replies", type: "", clean: text };
  return { at, text, kind: "other", type: "", clean: text };
}

const MSM = {
  107: "GPS",
  108: "GLONASS",
  109: "Galileo",
  110: "SBAS",
  111: "QZSS",
  112: "BeiDou",
  113: "NavIC",
};
const OTHER = {
  1004: "GPS L1/L2",
  1005: "Base position",
  1006: "Base position and antenna height",
  1007: "Antenna description",
  1008: "Antenna description",
  1012: "GLONASS L1/L2",
  1013: "System parameters",
  1019: "GPS ephemeris",
  1020: "GLONASS ephemeris",
  1033: "Receiver and antenna description",
  1042: "BeiDou ephemeris",
  1044: "QZSS ephemeris",
  1045: "Galileo ephemeris",
  1046: "Galileo ephemeris",
  1230: "GLONASS code-phase biases",
};
export function frameName(type) {
  const system = MSM[Math.floor(type / 10)],
    level = type % 10;
  return system && level >= 1 && level <= 7
    ? `${system} MSM${level}`
    : OTHER[type] || "";
}
export function parseFrame(data, at) {
  const [type, size] = data.split(" ");
  return { at, kind: "rtcm", type, size: Number(size), text: data };
}

export function append(old, item, limit = LIMIT) {
  return old.length >= limit
    ? [...old.slice(old.length - limit + 1), item]
    : [...old, item];
}

// Plain text is looked for as it is; /text/ is a regular expression.
export function matcher(query) {
  const value = query.trim();
  if (!value) return { test: () => true, error: false };
  const pattern = value.match(/^\/(.+)\/$/);
  if (pattern)
    try {
      const expression = new RegExp(pattern[1], "i");
      return { test: (text) => expression.test(text), error: false };
    } catch {
      return { test: () => true, error: true };
    }
  const lower = value.toLowerCase();
  return { test: (text) => text.toLowerCase().includes(lower), error: false };
}

export function counts(items, mode) {
  const found = new Map();
  for (const item of items)
    if (item.kind === mode && item.type)
      found.set(item.type, (found.get(item.type) || 0) + 1);
  return [...found].sort(([a], [b]) => a.localeCompare(b));
}

export function visible(items, mode, types, test, show) {
  return items.filter(
    (item) =>
      (mode === "raw" ? item.kind !== "rtcm" : item.kind === mode) &&
      (mode === "raw" || !types.length || types.includes(item.type)) &&
      test(show(item)),
  );
}
