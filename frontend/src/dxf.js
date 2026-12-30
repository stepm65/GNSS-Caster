// Reads what is drawn in a DXF: model space, blocks and layers. The result has
// the same shape as that of dwg.js.

export class DxfError extends Error {}

export const isDxf = (bytes) => {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  return /^(\uFEFF|\u00ef\u00bb\u00bf)?(\s*999\r?\n[^\n]*\n)*\s*0\s*\r?\n\s*SECTION\s*\r?\n/.test(
    start,
  );
};

const turn = Math.PI / 180,
  number = (value) => {
    const n = Number.parseFloat(value);
    if (!Number.isFinite(n)) throw new DxfError("broken");
    return n;
  };

/** Groups of one thing: the first value of a code, all of them, and in order. */
class Thing {
  constructor(kind) {
    this.kind = kind;
    this.pairs = [];
  }
  get(code, usual = 0) {
    const found = this.pairs.find((p) => p[0] === code);
    return found ? number(found[1]) : usual;
  }
  words(code) {
    return this.pairs.find((p) => p[0] === code)?.[1] ?? "";
  }
  all(code) {
    return this.pairs.filter((p) => p[0] === code).map((p) => number(p[1]));
  }
  /** Points of the codes 10 and 20. */
  points(code = 10) {
    const x = this.all(code),
      y = this.all(code + 10);
    return x.flatMap((v, i) => [v, y[i] ?? 0]);
  }
  get up() {
    return this.get(230, 1) < 0 ? -1 : 1;
  }
}

const colour = (thing) => {
  const exact = thing.get(420, -1);
  return exact >= 0
    ? `#${exact.toString(16).padStart(6, "0")}`
    : thing.get(62, 256);
};

const READ = {
  LINE: (i) => ({
    points: [i.get(10), i.get(20), i.get(11), i.get(21)],
  }),
  POINT: (i) => ({ points: [i.get(10), i.get(20)] }),
  CIRCLE: (i) => ({
    middle: [i.get(10), i.get(20)],
    radius: i.get(40),
    up: i.up,
  }),
  ARC: (i) => ({
    ...READ.CIRCLE(i),
    from: i.get(50) * turn,
    to: i.get(51) * turn,
  }),
  ELLIPSE: (i) => ({
    middle: [i.get(10), i.get(20)],
    axis: [i.get(11), i.get(21)],
    up: i.up,
    ratio: i.get(40, 1),
    from: i.get(41),
    to: i.get(42, 2 * Math.PI),
  }),
  SOLID(i) {
    const at = (n) => [i.get(10 + n), i.get(20 + n)];
    const last = i.words(13) === "" ? at(2) : at(3);
    return {
      points: [...at(0), ...at(1), ...last, ...at(2)],
      closed: true,
      up: i.up,
    };
  },
  LWPOLYLINE(i) {
    const points = [],
      bulges = [];
    for (const [code, value] of i.pairs)
      if (code === 10) {
        points.push(number(value), 0);
        bulges.push(0);
      } else if (code === 20 && points.length)
        points[points.length - 1] = number(value);
      else if (code === 42 && bulges.length)
        bulges[bulges.length - 1] = number(value);
    return { points, bulges, up: i.up, closed: Boolean(i.get(70) & 1) };
  },
  SPLINE(i) {
    const corners = i.points();
    return corners.length
      ? {
          points: corners,
          knots: i.all(40),
          weights: i.all(41),
          degree: i.get(71, 3),
          closed: Boolean(i.get(70) & 1),
        }
      : { points: i.points(11), fit: true };
  },
  TEXT(i) {
    const across = i.get(72),
      down = i.get(73),
      second = (across || down) && across !== 3 && across !== 5;
    return {
      text: i.words(1),
      at: second ? [i.get(11), i.get(21)] : [i.get(10), i.get(20)],
      angle: i.get(50) * turn,
      height: i.get(40, 1),
      up: i.up,
      across,
      down,
    };
  },
  MTEXT: (i) => ({
    text:
      i.pairs
        .filter((p) => p[0] === 3)
        .map((p) => p[1])
        .join("") + i.words(1),
    many: true,
    at: [i.get(10), i.get(20)],
    angle: i.words(11) ? Math.atan2(i.get(21), i.get(11)) : i.get(50) * turn,
    height: i.get(40, 1),
    up: i.up,
    place: i.get(71, 1),
  }),
  INSERT: (i) => ({
    block: i.words(2).toUpperCase(),
    at: [i.get(10), i.get(20)],
    sx: i.get(41, 1),
    sy: i.get(42, 1),
    angle: i.get(50) * turn,
    up: i.up,
    grid: [i.get(70, 1), i.get(71, 1), i.get(44), i.get(45)],
  }),
};

