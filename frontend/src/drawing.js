// A plan of AutoCAD as an underlay: every thing of the drawing becomes a line or
// a text on the plane, blocks are opened. X here is the north, as on the plan.
import { DwgError, isDwg, readDwg } from "./dwg.js";
import { DxfError, isDxf, readDxf } from "./dxf.js";

const MOST_POINTS = 1_500_000,
  FAR = 50_000; // metres from the middle: a forgotten thing, not a plan

export const readDrawing = (bytes) =>
  isDwg(bytes) ? readDwg(bytes) : isDxf(bytes) ? readDxf(bytes) : null;
export const reasonOf = (error) =>
  error instanceof DwgError || error instanceof DxfError ? error.message : "";

const SPECIAL = { c: "Ø", d: "°", p: "±", "%": "%" };
/** Lines of a text without the marks of its look. */
export function clean(text, many) {
  let result = String(text).replace(/\\U\+([0-9a-f]{4})/gi, (_, code) =>
    String.fromCharCode(Number.parseInt(code, 16)),
  );
  if (many)
    result = result
      .replace(/\\\\/g, "\u0001")
      .replace(/\\([{}])/g, (_, c) => (c === "{" ? "\u0002" : "\u0003"))
      .replace(/\\S([^;]*);/g, (_, part) => part.replace(/[\^#]/, "/"))
      .replace(/\\[ACcFfHhQTWp][^;\\{}]*;/g, "")
      .replace(/\\~/g, " ")
      .replace(/\\[PNX]/g, "\n")
      .replace(/\\[LlOoKk]/g, "")
      .replace(/[{}]/g, "")
      .replaceAll("\u0001", "\\")
      .replaceAll("\u0002", "{")
      .replaceAll("\u0003", "}");
  return result
    .replace(/%%([cdp%])/gi, (_, c) => SPECIAL[c.toLowerCase()])
    .replace(/%%[uo]/gi, "")
    .replace(/[^\S\n]+/g, " ")
    .split("\n")
    .map((line) => line.trim());
}

/** Points along an arc of a circle, a turn or less, without the first one. */
function bend(x, y, radius, from, sweep) {
  // A chord leaves the arc by no more than 1 cm, or by 1/30 of a small radius.
  const off = Math.min(0.01, radius / 30) / radius,
    count = Math.min(
      180,
      Math.max(1, Math.ceil(Math.abs(sweep) / (2 * Math.acos(1 - off)))),
    ),
    points = [];
  for (let i = 1; i <= count; i++) {
    const at = from + (sweep * i) / count;
    points.push(x + radius * Math.cos(at), y + radius * Math.sin(at));
  }
  return points;
}

function bulged(points, bulges = [], closed) {
  if (!bulges.some((b) => Math.abs(b) > 1e-6)) return points;
  const result = points.slice(0, 2),
    count = points.length / 2;
  for (let i = 0; i < count - (closed ? 0 : 1); i++) {
    const [x, y] = [points[2 * i], points[2 * i + 1]],
      next = (i + 1) % count,
      [x2, y2] = [points[2 * next], points[2 * next + 1]],
      b = bulges[i] || 0,
      chord = Math.hypot(x2 - x, y2 - y);
    if (Math.abs(b) > 1e-6 && chord > 0) {
      const away = (1 - b * b) / (4 * b),
        mx = (x + x2) / 2 - (y2 - y) * away,
        my = (y + y2) / 2 + (x2 - x) * away,
        radius = (chord * (1 + b * b)) / (4 * Math.abs(b));
      const way = bend(
        mx,
        my,
        radius,
        Math.atan2(y - my, x - mx),
        4 * Math.atan(b),
      );
      result.push(...way.slice(0, -2));
    }
    if (next) result.push(x2, y2);
  }
  return result;
}

/** A smooth way through the points a person has put (Catmull-Rom). */
function smooth(points) {
  const count = points.length / 2;
  if (count < 3) return points;
  const at = (i) => {
      const n = Math.min(count - 1, Math.max(0, i));
      return [points[2 * n], points[2 * n + 1]];
    },
    result = points.slice(0, 2);
  for (let i = 0; i + 1 < count; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let n = 1; n <= 6; n++) {
      const u = n / 6;
      for (const k of [0, 1])
        result.push(
          b[k] +
            0.5 *
              u *
              (c[k] -
                a[k] +
                u *
                  (2 * a[k] -
                    5 * b[k] +
                    4 * c[k] -
                    d[k] +
                    u * (3 * (b[k] - c[k]) + d[k] - a[k]))),
        );
    }
  }
  return result;
}

/** Points of a NURBS curve by the way of de Boor. */
function curve({ points, knots, weights, degree, fit }) {
  const count = points.length / 2;
  if (fit) return smooth(points);
  if (count <= degree || knots.length < count + degree + 1) return points;
  const result = [],
    pieces = Math.min(count - degree, 4000) > 500 ? 4 : 8;
  for (let k = degree; k < count; k++) {
    const [from, to] = [knots[k], knots[k + 1]];
    if (!(to > from)) continue;
    for (let i = result.length ? 1 : 0; i <= pieces; i++) {
      const u = from + ((to - from) * i) / pieces,
        d = [];
      for (let j = 0; j <= degree; j++) {
        const at = j + k - degree,
          w = weights?.[at] ?? 1;
        d.push([points[2 * at] * w, points[2 * at + 1] * w, w]);
      }
      for (let r = 1; r <= degree; r++)
        for (let j = degree; j >= r; j--) {
          const low = knots[j + k - degree],
            part = (u - low) / (knots[j + 1 + k - r] - low || 1);
          d[j] = d[j].map((v, n) => d[j - 1][n] * (1 - part) + v * part);
        }
      result.push(d[degree][0] / d[degree][2], d[degree][1] / d[degree][2]);
    }
  }
  return result;
}

function shape(i) {
  const full = 2 * Math.PI;
  if (i.kind === "CIRCLE" || i.kind === "ARC") {
    const [x, y] = i.middle,
      whole = i.kind === "CIRCLE",
      from = whole ? 0 : i.from;
    if (!(i.radius > 0)) return null;
    let sweep = whole ? full : (i.to - i.from) % full;
    if (sweep <= 0) sweep += full;
    const way = bend(x, y, i.radius, from, sweep);
    return whole
      ? { points: way, closed: true }
      : {
          points: [
            x + i.radius * Math.cos(from),
            y + i.radius * Math.sin(from),
            ...way,
          ],
        };
  }
  if (i.kind === "ELLIPSE") {
    const [ax, ay] = i.axis;
    let sweep = i.to - i.from;
    if (sweep <= 0) sweep += full;
    const count = Math.max(4, Math.ceil((sweep / full) * 48)),
      points = [];
    for (let n = 0; n <= count; n++) {
      const at = i.from + (sweep * n) / count,
        [c, s] = [Math.cos(at), Math.sin(at) * i.ratio * i.up];
      points.push(i.middle[0] + ax * c - ay * s, i.middle[1] + ay * c + ax * s);
    }
    // The centre of an ellipse is told in the world, not from below.
    return { points, world: true };
  }
  if (i.kind === "SPLINE") return { points: curve(i), closed: i.closed };
  return {
    points: bulged(i.points, i.bulges, i.closed),
    closed: i.closed,
  };
}

/** {layers, paths: [{layer, colour, closed, points}], texts, away} */
export function flatten({ layers, blocks, entities }) {
  const paths = [],
    texts = [],
    names = [],
    numbers = new Map();
  let total = 0;
  const layerOf = (key) => {
    if (!numbers.has(key)) {
      numbers.set(key, names.length);
      names.push(layers.get(key)?.name || String(key || "0"));
    }
    return numbers.get(key);
  };
  const walk = (list, m, holder, deep) => {
    for (const i of list) {
      const own = layers.get(i.layer),
        // What a block holds in the layer 0 goes to the layer of the block.
        layer = holder && (!own || own.name === "0") ? holder.layer : i.layer,
        known = layers.get(layer);
      if (known?.off || own?.off) continue;
      const colour =
        i.colour === 256
          ? (known?.colour ?? 7)
          : i.colour === 0
            ? (holder?.colour ?? 7)
            : i.colour;
      // A thing seen from below is written mirrored.
      const mirror = i.up === -1 ? -1 : 1,
        put = (x, y, side = mirror) => [
          m[0] * x * side + m[2] * y + m[4],
          m[1] * x * side + m[3] * y + m[5],
        ];
      if (i.kind === "INSERT") {
        const block = blocks.get(i.block);
        if (!block || deep > 8) continue;
        const [c, s] = [Math.cos(i.angle), Math.sin(i.angle)],
          [columns, rows, dx, dy] = i.grid;
        for (let a = 0; a < Math.min(columns || 1, 500); a++)
          for (let b = 0; b < Math.min(rows || 1, 500); b++) {
            const [ox, oy] = [
              i.at[0] + a * dx * c - b * dy * s,
              i.at[1] + a * dx * s + b * dy * c,
            ];
            const [px, py] = [c * i.sx * mirror, s * i.sx];
            const inner = [px, py, -s * i.sy * mirror, c * i.sy];
            const at = [
              ox * mirror - inner[0] * block.base[0] - inner[2] * block.base[1],
              oy - inner[1] * block.base[0] - inner[3] * block.base[1],
            ];
            walk(
              block.entities,
              [
                m[0] * inner[0] + m[2] * inner[1],
                m[1] * inner[0] + m[3] * inner[1],
                m[0] * inner[2] + m[2] * inner[3],
                m[1] * inner[2] + m[3] * inner[3],
                ...[
                  m[0] * at[0] + m[2] * at[1] + m[4],
                  m[1] * at[0] + m[3] * at[1] + m[5],
                ],
              ],
              { layer, colour },
              deep + 1,
            );
          }
        continue;
      }
      if (i.text !== undefined) {
        const lines = clean(i.text, i.many);
        if (!lines.some(Boolean)) continue;
        const [x, y] = put(i.at[0], i.at[1], i.many ? 1 : mirror),
          [c, s] = [
            Math.cos(i.angle) * (i.many ? 1 : mirror),
            Math.sin(i.angle),
          ],
          along = [m[0] * c + m[2] * s, m[1] * c + m[3] * s],
          height =
            i.height * Math.hypot(-m[0] * s + m[2] * c, -m[1] * s + m[3] * c);
        const place = i.many ? (i.place || 1) - 1 : null;
        if (!(height > 0)) continue;
        texts.push({
          layer: layerOf(layer),
          colour,
          text: lines.join("\n").trim(),
          x,
          y,
          height,
          angle: Math.atan2(along[1], along[0]),
          // 0, 1, 2: from the left, the middle, the right; from the line, the bottom, the middle, the top.
          across: i.many ? place % 3 : [0, 1, 2, 0, 1, 0][i.across] || 0,
          down: i.many
            ? [3, 2, 1][Math.floor(place / 3)] || 0
            : i.across === 4
              ? 2
              : i.down || 0,
        });
        total += 4;
      } else {
        const found = shape(i);
        if (!found || found.points.length < 2) continue;
        const points = [];
        for (let n = 0; n < found.points.length; n += 2)
          points.push(
            ...put(
              found.points[n],
              found.points[n + 1],
              found.world ? 1 : mirror,
            ),
          );
        total += points.length / 2;
        paths.push({
          layer: layerOf(layer),
          colour,
          closed: Boolean(found.closed) && points.length > 4,
          points,
        });
      }
      if (total > MOST_POINTS) throw new DwgError("large");
    }
  };
  walk(entities, [1, 0, 0, 1, 0, 0], null, 0);

  // A thing forgotten at zero would make the plan a dot in an empty field.
  const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  const starts = [
      ...paths.map((p) => [p.points[0], p.points[1]]),
      ...texts.map((i) => [i.x, i.y]),
    ].filter((p) => Number.isFinite(p[0] + p[1])),
    [cx, cy] = [
      middle(starts.map((p) => p[0])),
      middle(starts.map((p) => p[1])),
    ],
    close = (x, y) => Math.abs(x - cx) < FAR && Math.abs(y - cy) < FAR;
  const near = {
    paths: paths.filter((p) => {
      for (let n = 0; n < p.points.length; n += 2)
        if (!close(p.points[n], p.points[n + 1])) return false;
      return true;
    }),
    texts: texts.filter((i) => close(i.x, i.y)),
  };
  return {
    layers: names,
    ...near,
    away: paths.length + texts.length - near.paths.length - near.texts.length,
  };
}

const MOST_NUMBERS = 90_000; // in one request to the caster

/** The plan as the caster takes it: whole millimetres from an origin, in parts. */
export function pack({ layers, paths, texts }) {
  let x = Infinity,
    y = Infinity;
  for (const p of paths)
    for (let i = 0; i < p.points.length; i += 2) {
      y = Math.min(y, p.points[i]);
      x = Math.min(x, p.points[i + 1]);
    }
  for (const i of texts) {
    y = Math.min(y, i.x);
    x = Math.min(x, i.y);
  }
  x = Math.floor(x + 0.001);
  y = Math.floor(y + 0.001);
  const mm = (value) => Math.round(value * 1000),
    parts = [];
  let part,
    left = 0;
  const room = (count) => {
    if (part && count <= left) left -= count;
    else {
      parts.push((part = { paths: [], texts: [] }));
      left = MOST_NUMBERS - count;
    }
    return part;
  };
  for (const p of paths) {
    const places = [];
    for (let i = 0; i < p.points.length; i += 2) {
      const n = mm(p.points[i + 1] - x),
        e = mm(p.points[i] - y);
      const last = places.length;
      if (last && places[last - 2] === n && places[last - 1] === e) continue;
      places.push(n, e);
    }
    const whole = places.length <= MOST_NUMBERS / 2;
    if (p.closed && !whole) places.push(places[0], places[1]);
    // A part begins where the former one ended.
    for (let i = 0; i === 0 || i + 2 < places.length; i += MOST_NUMBERS / 2) {
      const piece = places.slice(i, i + MOST_NUMBERS / 2 + 2);
      room(piece.length + 4).paths.push([
        p.layer,
        p.colour,
        p.closed && whole ? 1 : 0,
        piece,
      ]);
    }
  }
  for (const i of texts)
    room(12 + i.text.length / 4).texts.push([
      i.layer,
      i.colour,
      i.text,
      mm(i.y - x),
      mm(i.x - y),
      Math.min(1_000_000, Math.max(1, mm(i.height))),
      Math.round(Math.atan2(Math.sin(i.angle), Math.cos(i.angle)) * 10000),
      i.across,
      i.down,
    ]);
  return { x, y, layers, parts };
}

/** What came from the caster, with latitudes and longitudes. Nine places of the
 *  plan are known exactly, the others lie on the surface of the second degree
 *  through them: over six kilometres it is a few millimetres away. */
export function unfold(body) {
  const [south, north, west, east] = body.edges,
    wide = Math.max(north - south, 0.001),
    long = Math.max(east - west, 0.001),
    three = (t) => [(1 - t) * (1 - 2 * t), 4 * t * (1 - t), t * (2 * t - 1)];
  const put = (n, e, out, at) => {
    const a = three((body.x + n / 1000 - south) / wide),
      b = three((body.y + e / 1000 - west) / long);
    let lat = 0,
      lon = 0;
    for (let i = 0; i < 9; i++) {
      const w = a[Math.floor(i / 3)] * b[i % 3];
      lat += w * body.grid[i][0];
      lon += w * body.grid[i][1];
    }
    out[at] = lat;
    out[at + 1] = lon;
  };
  const paths = [],
    texts = [];
  for (const part of body.parts) {
    for (const [layer, colour, closed, places] of part.paths) {
      const at = new Float64Array(places.length + (closed ? 2 : 0));
      for (let i = 0; i < places.length; i += 2)
        put(places[i], places[i + 1], at, i);
      if (closed) at.set(at.subarray(0, 2), places.length);
      paths.push({ layer, colour, at });
    }
    for (const [
      layer,
      colour,
      text,
      n,
      e,
      h,
      angle,
      across,
      down,
    ] of part.texts) {
      const at = new Float64Array(2);
      put(n, e, at, 0);
      texts.push({
        layer,
        colour,
        lines: text.split("\n"),
        at,
        height: h / 1000,
        angle: angle / 10000,
        across,
        down,
      });
    }
  }
  const corner = (i) => ({ lat: body.grid[i][0], lon: body.grid[i][1] });
  return {
    id: body.id,
    paths,
    texts,
    corners: [0, 2, 6, 8].map(corner),
  };
}

const LEVELS = [255, 189, 129, 104, 79],
  GREYS = [51, 80, 105, 130, 190, 255];
/** [red, green, blue] of a colour of AutoCAD, null - that of the paper's ink. */
export function rgb(colour) {
  if (typeof colour === "string")
    return [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));
  const plain = {
    1: [255, 0, 0],
    2: [255, 255, 0],
    3: [0, 255, 0],
    4: [0, 255, 255],
    5: [0, 0, 255],
    6: [255, 0, 255],
    8: [128, 128, 128],
    9: [192, 192, 192],
  };
  if (plain[colour]) return plain[colour];
  if (colour >= 250 && colour < 256) return Array(3).fill(GREYS[colour - 250]);
  if (!(colour >= 10 && colour < 250)) return null;
  const hue = (Math.floor(colour / 10) - 1) / 4, // of six sixths of the circle
    level = LEVELS[Math.floor((colour % 10) / 2)],
    pale = colour % 2 ? 1 / 3 : 1;
  const part = (shift) => {
    const h = (hue + shift) % 6,
      full = Math.min(1, Math.max(0, Math.abs(h - 3) - 1));
    return Math.round(level * (1 - pale * (1 - full)));
  };
  return [part(0), part(4), part(2)];
}

/** The colour that is seen on a light or a dark ground. */
export function seen(colour, light) {
  const ink = light ? "#14181d" : "#eceef1",
    c = rgb(colour);
  if (!c || (Math.max(...c) - Math.min(...c) < 12 && (c[0] < 60 || c[0] > 200)))
    return ink;
  const bright = (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) / 255;
  if (light && bright > 0.55)
    return `rgb(${c.map((v) => Math.round((v * 0.55) / bright)).join()})`;
  if (!light && bright < 0.45) {
    const mix = (0.45 - bright) / (1 - bright);
    return `rgb(${c.map((v) => Math.round(v + (255 - v) * mix)).join()})`;
  }
  return `rgb(${c.join()})`;
}
