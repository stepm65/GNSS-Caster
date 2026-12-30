// Reads what is drawn in a DWG of AutoCAD 2000, 2004-2006 and 2010-2026: model
// space, blocks and layers. Only plain geometry and texts are taken; a thing
// that is not understood is left out. Nothing is run and nothing is fetched.
//
// The result has the same shape as that of dxf.js, and drawing.js makes lines of it: {layers, blocks, entities}.

export class DwgError extends Error {}

const VERSIONS = {
  AC1015: 2000,
  AC1018: 2004,
  AC1024: 2010,
  AC1027: 2013,
  AC1032: 2018,
};
const MOST = 400 * 1024 * 1024; // bytes after unpacking

export const isDwg = (bytes) =>
  bytes[0] === 0x41 && bytes[1] === 0x43 && bytes[2] === 0x31;

/** Bits of an object from `start` to `end`. */
class Bits {
  constructor(bytes, start, end, year, decode) {
    Object.assign(this, { bytes, at: start, end, year, decode });
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.words = null; // where texts are, since 2007
  }
  b() {
    if (this.at >= this.end) throw new RangeError("End of the object");
    const bit = (this.bytes[this.at >> 3] >> (7 - (this.at & 7))) & 1;
    this.at++;
    return bit;
  }
  bb() {
    return (this.b() << 1) | this.b();
  }
  rc() {
    if (this.at + 8 > this.end) throw new RangeError("End of the object");
    const i = this.at >> 3,
      s = this.at & 7;
    this.at += 8;
    return s
      ? ((this.bytes[i] << s) | (this.bytes[i + 1] >> (8 - s))) & 255
      : this.bytes[i];
  }
  rs() {
    return this.rc() | (this.rc() << 8);
  }
  rl() {
    return (this.rs() | (this.rs() << 16)) >>> 0;
  }
  rd() {
    for (let i = 0; i < 8; i++) scratch.setUint8(i, this.rc());
    return scratch.getFloat64(0, true);
  }
  bs() {
    const kind = this.bb();
    return kind === 0
      ? this.rs()
      : kind === 1
        ? this.rc()
        : kind === 2
          ? 0
          : 256;
  }
  bl() {
    const kind = this.bb();
    if (kind === 3) throw new RangeError("Invalid number");
    return kind === 0 ? this.rl() : kind === 1 ? this.rc() : 0;
  }
  bd() {
    const kind = this.bb();
    if (kind === 3) throw new RangeError("Invalid number");
    return kind === 0 ? this.rd() : kind === 1 ? 1 : 0;
  }
  dd(former) {
    const kind = this.bb();
    if (kind === 0) return former;
    if (kind === 3) return this.rd();
    scratch.setFloat64(0, former, true);
    if (kind === 2) for (const i of [4, 5]) scratch.setUint8(i, this.rc());
    for (let i = 0; i < 4; i++) scratch.setUint8(i, this.rc());
    return scratch.getFloat64(0, true);
  }
  p2() {
    return [this.rd(), this.rd()];
  }
  p3() {
    return [this.bd(), this.bd(), this.bd()];
  }
  /** Which way is up: 1, or -1 for a thing seen from below. */
  up() {
    return this.b() ? 1 : this.p3()[2] < 0 ? -1 : 1;
  }
  upFull() {
    return this.p3()[2] < 0 ? -1 : 1;
  }
  thick() {
    return this.b() ? 0 : this.bd();
  }
  /** A reference; `own` is the handle of the object that holds it. */
  h(own = 0) {
    const code = this.rc(),
      kind = code >> 4;
    let value = 0;
    for (let i = 0; i < (code & 15); i++) value = value * 256 + this.rc();
    if (kind === 6) return own + 1;
    if (kind === 8) return own - 1;
    if (kind === 10) return own + value;
    if (kind === 12) return own - value;
    return value;
  }
  text() {
    if (this.year < 2007) {
      const size = this.bs(),
        bytes = new Uint8Array(size);
      for (let i = 0; i < size; i++) bytes[i] = this.rc();
      return this.decode(bytes).replace(/\0+$/, "");
    }
    if (!this.words) return "";
    const from = this.words,
      size = from.bs();
    let text = "";
    for (let i = 0; i < size; i++) text += String.fromCharCode(from.rs());
    return text.replace(/\0+$/, "");
  }
}
const scratch = new DataView(new ArrayBuffer(8));

