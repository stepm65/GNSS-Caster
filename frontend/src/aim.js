/** Where to go from a rover to a target: metres north and east, the way, up (+) or down. */
export const aim = (target, rover) => {
  const north = target.x - rover.x,
    east = target.y - rover.y;
  return {
    north,
    east,
    way: Math.hypot(north, east),
    turn: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360,
    up:
      target.h == null || rover.h == null
        ? null
        : target.h - (rover.h - (rover.settings?.pole || 0)),
  };
};

export const SIDES = [
  "to the north",
  "to the north-east",
  "to the east",
  "to the south-east",
  "to the south",
  "to the south-west",
  "to the west",
  "to the north-west",
];
export const side = (turn) => SIDES[Math.floor((turn + 22.5) / 45) % 8];

/** The radius of the picture: the smallest usual one that holds the rover. */
export const reach = (way) =>
  [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 50000].find(
    (r) => way <= r,
  ) || way;

/** The same as along() of the caster: a place by a line [[x, y, h]], and the nearest stake. */
export const along = (line, rover, step = 0) => {
  const marks = [0],
    h = rover.h == null ? null : rover.h;
  let best = null;
  line.slice(1).forEach((b, i) => {
    const a = line[i],
      north = b[0] - a[0],
      east = b[1] - a[1],
      size = Math.hypot(north, east);
    marks.push(marks[i] + size);
    if (size < 1e-6) return;
    const part = Math.max(
      0,
      Math.min(
        1,
        ((rover.x - a[0]) * north + (rover.y - a[1]) * east) / size ** 2,
      ),
    );
    const way = Math.hypot(
      a[0] + north * part - rover.x,
      a[1] + east * part - rover.y,
    );
    if (!best || way < best.way - 1e-9)
      best = {
        way,
        i,
        part,
        turn: (rover.y - a[1]) * north - (rover.x - a[0]) * east,
      };
  });
  if (!best) return null;
  const place = (i, part) => {
    const [a, b] = [line[i], line[i + 1]];
    return {
      x: a[0] + (b[0] - a[0]) * part,
      y: a[1] + (b[1] - a[1]) * part,
      h: a[2] == null || b[2] == null ? null : a[2] + (b[2] - a[2]) * part,
    };
  };
  const { way, i, part, turn } = best,
    length = marks.at(-1);
  const result = {
    ...aim(place(i, part), { ...rover, h }),
    station: marks[i] + part * (marks[i + 1] - marks[i]),
    length,
    side: way < 0.005 ? 0 : turn > 0 ? 1 : -1,
    stake: null,
  };
  if (step) {
    const mark = Math.min(
      Math.round(result.station / step) * step,
      Math.floor(length / step) * step,
    );
    const k = marks.findIndex(
      (m, n) =>
        n + 1 < marks.length && marks[n + 1] >= mark - 1e-9 && marks[n + 1] > m,
    );
    result.stake = {
      ...aim(
        place(k, Math.max(0, (mark - marks[k]) / (marks[k + 1] - marks[k]))),
        { ...rover, h },
      ),
      station: mark,
    };
  }
  return result;
};
