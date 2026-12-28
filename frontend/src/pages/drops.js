// Hours from the caster become the bars of the chart: 24 hours or whole days
// of the viewer. A bar without observation is not the same as a bar without
// drops, so `seen` stays with every bar.
export function dropBars(hours, days, now) {
  const edges = [];
  if (days === 1) {
    const last = Math.floor(now / 3600) * 3600;
    for (let i = 23; i >= -1; i--) edges.push(last - i * 3600);
  } else {
    const day = new Date(now * 1000);
    for (let i = days - 1; i >= -1; i--)
      edges.push(
        new Date(day.getFullYear(), day.getMonth(), day.getDate() - i) / 1000,
      );
  }
  return edges.slice(0, -1).map((ts, i) => {
    const bar = { ts, seen: 0, drops: 0, low: 0, last: 0 };
    for (const hour of hours)
      if (hour.ts >= ts && hour.ts < edges[i + 1]) {
        bar.seen += hour.seen;
        bar.drops += hour.drops;
        bar.low += hour.low;
        bar.last = Math.max(bar.last, hour.last);
      }
    return bar;
  });
}

// The next even number: half of it is a whole number on the axis too.
export const axisTop = (bars) =>
  Math.max(4, Math.ceil(Math.max(...bars.map((bar) => bar.drops)) / 2) * 2);