/** The packing of AutoCAD 2004 and later. */
export function unpack(source, size) {
  // One byte stands for no more than 255: a greater size is a damaged number.
  if (size > source.length * 256 + 1024) throw new DwgError("broken");
  const out = new Uint8Array(size);
  let from = 0,
    to = 0,
    code = 0;
  const next = () => {
    if (from >= source.length) throw new DwgError("broken");
    return source[from++];
  };
  const long = () => {
    let sum = 0,
      byte;
    while ((byte = next()) === 0) sum += 255;
    return sum + byte;
  };
  const literal = () => {
    const byte = next();
    code = 0;
    if (byte === 0) return long() + 18;
    if (byte < 16) return byte + 3;
    code = byte;
    return 0;
  };
  const copy = (count) => {
    if (from + count > source.length) throw new DwgError("broken");
    for (; count > 0 && to < size; count--) out[to++] = source[from++];
  };
  copy(literal());
  while (to < size) {
    if (!code) code = next();
    let count, back, rest;
    if (code >= 0x40) {
      count = (code >> 4) - 1;
      back = (next() << 2) | ((code >> 2) & 3);
      rest = code & 3;
    } else {
      if (code === 0x11) break;
      let far = 0;
      if (code > 0x20) count = code - 0x1e;
      else if (code === 0x20) count = long() + 0x21;
      else if (code > 0x11) [count, far] = [(code & 15) + 2, 0x3fff];
      else if (code === 0x10) [count, far] = [long() + 9, 0x3fff];
      else throw new DwgError("broken");
      const a = next();
      back = ((a >> 2) | (next() << 6)) + far;
      rest = a & 3;
    }
    if (back + 1 > to) throw new DwgError("broken");
    for (; count > 0 && to < size; count--, to++) out[to] = out[to - back - 1];
    if (rest) {
      code = 0;
      copy(rest);
    } else copy(literal());
  }
  return out;
}

/** {name: bytes} of the parts of a file since AutoCAD 2004. */
function parts(bytes) {
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    long = (view, at) => view.getUint32(at, true),
    wide = (view, at) => long(view, at) + long(view, at + 4) * 2 ** 32;
  const head = new Uint8Array(0x6c);
  let seed = 1;
  for (let i = 0; i < 0x6c; i++) {
    seed = (Math.imul(seed, 0x343fd) + 0x269ec3) | 0;
    head[i] = bytes[0x80 + i] ^ ((seed >> 16) & 255);
  }
  if (String.fromCharCode(...head.subarray(0, 11)) !== "AcFssFcAJMB")
    throw new DwgError("broken");
  const header = new DataView(head.buffer);
  const system = (at) => {
    const size = long(file, at + 4),
      packed = long(file, at + 8);
    if (size > MOST) throw new DwgError("large");
    return new DataView(
      unpack(bytes.subarray(at + 20, at + 20 + packed), size).buffer,
    );
  };
  const pages = new Map(),
    map = system(wide(header, 0x54) + 0x100);
  let place = 0x100;
  for (let at = 0; at + 8 <= map.byteLength; at += 8) {
    const number = map.getInt32(at, true),
      size = long(map, at + 4);
    if (number > 0) pages.set(number, place);
    else at += 16;
    place += size;
  }
  const list = system(pages.get(long(header, 0x5c))),
    result = {};
  let at = 20;
  for (let i = long(list, 0); i > 0; i--) {
    const size = wide(list, at),
      count = long(list, at + 8),
      most = long(list, at + 12),
      packed = long(list, at + 20) === 2;
    let name = "";
    for (let j = 0; j < 64 && list.getUint8(at + 32 + j); j++)
      name += String.fromCharCode(list.getUint8(at + 32 + j));
    at += 96;
    if (at + count * 16 > list.byteLength) throw new DwgError("broken");
    const wanted = /^AcDb:(Handles|AcDbObjects)$/.test(name);
    if (wanted && size > MOST) throw new DwgError("large");
    if (wanted && size > count * most) throw new DwgError("broken");
    const whole = wanted ? new Uint8Array(size) : null;
    for (let j = 0; j < count; j++, at += 16) {
      if (!wanted) continue;
      const from = pages.get(long(list, at)),
        start = wide(list, at + 8),
        mask = (0x4164536b ^ from) >>> 0,
        length = (long(file, from + 8) ^ mask) >>> 0,
        body = bytes.subarray(from + 32, from + 32 + length),
        page = packed
          ? unpack(body, Math.min(most, size - start + 0x100))
          : body;
      whole.set(page.subarray(0, Math.min(page.length, size - start)), start);
    }
    if (wanted) result[name.slice(5)] = whole;
  }
  return result;
}

