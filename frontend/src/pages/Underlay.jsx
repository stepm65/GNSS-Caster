import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTheme } from "@mui/material/styles";
import { api } from "../api";
import { seen, unfold } from "../drawing";
import { onto } from "../plan";

// Plans are large and do not change: once read, they stay until the page is left.
const read = new Map();

/** Old plans by their descriptions; [] until they come. */
export function usePlans(items) {
  const [, again] = useState(0);
  const key = (i) => `${i.id} ${i.loaded} ${i.system} ${i.title}`;
  useEffect(() => {
    let here = true;
    for (const item of items) {
      if (read.has(key(item))) continue;
      read.set(key(item), null);
      api(`/api/rovers/drawings/${item.id}/body`)
        .then((body) => read.set(key(item), unfold(body)))
        .catch(() => read.delete(key(item)))
        .finally(() => here && again((n) => n + 1));
    }
    return () => (here = false);
  }, [items.map(key).join()]);
  return items.map((i) => read.get(key(i))).filter(Boolean);
}

const ARROWS = 75; // pixels of the way between arrows
export const SOLUTIONS = ["#c2183c", "#d97706", "#1f9d6b"]; // other, float, fixed
// Time at a place: [up to seconds, on a light ground, on a dark one].
export const TIMES = [
  [10, "#fbd38d", "#4a2f12"],
  [30, "#f6a13c", "#7a4312"],
  [120, "#e2661b", "#c0631a"],
  [600, "#b4231d", "#f3a044"],
  [Infinity, "#5f0f24", "#ffe3b0"],
];

/** Old plans and ways of rovers: too many lines for a drawing of elements. */
export function Canvas({ plans, ways, tone, frame, area, light, opacity }) {
  const canvas = useRef(null),
    theme = useTheme();
  useLayoutEffect(() => {
    const item = canvas.current,
      dense = window.devicePixelRatio || 1;
    if (!item) return;
    item.width = area.w * dense;
    item.height = area.h * dense;
    const c = item.getContext("2d"),
      at = onto(frame, area);
    c.setTransform(dense, 0, 0, dense, 0, 0);
    c.lineJoin = c.lineCap = "round";
    c.globalAlpha = opacity / 100;
    c.lineWidth = 1.1;
    for (const plan of plans) lines(c, plan, at, area, light);
    for (const plan of plans)
      letters(c, plan, at, frame.k, area, light, theme.typography.fontFamily);
    c.globalAlpha = 1;
    let arrows = 0;
    for (const way of ways) {
      if (tone === "time") heat(c, way, at, frame.k, area, light);
      arrows += walk(
        c,
        way,
        at,
        area,
        light,
        tone === "time" && (light ? "#14181d" : "#eceef1"),
      );
    }
    item.dataset.arrows = arrows;
  }, [plans, ways, tone, frame.lat, frame.lon, frame.k, area, light, opacity]);
  return (
    <canvas
      ref={canvas}
      aria-hidden
      data-plans={plans.length}
      data-ways={ways.length}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
    />
  );
}

function lines(c, plan, at, area, light) {
  const groups = new Map();
  for (const path of plan.paths) {
    if (!groups.has(path.colour)) groups.set(path.colour, []);
    groups.get(path.colour).push(path.at);
  }
  for (const [colour, list] of groups) {
    c.strokeStyle = c.fillStyle = seen(colour, light);
    c.beginPath();
    for (const places of list) {
      let [x, y] = at(places),
        side = outside(x, y, area);
      if (places.length === 2) {
        if (!side) c.rect(x - 0.8, y - 0.8, 1.6, 1.6);
        continue;
      }
      c.moveTo(x, y);
      for (let i = 2; i < places.length; i += 2) {
        const [nx, ny] = at([places[i], places[i + 1]]),
          next = outside(nx, ny, area),
          last = i + 2 === places.length;
        // Points nearer than a half of a pixel do not change the picture.
        if (!last && Math.abs(nx - x) + Math.abs(ny - y) < 0.5) continue;
        // Both ends beyond one edge: nothing of it is seen.
        if (side & next) c.moveTo(nx, ny);
        else c.lineTo(nx, ny);
        [x, y, side] = [nx, ny, next];
      }
    }
    c.stroke();
  }
}

