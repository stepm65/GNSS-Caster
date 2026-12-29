// A drawing of points without a map service: nothing leaves the cabinet and it
// works where there is no Internet. Pure functions, sizes in pixels.
//
// A frame is what is seen: the place in the middle and pixels in a metre.
// Without a frame everything is fitted.
export const WIDTH = 900,
  HEIGHT = 520;
/** A narrow screen gets a smaller drawing, so that names stay readable. */
export const WIDE = { w: WIDTH, h: HEIGHT },
  NARROW = { w: 400, h: 400 };
const EDGE = 48,
  METRES = 111320,
  CLOSEST = 2000, // pixels in a metre: a millimetre is two pixels
  FARTHEST = 0.001;

function step(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [5, 2, 1].find((n) => n * power <= value) * power;
}
const shrink = (lat) => Math.cos((lat * Math.PI) / 180);

/** The frame after a zoom that keeps the place under (x, y) where it is. */
export function zoom(frame, factor, x, y, size = WIDE) {
  const k = Math.min(CLOSEST, Math.max(FARTHEST, frame.k * factor));
  return pan(
    { ...frame, k },
    ((x ?? size.w / 2) - size.w / 2) * (1 - k / frame.k),
    ((y ?? size.h / 2) - size.h / 2) * (1 - k / frame.k),
  );
}

/** The frame after the drawing was dragged by (dx, dy) pixels. */
export const pan = (frame, dx, dy) => ({
  ...frame,
  lat: frame.lat + dy / frame.k / METRES,
  lon: frame.lon - dx / frame.k / METRES / shrink(frame.lat),
});

function box(list) {
  const n = list.map((i) => i.north),
    e = list.map((i) => i.east);
  return { n: [least(n), most(n)], e: [least(e), most(e)] };
}
const least = (list) => list.reduce((a, b) => Math.min(a, b));
const most = (list) => list.reduce((a, b) => Math.max(a, b));

export function plan(
  points,
  track = [],
  bases = [],
  lines = [],
  seen = null,
  size = WIDE,
) {
  const main = [...points, ...track];
  if (!main.length) return null;
  const origin = seen || main[0],
    narrow = shrink(origin.lat);
  const place = (item) => ({
    ...item,
    north: (item.lat - origin.lat) * METRES,
    east: (item.lon - origin.lon) * METRES * narrow,
  });
  const p = points.map(place),
    way = track.map(place),
    all = bases.map(place);
  let near = all,
    middle = { n: 0, e: 0 },
    k = seen?.k;
  if (!seen) {
    const work = box([...p, ...way]),
      reach = Math.max(work.n[1] - work.n[0], work.e[1] - work.e[0], 5);
    // A base a few kilometres away would squeeze the work into one dot.
    near = all.filter(
      (b) =>
        Math.hypot(
          b.north - (work.n[0] + work.n[1]) / 2,
          b.east - (work.e[0] + work.e[1]) / 2,
        ) <=
        reach * 3,
    );
    const area = box([...p, ...way, ...near]);
    k = Math.min(
      (size.w - 2 * EDGE) / Math.max(area.e[1] - area.e[0], 2),
      (size.h - 2 * EDGE) / Math.max(area.n[1] - area.n[0], 2),
    );
    middle = {
      n: (area.n[0] + area.n[1]) / 2,
      e: (area.e[0] + area.e[1]) / 2,
    };
  }
  const draw = (i) => ({
    ...i,
    x: Math.round((size.w / 2 + (i.east - middle.e) * k) * 10) / 10,
    y: Math.round((size.h / 2 - (i.north - middle.n) * k) * 10) / 10,
  });
  // The track is broken where the rover was silent for more than five minutes.
  const ways = [];
  way.map(draw).forEach((i, at, list) => {
    if (!at || i.ts - list[at - 1].ts > 300) ways.push([]);
    ways.at(-1).push(`${i.x},${i.y}`);
  });
  const metres = step(size.w / 5 / k),
    drawn = p.map(draw),
    byId = new Map(drawn.map((i) => [i.id, i]));
  return {
    width: size.w,
    height: size.h,
    frame: {
      lat: origin.lat + middle.n / METRES,
      lon: origin.lon + middle.e / METRES / narrow,
      k,
    },
    points: named(drawn, size),
    bases: near.map(draw),
    far: all.filter((b) => !near.includes(b)).map((b) => b.name),
    track: ways.map((l) => l.join(" ")),
    lines: lines.map((line) => {
      const corners = line.ids.map((id) => byId.get(id)).filter(Boolean),
        ring = line.closed ? [...corners, corners[0]] : corners;
      return {
        ...line,
        path: corners.map((c) => `${c.x},${c.y}`).join(" "),
        sides: ring.slice(1).flatMap((b, i) => side(ring[i], b, size)),
      };
    }),
    scale: { metres, pixels: Math.round(metres * k) },
  };
}

// The length of a side by plane coordinates, where there is room for it.
function side(a, b, size) {
  if (a.x_plane == null || b.x_plane == null) return [];
  if (Math.hypot(a.x - b.x, a.y - b.y) < 70) return [];
  const x = (a.x + b.x) / 2,
    y = (a.y + b.y) / 2;
  if (x < 0 || y < 0 || x > size.w || y > size.h) return [];
  return [
    { x, y, metres: Math.hypot(a.x_plane - b.x_plane, a.y_plane - b.y_plane) },
  ];
}

// Names that would cover one another are left out until there is room.
function named(points, size) {
  const taken = [];
  return points.map((p) => {
    const inside =
      p.x > -50 && p.y > -20 && p.x < size.w + 50 && p.y < size.h + 20;
    const a = [p.x + 7, p.y - 17, p.x + 9 + String(p.name).length * 7.5, p.y];
    const free =
      inside &&
      taken.length < 300 &&
      taken.every(
        (b) => a[0] > b[2] || a[2] < b[0] || a[1] > b[3] || a[3] < b[1],
      );
    if (free) taken.push(a);
    return { ...p, inside, label: free };
  });
}