/** [[handle, place]] of all objects. */
function handles(bytes) {
  const result = [];
  let at = 0;
  const number = (signed) => {
    let value = 0,
      by = 1;
    for (;;) {
      const byte = bytes[at++];
      if (byte === undefined) throw new DwgError("broken");
      if (byte & 128) {
        value += (byte & 127) * by;
        by *= 128;
        continue;
      }
      if (!signed) return value + byte * by;
      value += (byte & 63) * by;
      return byte & 64 ? -value : value;
    }
  };
  while (at + 2 <= bytes.length) {
    const size = (bytes[at] << 8) | bytes[at + 1],
      stop = at + size;
    if (size <= 2) break;
    at += 2;
    let handle = 0,
      place = 0;
    while (at < stop) {
      handle += number(false);
      place += number(true);
      result.push([handle, place]);
    }
    at = stop + 2;
  }
  return result;
}

const NAMES = {
  1: "TEXT",
  7: "INSERT",
  8: "INSERT",
  10: "VERTEX",
  11: "VERTEX",
  15: "POLYLINE",
  16: "POLYLINE",
  17: "ARC",
  18: "CIRCLE",
  19: "LINE",
  27: "POINT",
  31: "SOLID",
  35: "ELLIPSE",
  36: "SPLINE",
  44: "MTEXT",
  49: "BLOCK_RECORD",
  51: "LAYER",
  77: "LWPOLYLINE",
};

/** An object up to where its own fields begin. */
function open(bytes, place, year, decode) {
  let at = place,
    size = 0,
    shift = 1;
  for (;;) {
    const low = bytes[at],
      high = bytes[at + 1];
    at += 2;
    size += (low | ((high & 127) << 8)) * shift;
    shift *= 32768;
    if (!(high & 128)) break;
  }
  let tail = 0;
  if (year >= 2010) {
    let by = 1,
      byte;
    do {
      byte = bytes[at++];
      tail += (byte & 127) * by;
      by *= 128;
    } while (byte & 128);
  }
  if (!(size > 0) || at + size > bytes.length) return null;
  const start = at * 8,
    all = start + size * 8,
    bits = new Bits(bytes, start, all, year, decode);
  let type;
  if (year >= 2010) {
    const kind = bits.bb();
    type = kind === 0 ? bits.rc() : kind === 1 ? bits.rc() + 0x1f0 : bits.rs();
  } else type = bits.bs();
  const name = NAMES[type];
  if (!name) return null;
  const end = year >= 2010 ? all - tail : start + bits.rl(),
    refs = new Bits(bytes, end, all, year, decode);
  bits.end = end;
  if (year >= 2007) {
    const look = new Bits(bytes, end - 1, end, year, decode);
    if (look.b()) {
      let from = end - 17;
      look.end = end;
      look.at = from;
      let length = look.rs();
      if (length & 0x8000) {
        look.at = from -= 16;
        length = (length & 0x7fff) + look.rs() * 32768;
      }
      bits.words = new Bits(bytes, from - length, from, year, decode);
    }
  }
  const handle = bits.h();
  for (let length; (length = bits.bs()); ) {
    bits.h();
    bits.at += length * 8;
  }
  return { name, type, bits, refs, handle };
}

