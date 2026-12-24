// Every point stands for a whole step of time, so it is drawn as wide as the
// step; where nothing was recorded the line is broken, never bridged.
export function stepPath(points, key, step, x, y) {
  let path = "",
    end = null;
  for (const p of points) {
    if (p[key] == null) {
      end = null;
      continue;
    }
    path += `${end === p.ts ? "V" : `M${x(p.ts)},`}${y(p[key])}H${x(p.ts + step)}`;
    end = p.ts + step;
  }
  return path;
}