const outside = (x, y, area) =>
  (x < -20 ? 1 : 0) |
  (x > area.w + 20 ? 2 : 0) |
  (y < -20 ? 4 : 0) |
  (y > area.h + 20 ? 8 : 0);

function letters(c, plan, at, k, area, light, family) {
  for (const i of plan.texts) {
    const size = (i.height * k) / 0.72;
    if (size < 6 || size > 400) continue;
    const [x, y] = at(i.at);
    if (x < -300 || y < -300 || x > area.w + 300 || y > area.h + 300) continue;
    const step = size * 1.2,
      high = size * 0.72 + step * (i.lines.length - 1);
    c.save();
    c.translate(x, y);
    c.rotate(-i.angle);
    c.fillStyle = seen(i.colour, light);
    c.font = `${size}px ${family}`;
    c.textAlign = ["left", "center", "right"][i.across];
    const first = size * 0.72 - [high, high, high / 2, 0][i.down];
    i.lines.forEach((line, n) => c.fillText(line, 0, first + n * step));
    c.restore();
  }
}

/** The way as a line with arrows; without `ink` the line has the colours of solutions. */
function walk(c, way, at, area, light, ink) {
  let former = null,
    tail = null, // where the last arrow stood or the direction was taken from
    gone = ARROWS * 0.6;
  const arrows = [];
  c.lineWidth = ink ? 1.4 : 2.4;
  for (const item of way.items) {
    const place = at([item[1], item[2]]);
    // More than five minutes of silence: nobody knows the way.
    if (former && item[0] - former[0] <= 300) {
      c.strokeStyle = ink || SOLUTIONS[Math.min(item[3], former[3])];
      c.beginPath();
      c.moveTo(...former[4]);
      c.lineTo(...place);
      c.stroke();
      gone += Math.hypot(place[0] - former[4][0], place[1] - former[4][1]);
      const [dx, dy] = [place[0] - tail[0], place[1] - tail[1]];
      // The direction is taken over some pixels: a standing rover trembles.
      if (Math.hypot(dx, dy) > 12) {
        if (gone >= ARROWS && !outside(...place, area)) {
          arrows.push([...place, Math.atan2(dy, dx), item[3]]);
          gone = 0;
        }
        tail = place;
      }
    } else tail = place;
    former = [...item, place];
  }
  // Over the line, with a rim of the ground: they are seen where the way crosses itself.
  c.lineWidth = 1.5;
  c.strokeStyle = light ? "#ffffff" : "#101216";
  for (const [x, y, turn, solution] of arrows) {
    c.save();
    c.translate(x, y);
    c.rotate(turn);
    c.fillStyle = ink || SOLUTIONS[solution];
    c.beginPath();
    c.moveTo(8, 0);
    c.lineTo(-6, 6.5);
    c.lineTo(-2.5, 0);
    c.lineTo(-6, -6.5);
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();
  }
  return arrows.length;
}

function heat(c, way, at, k, area, light) {
  const radius = Math.max(4, way.cell * k * 0.5);
  // The longest stays come last and lie over the others; the plan is seen through.
  c.globalAlpha = 0.75;
  for (const [lat, lon, seconds] of way.heat) {
    const [x, y] = at([lat, lon]);
    if (outside(x, y, area)) continue;
    c.fillStyle = TIMES.find((i) => seconds < i[0])[light ? 1 : 2];
    c.beginPath();
    c.arc(x, y, radius, 0, 2 * Math.PI);
    c.fill();
  }
  c.globalAlpha = 1;
}