/** What every entity has. Returns the space: "" - model, null - paper, a number - its owner. */
function common(item, year) {
  const { bits, refs, handle } = item;
  if (bits.b()) {
    // A preview picture.
    const size = bits.rl();
    bits.at += size * 8;
  }
  const mode = bits.bb(),
    reactors = bits.bl(),
    lone = year >= 2004 ? bits.b() : 0;
  if (year >= 2013) bits.b();
  const linked = year < 2004 && !bits.b();
  let colour = bits.bs(),
    named = false;
  if (year >= 2004) {
    const flags = colour >> 8;
    colour &= 0x1ff;
    named = Boolean(flags & 0x40);
    if (flags & 0x80) colour = paint(bits.bl(), colour);
    if (flags & 0x20) bits.bl();
  }
  bits.bd();
  const dash = bits.bb(),
    plot = bits.bb();
  let stuff = 0;
  if (year >= 2007) {
    stuff = bits.bb();
    bits.rc();
  }
  if (year >= 2010) bits.at += 3;
  item.hidden = Boolean(bits.bs() & 1);
  bits.rc();
  const owner = mode === 0 ? refs.h(handle) : mode === 2 ? "" : null;
  for (let i = 0; i < reactors; i++) refs.h();
  if (!lone) refs.h();
  if (linked) {
    refs.h();
    refs.h();
  }
  if (named) refs.h();
  item.layer = refs.h(handle);
  if (dash === 3) refs.h();
  if (stuff === 3) refs.h();
  if (plot === 3) refs.h();
  item.colour = colour;
  return owner;
}

/** A colour as the number of AutoCAD or "#rrggbb". */
function paint(value, former) {
  const kind = value >>> 24;
  if (kind === 0xc3) return value & 255;
  if (kind === 0xc2)
    return `#${(value & 0xffffff).toString(16).padStart(6, "0")}`;
  return kind === 0xc0 ? 256 : kind === 0xc1 ? 0 : former;
}

