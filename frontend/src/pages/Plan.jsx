import React, { useEffect, useRef, useState } from "react";
import {
  Box,
  ButtonGroup,
  IconButton,
  Typography,
  useMediaQuery,
} from "@mui/material";
import Add from "@mui/icons-material/Add";
import Remove from "@mui/icons-material/Remove";
import FitScreen from "@mui/icons-material/FitScreen";
import { getLocale, t } from "../i18n";
import { NARROW, WIDE, pan, plan, zoom } from "../plan";

const metres = (value, digits) =>
  new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits }).format(
    value,
  );
const ruler = (value) =>
  value < 1
    ? t("{0} cm", [metres(value * 100, 1)])
    : value < 1000
      ? t("{0} m", [metres(value, 0)])
      : t("{0} km", [metres(value / 1000, 0)]);

export function Plan({ points, track, bases, lines, selected, onPick }) {
  const size = useMediaQuery("(max-width:600px)", { noSsr: true })
    ? NARROW
    : WIDE;
  const [frame, setFrame] = useState(null),
    svg = useRef(null),
    fingers = useRef(new Map()),
    moved = useRef(0);
  const own = points.map((p) => ({ ...p, x_plane: p.x, y_plane: p.y }));
  const drawing = plan(own, track, bases, lines, frame, size);
  const now = useRef(null);
  now.current = drawing?.frame;
  const shown = Boolean(drawing);

  const place = (event) => {
    const area = svg.current.getBoundingClientRect(),
      k = size.w / area.width;
    return [(event.clientX - area.left) * k, (event.clientY - area.top) * k];
  };
  // React listens to the wheel passively and could not stop the page.
  useEffect(() => {
    const item = svg.current;
    if (!item) return;
    const wheel = (event) => {
      event.preventDefault();
      setFrame(
        zoom(
          now.current,
          Math.exp(-Math.max(-150, Math.min(150, event.deltaY)) / 300),
          ...place(event),
          size,
        ),
      );
    };
    item.addEventListener("wheel", wheel, { passive: false });
    return () => item.removeEventListener("wheel", wheel);
  }, [shown, size]);
  if (!drawing) return null;

  const move = (event) => {
    const old = fingers.current.get(event.pointerId);
    if (!old) return;
    const next = place(event),
      rest = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    moved.current += Math.hypot(next[0] - old[0], next[1] - old[1]);
    // A finger always trembles a little; a tap must stay a tap.
    if (moved.current < 6) return;
    if (!svg.current.hasPointerCapture(event.pointerId))
      svg.current.setPointerCapture(event.pointerId);
    fingers.current.set(event.pointerId, next);
    let seen = pan(
      now.current,
      (next[0] - old[0]) / (rest ? 2 : 1),
      (next[1] - old[1]) / (rest ? 2 : 1),
    );
    if (rest) {
      const far = ([x, y]) =>
        Math.max(10, Math.hypot(x - rest[0], y - rest[1]));
      seen = zoom(
        seen,
        far(next) / far(old),
        (next[0] + rest[0]) / 2,
        (next[1] + rest[1]) / 2,
        size,
      );
    }
    now.current = seen;
    setFrame(seen);
  };
  const leave = (event) => fingers.current.delete(event.pointerId);
  const { width, height, scale } = drawing;
  return (
    <Box sx={{ mb: 3 }}>
      <Box sx={{ position: "relative" }}>
        <Box
          component="svg"
          ref={svg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={t("Plan of points, north is up")}
          onPointerDown={(event) => {
            if (!fingers.current.size) moved.current = 0;
            fingers.current.set(event.pointerId, place(event));
          }}
          onPointerMove={move}
          onPointerUp={leave}
          onPointerCancel={leave}
          onPointerLeave={leave}
          sx={{
            display: "block",
            width: 1,
            borderRadius: 2,
            bgcolor: "action.hover",
            color: "text.primary",
            cursor: "grab",
            touchAction: "none",
            userSelect: "none",
          }}
        >
          {drawing.track.map((line, i) => (
            <polyline
              key={i}
              points={line}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.35"
              strokeWidth="1.5"
            />
          ))}
          {drawing.lines.map((line, i) => {
            const Shape = line.closed ? "polygon" : "polyline";
            return (
              <g key={i} data-line={line.code}>
                <Shape
                  points={line.path}
                  fill={line.closed ? "#8ab4f8" : "none"}
                  fillOpacity="0.12"
                  stroke="#8ab4f8"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                {line.sides.map((side, at) => (
                  <text
                    key={at}
                    x={side.x + 5}
                    y={side.y - 5}
                    fontSize="12"
                    fill="currentColor"
                    fillOpacity="0.8"
                  >
                    {metres(side.metres, 2)}
                  </text>
                ))}
              </g>
            );
          })}
          {drawing.bases.map((b) => (
            <g key={b.name}>
              <path
                d={`M${b.x} ${b.y - 9} l8 15 h-16 z`}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              />
              <text x={b.x + 12} y={b.y + 5} fontSize="13" fill="currentColor">
                {b.name}
              </text>
            </g>
          ))}
          {drawing.points
            .filter((p) => p.inside)
            .map((p) => (
              <g
                key={p.id}
                data-point={p.name}
                style={{ cursor: onPick ? "pointer" : undefined }}
                onClick={() => moved.current < 6 && onPick?.(p.id)}
              >
                <title>{[p.name, p.code].filter(Boolean).join(" · ")}</title>
                <circle cx={p.x} cy={p.y} r="13" fill="transparent" />
                {selected.includes(p.id) && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r="9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="4.5"
                  fill="#ffb74d"
                  stroke="#5d3a00"
                />
                {p.label && (
                  <text
                    x={p.x + 8}
                    y={p.y - 6}
                    fontSize="13"
                    fill="currentColor"
                  >
                    {p.name}
                  </text>
                )}
              </g>
            ))}
          <path
            d={`M16 ${height - 22} v6 h${scale.pixels} v-6`}
            stroke="currentColor"
            strokeWidth="2"
            fill="none"
          />
          <text x={16} y={height - 28} fontSize="13" fill="currentColor">
            {ruler(scale.metres)}
          </text>
        </Box>
        <ButtonGroup
          orientation={size === NARROW ? "horizontal" : "vertical"}
          sx={{
            // A small plan has no free corner: the buttons go below it.
            position: size === NARROW ? "static" : "absolute",
            mt: size === NARROW ? 1 : 0,
            top: 10,
            right: 10,
            bgcolor: "background.paper",
            borderRadius: 2,
          }}
        >
          {[
            [t("Closer"), Add, () => setFrame(zoom(now.current, 1.6))],
            [t("Farther"), Remove, () => setFrame(zoom(now.current, 1 / 1.6))],
            [t("Show everything"), FitScreen, () => setFrame(null)],
          ].map(([name, Icon, act]) => (
            <IconButton key={name} aria-label={name} title={name} onClick={act}>
              <Icon fontSize="small" />
            </IconButton>
          ))}
        </ButtonGroup>
      </Box>
      {drawing.far.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t("Outside the plan, too far away: {0}", [drawing.far.join(", ")])}
        </Typography>
      )}
    </Box>
  );
}
