// Files of Rosreestr: a cadastral plan of a quarter or an extract, XML or ZIP.
// They are read here, in the browser: an extract may hold names of owners, and
// only boundaries, numbers, areas, uses and addresses go to the caster.

const LARGEST = 300 * 1024 * 1024;

async function inflate(bytes) {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const parts = [];
  let size = 0;
  for (const reader = stream.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LARGEST) throw new Error("too large");
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** XML files of an archive; the portal puts an archive into an archive. */
export async function unpack(bytes, depth = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || view.getUint32(0, true) !== 0x04034b50)
    return [bytes];
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("damaged");
  const found = [];
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("damaged");
    const method = view.getUint16(at + 10, true),
      packed = view.getUint32(at + 20, true),
      length = view.getUint16(at + 28, true),
      local = view.getUint32(at + 42, true),
      name = new TextDecoder().decode(
        bytes.subarray(at + 46, at + 46 + length),
      );
    at +=
      46 +
      length +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
    if (!/\.(xml|zip)$/i.test(name)) continue;
    const start =
        local +
        30 +
        view.getUint16(local + 26, true) +
        view.getUint16(local + 28, true),
      body = bytes.subarray(start, start + packed);
    const whole = method === 8 ? await inflate(body) : body.slice();
    if (/\.zip$/i.test(name)) {
      if (depth < 2) found.push(...(await unpack(whole, depth + 1)));
    } else found.push(whole);
  }
  return found;
}

export function decode(bytes) {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  return new TextDecoder(
    /encoding=["']windows-1251/i.test(head) ? "windows-1251" : "utf-8",
  ).decode(bytes);
}

const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
/** The first element down the path, each next one anywhere inside. */
const inside = (node, path) =>
  path
    .split("/")
    .reduce((at, name) => at && at.getElementsByTagNameNS("*", name)[0], node);
const text = (node, ...paths) => {
  for (const path of paths) {
    const found = inside(node, path)?.textContent.trim();
    if (found) return found.replace(/\s+/g, " ");
  }
  return "";
};
const amount = (value) => {
  const number = Number(String(value).replace(",", "."));
  return value !== "" && Number.isFinite(number) ? number : null;
};

function shape(node) {
  let accuracy = null;
  const rings = all(node, "spatial_element")
    .map((element) =>
      all(element, "ordinate").flatMap((corner) => {
        const x = amount(text(corner, "x")),
          y = amount(text(corner, "y")),
          delta = amount(text(corner, "delta_geopoint"));
        if (delta != null) accuracy = Math.max(accuracy ?? 0, delta);
        return x == null || y == null ? [] : [[x, y]];
      }),
    )
    .filter((ring) => ring.length > 1);
  return { rings, accuracy };
}

const RECORDS = {
  land_record: "land",
  build_record: "building",
  construction_record: "building",
  object_under_construction_record: "building",
  zones_and_territories_record: "zone",
};

/** Plans of one XML file; `without` counts objects that have no coordinates. */
export function readPlans(source) {
  const file = new DOMParser().parseFromString(source, "text/xml");
  if (file.getElementsByTagName("parsererror").length) return [];
  const formed = text(file, "group_top_requisites/date_formation").slice(0, 10);
  const blocks = all(file, "cadastral_block");
  return (blocks.length ? blocks : [file])
    .map((block) => {
      const items = [];
      let without = 0;
      for (const [name, kind] of Object.entries(RECORDS))
        for (const record of all(block, name)) {
          const drawn = shape(record);
          if (!drawn.rings.length) {
            without++;
            continue;
          }
          items.push({
            kind,
            number: text(
              record,
              "common_data/cad_number",
              "b_object/reg_numb_border",
              "cad_number",
            ),
            area: amount(text(record, "params/area/value", "params/area")),
            purpose: text(
              record,
              "permitted_use_established/by_document",
              "permitted_use_established/land_use/value",
              "params/purpose/value",
              "params/name",
              "name_by_doc",
              "type_zone/value",
              "b_object/type_boundary/value",
            ),
            address: text(
              record,
              "address_location/readable_address",
              "address_location/note",
            ),
            ...drawn,
          });
        }
      const own = all(block, "spatial_data")[0],
        name =
          (blocks.length && text(block, "cadastral_number")) ||
          items[0]?.number ||
          "";
      if (own && blocks.length) {
        const border = shape(own);
        if (border.rings.length)
          items.push({ kind: "quarter", number: name, ...border });
      }
      return {
        name,
        formed: /^\d{4}-\d\d-\d\d$/.test(formed) ? formed : "",
        system: text(block, "sk_id"),
        items,
        without,
      };
    })
    .filter((plan) => plan.items.length);
}

/** Parts that fit into one request. */
export function portions(items, limit = 800000) {
  const parts = [[]];
  let size = 0;
  for (const item of items) {
    const own = JSON.stringify(item).length;
    if (size && size + own > limit) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1).push(item);
    size += own;
  }
  return parts;
}

const cut = (p, a, b) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    long = dx * dx + dy * dy,
    k = long
      ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / long))
      : 0;
  return Math.hypot(p.x - a[0] - k * dx, p.y - a[1] - k * dy);
};
/** Even-odd, so a hole in a parcel is outside of it. */
export const contains = (item, p) =>
  item.rings.reduce((odd, ring) => {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      if (
        a[0] > p.x !== b[0] > p.x &&
        p.y < ((b[1] - a[1]) * (p.x - a[0])) / (b[0] - a[0]) + a[1]
      )
        odd = !odd;
    });
    return odd;
  }, false);

/** The nearest boundary of a parcel or building and its nearest corner. */
export function nearest(p, items, reach = 30) {
  let best = null;
  if (p.x == null) return null;
  for (const item of items) {
    if (item.kind !== "land" && item.kind !== "building") continue;
    for (const ring of item.rings)
      for (let i = 1; i < ring.length; i++) {
        const distance = cut(p, ring[i - 1], ring[i]);
        if (distance <= reach && (!best || distance < best.distance))
          best = { item, distance };
      }
  }
  if (!best) return null;
  const corner = best.item.rings
    .flat()
    .map(([x, y]) => ({
      dx: p.x - x,
      dy: p.y - y,
      distance: Math.hypot(p.x - x, p.y - y),
    }))
    .reduce((a, b) => (b.distance < a.distance ? b : a));
  return { ...best, inside: contains(best.item, p), corner };
}