const READ = {
  LINE(b) {
    b.b(); // whether it lies on the ground
    const x = b.rd(),
      x2 = b.dd(x),
      y = b.rd();
    return { points: [x, y, x2, b.dd(y)] };
  },
  POINT: (b) => ({ points: b.p3().slice(0, 2) }),
  CIRCLE(b) {
    const middle = b.p3(),
      radius = b.bd();
    b.thick();
    return { middle, radius, up: b.up() };
  },
  ARC(b) {
    return { ...READ.CIRCLE(b), from: b.bd(), to: b.bd() };
  },
  ELLIPSE(b) {
    const middle = b.p3(),
      axis = b.p3(),
      up = b.upFull();
    return { middle, axis, up, ratio: b.bd(), from: b.bd(), to: b.bd() };
  },
  SOLID(b) {
    b.thick();
    b.bd();
    const [a, c, d, e] = [b.p2(), b.p2(), b.p2(), b.p2()];
    return { points: [...a, ...c, ...e, ...d], closed: true, up: b.up() };
  },
  LWPOLYLINE(b) {
    const flags = b.bs();
    if (flags & 4) b.bd();
    if (flags & 8) b.bd();
    if (flags & 2) b.bd();
    const up = flags & 1 ? b.upFull() : 1,
      count = b.bl(),
      bent = flags & 16 ? b.bl() : 0;
    if (flags & 1024) b.bl();
    if (flags & 32) b.bl();
    if (count > 1e6) throw new RangeError("Invalid number");
    const points = [];
    for (let i = 0; i < count; i++) {
      const at = points.length;
      if (!i) points.push(b.rd(), b.rd());
      else points.push(b.dd(points[at - 2]), b.dd(points[at - 1]));
    }
    const bulges = [];
    for (let i = 0; i < bent; i++) bulges.push(b.bd());
    return { points, bulges, up, closed: Boolean(flags & 512) };
  },
  POLYLINE(b, type) {
    if (type === 16) {
      b.rc();
      return { closed: Boolean(b.rc() & 1) };
    }
    const flags = b.bs();
    b.bs();
    b.bd();
    b.bd();
    b.thick();
    b.bd();
    return { closed: Boolean(flags & 1), up: b.up() };
  },
  VERTEX(b, type) {
    const flags = b.rc(),
      [x, y] = b.p3();
    // Handles of a curve are not points of it.
    if (flags & 16) return null;
    if (type === 11) return { x, y, bulge: 0 };
    if (b.bd() >= 0) b.bd();
    return { x, y, bulge: b.bd() };
  },
  SPLINE(b, _, year) {
    let kind = b.bl();
    if (year >= 2013) {
      const flags = b.bl(),
        knots = b.bl();
      if (flags & 1) kind = 2;
      if (knots === 15) kind = 1;
    }
    const degree = b.bl(),
      points = [];
    if (kind === 2) {
      b.bd();
      b.p3();
      b.p3();
      for (let i = b.bl(); i > 0; i--) points.push(...b.p3().slice(0, 2));
      return { points, fit: true };
    }
    b.b();
    const closed = Boolean(b.b());
    b.b();
    b.bd();
    b.bd();
    const count = b.bl(),
      corners = b.bl(),
      weighted = b.b();
    if (count + corners > 1e6) throw new RangeError("Invalid number");
    const knots = [],
      weights = [];
    for (let i = 0; i < count; i++) knots.push(b.bd());
    for (let i = 0; i < corners; i++) {
      points.push(...b.p3().slice(0, 2));
      if (weighted) weights.push(b.bd());
    }
    return { points, knots, weights, degree, closed };
  },
  TEXT(b) {
    const flags = b.rc();
    if (!(flags & 1)) b.rd();
    let at = b.p2();
    const second = flags & 2 ? at : [b.dd(at[0]), b.dd(at[1])];
    const up = b.up();
    b.thick();
    if (!(flags & 4)) b.rd();
    const angle = flags & 8 ? 0 : b.rd(),
      height = b.rd();
    if (!(flags & 16)) b.rd();
    const text = b.text();
    if (!(flags & 32)) b.bs();
    const across = flags & 64 ? 0 : b.bs(),
      down = flags & 128 ? 0 : b.bs();
    if ((across || down) && across !== 3 && across !== 5) at = second;
    return { text, at, angle, height, up, across, down };
  },
  MTEXT(b, _, year) {
    const at = b.p3(),
      up = b.upFull(),
      [dx, dy] = b.p3();
    b.bd();
    if (year >= 2007) b.bd();
    const height = b.bd(),
      place = b.bs();
    b.bs();
    b.bd();
    b.bd();
    return {
      text: b.text(),
      many: true,
      at,
      angle: Math.atan2(dy, dx),
      height,
      up,
      place,
    };
  },
  INSERT(b, type, year) {
    const at = b.p3(),
      kind = b.bb();
    let sx = 1,
      sy = 1;
    if (kind === 1) {
      sy = b.dd(1);
      b.dd(1);
    } else if (kind === 2) sx = sy = b.rd();
    else if (kind === 0) {
      sx = b.rd();
      sy = b.dd(sx);
      b.dd(sx);
    }
    const angle = b.bd(),
      up = b.upFull();
    if (b.b() && year >= 2004) b.bl();
    const grid = type === 8 ? [b.bs(), b.bs(), b.bd(), b.bd()] : [1, 1, 0, 0];
    return { at, sx, sy, angle, up, grid };
  },
};

