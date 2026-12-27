// A drawing of points without a map service: nothing leaves the cabinet and it
// works where there is no Internet. Pure function, sizes in pixels.
const WIDTH = 900,
  HEIGHT = 460,
  EDGE = 48;
const METRES = 111320;

function step(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [5, 2, 1].find((n) => n * power <= value) * power;
}

export function plan(points, track = [], bases = []) {
  const main = [...points, ...track];
  if (!main.length) return null;
  const origin = main[0],
    shrink = Math.cos((origin.lat * Math.PI) / 180);
  const place = (item) => ({
    ...item,
    north: (item.lat - origin.lat) * METRES,
    east: (item.lon - origin.lon) * METRES * shrink,
  });
  const p = points.map(place),
    line = track.map(place);
  const box = (list) => ({
    n: [
      Math.min(...list.map((i) => i.north)),
      Math.max(...list.map((i) => i.north)),
    ],
    e: [
      Math.min(...list.map((i) => i.east)),
      Math.max(...list.map((i) => i.east)),
    ],
  });
  const work = box([...p, ...line]),
    size = Math.max(work.n[1] - work.n[0], work.e[1] - work.e[0], 5);
  // A base a few kilometres away would squeeze the work into one dot.
  const all = bases.map(place),
    near = all.filter(
      (b) =>
        Math.hypot(
          b.north - (work.n[0] + work.n[1]) / 2,
          b.east - (work.e[0] + work.e[1]) / 2,
        ) <=
        size * 3,
    );
  const area = box([...p, ...line, ...near]);
  const k = Math.min(
    (WIDTH - 2 * EDGE) / Math.max(area.e[1] - area.e[0], 2),
    (HEIGHT - 2 * EDGE) / Math.max(area.n[1] - area.n[0], 2),
  );
  const middle = {
    n: (area.n[0] + area.n[1]) / 2,
    e: (area.e[0] + area.e[1]) / 2,
  };
  const draw = (i) => ({
    ...i,
    x: Math.round((WIDTH / 2 + (i.east - middle.e) * k) * 10) / 10,
    y: Math.round((HEIGHT / 2 - (i.north - middle.n) * k) * 10) / 10,
  });
  // The track is broken where the rover was silent for more than five minutes.
  const lines = [];
  line.map(draw).forEach((i, at, list) => {
    if (!at || i.ts - list[at - 1].ts > 300) lines.push([]);
    lines.at(-1).push(`${i.x},${i.y}`);
  });
  const metres = step(WIDTH / 5 / k);
  return {
    width: WIDTH,
    height: HEIGHT,
    points: p.map(draw),
    bases: near.map(draw),
    far: all.filter((b) => !near.includes(b)).map((b) => b.name),
    track: lines.map((l) => l.join(" ")),
    labels: p.length <= 60,
    scale: { metres, pixels: Math.round(metres * k) },
  };
}