function entities(things) {
  const result = [];
  let line = null;
  for (const i of things) {
    if (line && i.kind === "VERTEX") {
      const flags = i.get(70);
      // Handles of a curve and faces of a net are not points of a line.
      if (!(flags & 16) && !(flags & 128 && !(flags & 64))) {
        line.points.push(i.get(10), i.get(20));
        line.bulges.push(i.get(42));
      }
      continue;
    }
    if (i.kind === "SEQEND") line = null;
    if (i.get(67) || i.get(60)) continue;
    const common = { layer: i.words(8).toUpperCase(), colour: colour(i) };
    if (i.kind === "POLYLINE") {
      line = {
        kind: "LWPOLYLINE",
        ...common,
        points: [],
        bulges: [],
        up: i.up,
        closed: Boolean(i.get(70) & 1),
      };
      if (!(i.get(70) & 80)) result.push(line);
    } else if (READ[i.kind])
      result.push({ kind: i.kind, ...common, ...READ[i.kind](i) });
  }
  return result;
}

export function readDxf(bytes) {
  const plain = new TextDecoder("latin1").decode(bytes.subarray(0, 65536)),
    header = (name) =>
      plain
        .match(
          new RegExp(`\\$${name}\\s*\\r?\\n\\s*\\d+\\s*\\r?\\n([^\\r\\n]*)`),
        )?.[1]
        .trim() || "",
    page = header("DWGCODEPAGE").match(/(\d{3,4})$/)?.[1];
  let text;
  if (header("ACADVER") >= "AC1021" || !page)
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {}
  if (text === undefined) {
    let decoder;
    try {
      decoder = new TextDecoder(
        page === "866" ? "ibm866" : `windows-${page || 1251}`,
      );
    } catch {
      decoder = new TextDecoder("windows-1251");
    }
    text = decoder.decode(bytes);
  }
  const rows = text.split(/\r\n|\n|\r/),
    layers = new Map(),
    blocks = new Map(),
    model = [];
  let section = "",
    table = "",
    thing = null,
    block = null;
  const done = () => {
    if (!thing) return;
    if (section === "TABLES" && thing.kind === "LAYER" && table === "LAYER") {
      const own = thing.get(62, 7);
      layers.set(thing.words(2).toUpperCase(), {
        name: thing.words(2),
        colour: thing.get(420, -1) >= 0 ? colour(thing) : Math.abs(own),
        off: own < 0 || Boolean(thing.get(70) & 1),
      });
    } else if (section === "BLOCKS") {
      if (thing.kind === "BLOCK") {
        block = {
          name: thing.words(2),
          base: [thing.get(10), thing.get(20)],
          things: [],
        };
        blocks.set(block.name.toUpperCase(), block);
      } else if (thing.kind === "ENDBLK") block = null;
      else block?.things.push(thing);
    } else if (section === "ENTITIES") model.push(thing);
    thing = null;
  };
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const code = Number.parseInt(rows[i], 10),
      value = rows[i + 1];
    if (Number.isNaN(code)) {
      if (rows[i].trim() === "") break;
      throw new DxfError("broken");
    }
    if (code === 0) {
      done();
      const kind = value.trim();
      if (kind === "ENDSEC") section = "";
      else if (kind === "EOF") break;
      else thing = new Thing(kind);
    } else if (thing) {
      if (code === 2 && thing.kind === "SECTION") section = value.trim();
      else if (code === 2 && thing.kind === "TABLE") table = value.trim();
      // Data of other programs come after everything known.
      if (code < 1000)
        thing.pairs.push([
          code,
          code === 1 || code === 3 ? value : value.trim(),
        ]);
    }
  }
  done();
  for (const item of blocks.values()) item.entities = entities(item.things);
  return { layers, blocks, entities: entities(model), lost: 0 };
}