/** A record of a table: up to its own fields after the name. */
function record(item, year) {
  const { bits } = item;
  bits.bl();
  if (year >= 2004) bits.b();
  if (year >= 2013) bits.b();
  const name = bits.text();
  if (year < 2007) {
    bits.b();
    bits.bs();
    bits.b();
  } else bits.bs();
  return name;
}

function objects(bytes, map, year, decode) {
  const layers = new Map(),
    blocks = new Map(),
    owned = new Map([["", []]]),
    corners = new Map();
  let lost = 0;
  for (const [, place] of map) {
    let item;
    try {
      item = open(bytes, place, year, decode);
      if (!item) continue;
      const { name, type, bits, refs, handle } = item;
      if (name === "LAYER") {
        const title = record(item, year);
        let off = false,
          colour;
        const state = bits.bs();
        off = Boolean(state & 3);
        colour = bits.bs();
        if (year >= 2004) colour = paint(bits.bl(), colour);
        // Before 2004 a layer that is off has a negative colour.
        if (colour > 0x7fff) colour = 0x10000 - colour;
        layers.set(handle, { name: title, colour, off });
      } else if (name === "BLOCK_RECORD") {
        const title = record(item, year);
        bits.b();
        bits.b();
        const outside = bits.b();
        bits.b();
        bits.b();
        if (year >= 2004 && !outside) bits.bl();
        blocks.set(handle, { name: title, base: bits.p3() });
      } else {
        const owner = common(item, year);
        if (owner === null || item.hidden) continue;
        const own = READ[name](bits, type, year);
        if (!own) continue;
        if (name === "VERTEX") {
          if (!corners.has(owner)) corners.set(owner, []);
          corners.get(owner).push(own);
          continue;
        }
        if (name === "INSERT") own.block = refs.h(handle);
        if (!owned.has(owner)) owned.set(owner, []);
        owned.get(owner).push({
          kind: name,
          handle,
          layer: item.layer,
          colour: item.colour,
          ...own,
        });
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      lost++;
    }
  }
  const finish = (list = []) =>
    list.map(({ handle, ...item }) => {
      if (item.kind !== "POLYLINE") return item;
      const way = corners.get(handle) || [];
      return {
        ...item,
        kind: "LWPOLYLINE",
        points: way.flatMap((c) => [c.x, c.y]),
        bulges: way.map((c) => c.bulge),
      };
    });
  for (const [handle, block] of blocks)
    block.entities = finish(owned.get(handle));
  // Some programs write the model as an ordinary owner.
  const model = [...blocks].find(([, b]) => /^\*model_space$/i.test(b.name));
  return {
    layers,
    blocks,
    entities: [...finish(owned.get("")), ...(model ? model[1].entities : [])],
    lost,
  };
}

export function readDwg(bytes) {
  const code = String.fromCharCode(...bytes.subarray(0, 6)),
    year = VERSIONS[code];
  if (!year) throw new DwgError("version");
  const page = bytes[0x13] | (bytes[0x14] << 8),
    decoder = new TextDecoder(
      { 28: "windows-1250", 29: "windows-1251", 30: "windows-1252" }[page] ||
        "windows-1251",
    ),
    decode = (part) => decoder.decode(part);
  try {
    if (year >= 2004) {
      const found = parts(bytes);
      if (!found.Handles || !found.AcDbObjects) throw new DwgError("broken");
      return objects(found.AcDbObjects, handles(found.Handles), year, decode);
    }
    const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0, at = 0x19; i < file.getUint32(0x15, true); i++, at += 9)
      if (bytes[at] === 2) {
        const from = file.getUint32(at + 1, true),
          size = file.getUint32(at + 5, true);
        return objects(
          bytes,
          handles(bytes.subarray(from, from + size)),
          year,
          decode,
        );
      }
  } catch (error) {
    if (error instanceof DwgError) throw error;
    if (!(error instanceof RangeError || error instanceof TypeError))
      throw error;
  }
  throw new DwgError("broken");
}
