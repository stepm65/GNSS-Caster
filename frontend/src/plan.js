// A drawing of points without a map service: nothing leaves the cabinet and it
// works where there is no Internet. Pure functions, sizes in pixels.
//
// A frame is what is seen: the place in the middle and pixels in a metre.
// Without a frame everything is fitted.
export const WIDTH = 900,
  HEIGHT = 520;
/** `pad` is what panels cover: top, right, bottom, left. `bar` is the least
 *  scale bar in metres of a fitted drawing: over a map a house alone says little. */
export const WIDE = { w: WIDTH, h: HEIGHT };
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
  more = [], // places that must be seen as well
  bases = [],
  lines = [],
  seen = null,
  size = WIDE,
) {
  // `only`: what to fit when it is not the points.
  const main = size.only || [...points, ...more],
    [top, right, bottom, left] = size.pad || [0, 0, 0, 0];
  if (!main.length) return null;
  const origin = seen || main[0],
    narrow = shrink(origin.lat);
  const place = (item) => ({
    ...item,
    north: (item.lat - origin.lat) * METRES,
    east: (item.lon - origin.lon) * METRES * narrow,
  });
  const p = points.map(place),
    way = (size.only || more).map(place),
    all = bases.map(place);
  let near = all,
    middle = { n: 0, e: 0 },
    k = seen?.k;
  if (!seen) {
    const wanted = size.only ? way : [...p, ...way],
      work = box(wanted),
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
    const area = box([...wanted, ...near]);
    k = Math.min(
      Math.max(size.w - left - right - 2 * EDGE, 60) /
        Math.max(area.e[1] - area.e[0], 2),
      Math.max(size.h - top - bottom - 2 * EDGE, 60) /
        Math.max(area.n[1] - area.n[0], 2),
    );
    if (size.bar) k = Math.min(k, size.w / 5 / (size.bar * 1.02));
    middle = {
      n: (area.n[0] + area.n[1]) / 2 + (top - bottom) / 2 / k,
      e: (area.e[0] + area.e[1]) / 2 + (right - left) / 2 / k,
    };
  }
  const draw = (i) => ({
    ...i,
    x: Math.round((size.w / 2 + (i.east - middle.e) * k) * 10) / 10,
    y: Math.round((size.h / 2 - (i.north - middle.n) * k) * 10) / 10,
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
    lines: lines.map((line) => {
      const corners = line.ids.map((id) => byId.get(id)).filter(Boolean),
        ring = line.closed ? [...corners, corners[0]] : corners;
      return {
        ...line,
        path: corners.map((c) => `${c.x},${c.y}`).join(" "),
        middle: line.note ? longest(ring) : null,
        sides: ring.slice(1).flatMap((b, i) => side(ring[i], b, size)),
      };
    }),
    scale: { metres, pixels: Math.round(metres * k) },
  };
}

/** Metres along the points and the area inside, on the plane. */
export function measure(points, closed) {
  const flat = points.every((p) => p.x != null),
    k = METRES * shrink(points[0]?.lat || 0),
    at = (p) => (flat ? [p.x, p.y] : [p.lat * METRES, p.lon * k]),
    ring = (closed ? [...points, points[0]] : points).map(at),
    [n0, e0] = ring[0] || [0, 0];
  let length = 0,
    area = 0;
  ring.slice(1).forEach(([n, e], i) => {
    const [n1, e1] = ring[i];
    length += Math.hypot(n - n1, e - e1);
    area += (n1 - n0) * (e - e0) - (n - n0) * (e1 - e0);
  });
  return { length, area: closed ? Math.abs(area) / 2 : 0 };
}

/** Where a place is on the drawing. */
export const onto =
  (frame, size) =>
  ([lat, lon]) => [
    size.w / 2 + (lon - frame.lon) * METRES * shrink(frame.lat) * frame.k,
    size.h / 2 - (lat - frame.lat) * METRES * frame.k,
  ];

const WORLD = 2 * Math.PI * 6378137; // EPSG:3857

/** Pictures of a web map under the frame. A link has {z}{x}{y} or {bbox}. */
export function tiles(
  frame,
  size,
  link,
  deepest = 19,
  proxy = false,
  cell = 256, // the side of a square on the screen, about
) {
  if ((!link && !proxy) || frame.k < 0.00002) return [];
  const boxed = link ? link.includes("{bbox}") : true,
    around = 360 * METRES * shrink(frame.lat) * frame.k, // the equator in pixels
    z = Math.max(
      0,
      // WMS draws any square anew; ready tiles are stretched when seen closely.
      Math.min(boxed ? 26 : deepest, Math.round(Math.log2(around / cell))),
    ),
    n = 2 ** z,
    side = around / n;
  const column = (lon) => ((lon + 180) / 360) * n,
    row = (lat) =>
      ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n,
    lat = (at) =>
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * at) / n))) * 180) / Math.PI;
  const x0 = column(frame.lon),
    y0 = row(frame.lat),
    result = [];
  const down = (at) => size.h / 2 - (lat(at) - frame.lat) * METRES * frame.k;
  for (
    let x = Math.floor(x0 - size.w / 2 / side);
    x <= x0 + size.w / 2 / side;
    x++
  )
    for (
      let y = Math.max(0, Math.floor(y0 - size.h / 2 / side));
      y < Math.min(n, y0 + size.h / 2 / side + 1);
      y++
    ) {
      const top = down(y),
        step = WORLD / n,
        west = x * step - WORLD / 2,
        north = WORLD / 2 - y * step;
      const values = {
        z,
        x: ((x % n) + n) % n,
        y,
        // Millimetres: the same square always has the same address.
        bbox: [west, north - step, west + step, north]
          .map((v) => v.toFixed(3))
          .join(","),
      };
      const src = proxy
        ? proxy +
          (boxed ? `bbox=${values.bbox}` : `z=${z}&x=${values.x}&y=${values.y}`)
        : link.replace(/\{(z|x|y|bbox)\}/g, (_, name) => values[name]);
      result.push({
        key: `${z}/${x}/${y}`,
        src,
        left: size.w / 2 + (x - x0) * side,
        top,
        width: side,
        height: down(y + 1) - top,
      });
    }
  // The middle of the plan is what a person looks at: it comes first.
  const far = (i) =>
    Math.hypot(
      i.left + i.width / 2 - size.w / 2,
      i.top + i.height / 2 - size.h / 2,
    );
  return result.length > 200 ? [] : result.sort((a, b) => far(a) - far(b));
}

// The middle of the longest side and its slope, never upside down.
function longest(ring) {
  let best = null,
    size = 40; // pixels: on a shorter one words only hide the drawing
  ring.slice(1).forEach((b, i) => {
    const a = ring[i],
      long = Math.hypot(b.x - a.x, b.y - a.y);
    if (long <= size) return;
    size = long;
    let turn = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    if (turn > 90 || turn <= -90) turn += turn > 0 ? -180 : 180;
    best = {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      turn: Math.round(turn * 10) / 10,
    };
  });
  return best;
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
