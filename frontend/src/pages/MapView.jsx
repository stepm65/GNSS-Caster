import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Box, IconButton, Link, Paper } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import Add from "@mui/icons-material/Add";
import Remove from "@mui/icons-material/Remove";
import FitScreen from "@mui/icons-material/FitScreen";
import { getLocale, t } from "../i18n";
import { Tile, useSquaresLeft } from "./Tile";
import { Sign } from "./Kinds";
import { Canvas } from "./Underlay";
import { onto, pan, plan, tiles, zoom } from "../plan";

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
const flat = (list) => list.map((p) => ({ ...p, x_plane: p.x, y_plane: p.y }));
const NONE = [];
const square = (i) => ({
  position: "absolute",
  left: i.left,
  top: i.top,
  width: i.width + 0.6,
  height: i.height + 0.6,
});

/** The drawing of the survey, over a web map if one is chosen. */
export function MapView({
  points,
  lines = NONE,
  others = NONE,
  otherLines = NONE,
  otherNames = NONE,
  plans = NONE, // old plans under everything
  planOpacity = 60,
  ways = NONE, // of rovers: {items, heat, cell}
  wayTone, // quality or time
  only, // places to fit instead of the points
  bases = NONE,
  rovers = NONE,
  draft, // {ids, closed, tone}: a line under the hands
  kinds, // {lines, points}: looks of known things
  picked = NONE,
  opened,
  names = true,
  sides = true,
  borders = NONE, // of Rosreestr: {id, kind, number, rings of [x, y, lat, lon]}
  openedBorder,
  onBorder,
  onBroken, // a square of a map did not come
  overlays = NONE, // [{key, opacity}] of Rosreestr layers, stacked on top
  base, // {link, credit, href, opacity}
  pad = NONE,
  foot = 0, // the strip at the bottom
  cover = {}, // what the card of an opened point hides
  crosshair,
  buttons = true,
  aside = 0, // the width of a panel at the right
  onPoint,
  onLine,
  onOther,
  onEmpty,
  onFrame,
}) {
  const theme = useTheme(),
    holder = useRef(null),
    svg = useRef(null),
    fingers = useRef(new Map()),
    moved = useRef(0),
    now = useRef(null);
  const [area, setArea] = useState({ w: 900, h: 520 }),
    [frame, setFrame] = useState(null),
    [cursor, setCursor] = useState(null);
  useLayoutEffect(() => {
    const look = () => {
      const { width, height } = holder.current.getBoundingClientRect();
      if (width && height)
        setArea({ w: Math.round(width), h: Math.round(height) });
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(holder.current);
    return () => watch.disconnect();
  }, []);
  const size = {
    ...area,
    pad,
    bar: base?.link || overlays.length ? 100 : 0,
    only,
  };
  const been = useMemo(
    () => ways.flatMap((w) => w.items.map(([, lat, lon]) => ({ lat, lon }))),
    [ways],
  );
  const shape = draft
    ? [{ ...draft, code: "", survey_id: 0, draft: true }]
    : NONE;
  const drawing = plan(
    flat(points),
    been,
    bases,
    [...lines, ...shape],
    frame,
    size,
  );
  now.current = drawing?.frame;
  const around =
    drawing && others.length
      ? plan(flat(others), [], [], otherLines, drawing.frame, size)
      : null;
  const labels =
    around && otherNames.length
      ? plan(otherNames, [], [], [], drawing.frame, size)
      : null;
  const live =
    drawing && rovers.length
      ? plan(rovers, [], [], [], drawing.frame, size)
      : null;
  const shown = Boolean(drawing);

  const place = (event) => {
    const box = svg.current.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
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
          area,
        ),
      );
    };
    item.addEventListener("wheel", wheel, { passive: false });
    return () => item.removeEventListener("wheel", wheel);
  }, [shown, area]);
  const { lat, lon, k } = drawing?.frame || {};
  useEffect(() => {
    if (k) onFrame?.({ lat, lon, k });
  }, [lat, lon, k]);

  const spot = opened && drawing?.points.find((p) => p.id === opened);
  useEffect(() => {
    if (!spot) return;
    const right = area.w - (cover.right || 0) - 24,
      bottom = area.h - (cover.bottom || 0) - 24;
    const dx = Math.min(0, right - spot.x),
      dy = cover.bottom ? Math.min(0, Math.max(90, bottom) - spot.y) : 0;
    if (dx || dy) setFrame(pan(now.current, dx, dy));
  }, [opened]);

  const move = (event) => {
    const next = place(event),
      old = fingers.current.get(event.pointerId);
    if (draft && event.pointerType === "mouse") setCursor(next);
    if (!old) return;
    const rest = [...fingers.current].find(
      ([id]) => id !== event.pointerId,
    )?.[1];
    moved.current += Math.hypot(next[0] - old[0], next[1] - old[1]);
    // A finger always trembles a little; a tap must stay a tap.
    if (moved.current < 8) return;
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
        area,
      );
    }
    now.current = seen;
    setFrame(seen);
  };
  const leave = (event) => fingers.current.delete(event.pointerId);
  const tap = (act) => (event) => {
    event.stopPropagation();
    if (moved.current < 8) act?.();
  };

  // On a map of light paper everything is drawn dark, whatever the theme.
  const paper = Boolean(base?.link),
    light = paper || theme.palette.mode === "light",
    ink = light ? "#14181d" : "#eceef1",
    halo = paper ? "#ffffff" : theme.palette.background.default,
    tones = light
      ? { closed: "#1d4ed8", open: "#b45309", draft: "#c2183c" }
      : { closed: "#8fb4ff", open: "#f8b444", draft: "#ff8fa3" };
  const text = {
    fill: ink,
    stroke: halo,
    strokeWidth: 3.5,
    paintOrder: "stroke",
    strokeLinejoin: "round",
    pointerEvents: "none",
  };
  const lineKind = (line) => kinds?.lines.find((k) => k.key === line.kind),
    pointKind = (p) => kinds?.points.find((k) => k.key === p.kind);
  const tone = (line) =>
    line.draft
      ? tones.draft
      : lineKind(line)
        ? lineKind(line).tone[light ? 0 : 1]
        : line.closed
          ? tones.closed
          : tones.open;
  const pictures =
    paper && drawing
      ? tiles(
          drawing.frame,
          area,
          base.link,
          19,
          base.proxy ? "/api/rovers/map/tile?" : false,
        )
      : [];
  // Transparent overlays (Rosreestr layers) stacked over the base, in order.
  const stacked =
    drawing && overlays.length
      ? overlays.map((o) => ({
          ...o,
          pics: tiles(
            drawing.frame,
            area,
            null,
            19,
            `/api/rovers/map/tile?nspd=${o.key}&`,
            512, // fewer questions to a slow portal
          ),
        }))
      : [];
  const last = draft && drawing?.points.find((p) => p.id === draft.ids.at(-1));
  const button = (name, Icon, act) => (
    <IconButton key={name} aria-label={name} title={name} onClick={act}>
      <Icon fontSize="small" />
    </IconButton>
  );
  return (
    <Box
      ref={holder}
      sx={{ position: "absolute", inset: 0, overflow: "hidden" }}
    >
      {pictures.length > 0 && (
        <Box
          aria-hidden
          sx={{ position: "absolute", inset: 0, bgcolor: "#fff" }}
        >
          {pictures.map((i) => {
            const style = { ...square(i), opacity: base.opacity / 100 };
            return base.proxy ? (
              <Tile key={i.key} src={i.src} style={style} onBroken={onBroken} />
            ) : (
              <img
                key={i.key}
                src={i.src}
                onLoad={(event) => (event.target.style.visibility = "visible")}
                onError={(event) => (event.target.style.visibility = "hidden")}
                alt=""
                draggable={false}
                // The rules of OpenStreetMap ask to say which site shows the map.
                referrerPolicy="strict-origin-when-cross-origin"
                style={style}
              />
            );
          })}
        </Box>
      )}
      {stacked.map((o) => (
        <Box
          key={o.key}
          aria-hidden
          sx={{ position: "absolute", inset: 0, opacity: o.opacity / 100 }}
        >
          {o.pics.map((i) => (
            <Tile
              key={i.key}
              src={i.src}
              style={square(i)}
              onBroken={onBroken}
            />
          ))}
        </Box>
      ))}
      {drawing && (plans.length > 0 || ways.length > 0) && (
        <Canvas
          plans={plans}
          ways={ways}
          tone={wayTone}
          frame={drawing.frame}
          area={area}
          light={light}
          opacity={planOpacity}
        />
      )}
      {drawing && (
        <Box
          component="svg"
          ref={svg}
          viewBox={`0 0 ${area.w} ${area.h}`}
          role="group"
          aria-label={t("Plan of points, north is up")}
          onPointerDown={(event) => {
            if (!fingers.current.size) moved.current = 0;
            fingers.current.set(event.pointerId, place(event));
          }}
          onPointerMove={move}
          onPointerUp={leave}
          onPointerCancel={leave}
          onPointerLeave={(event) => {
            leave(event);
            setCursor(null);
          }}
          onClick={tap(onEmpty)}
          sx={{
            position: "absolute",
            inset: 0,
            width: 1,
            height: 1,
            cursor: crosshair ? "crosshair" : "grab",
            touchAction: "none",
            userSelect: "none",
          }}
        >
          {drawing && borders.length > 0 && (
            <Borders
              items={borders}
              at={onto(drawing.frame, area)}
              area={area}
              light={light}
              text={text}
              opened={openedBorder}
              onOpen={onBorder && ((item) => tap(() => onBorder(item)))}
            />
          )}
          {around && (
            <g opacity="0.55">
              {around.lines.map((line, i) => (
                <Shape key={i} line={line} tone={ink} width={1.3} />
              ))}
              {around.points
                .filter((p) => p.inside)
                .map((p) => (
                  <circle
                    key={p.id}
                    cx={p.x}
                    cy={p.y}
                    r="3.5"
                    fill={ink}
                    style={{ cursor: "pointer" }}
                    onClick={tap(() => onOther?.(p.survey_id))}
                  />
                ))}
            </g>
          )}
          {labels?.points
            .filter((p) => p.label)
            .map((p) => (
              <text
                key={p.id}
                x={p.x}
                y={p.y}
                {...text}
                pointerEvents="auto"
                textAnchor="middle"
                fontSize="13"
                fontWeight="650"
                fillOpacity="0.75"
                style={{ cursor: "pointer" }}
                onClick={tap(() => onOther?.(p.id))}
              >
                {p.name}
              </text>
            ))}
          {drawing.lines.map((line, i) => (
            <g key={i} data-line={line.draft ? "draft" : line.code}>
              <Shape
                line={line}
                tone={tone(line)}
                width={line.draft ? 3.2 : 2.4}
                dash={!line.draft && lineKind(line)?.dash ? "9 5" : undefined}
                onClick={
                  onLine && !line.draft
                    ? tap(() => onLine(lines[i]))
                    : undefined
                }
              />
              {!line.draft &&
                lineKind(line)?.letter &&
                line.sides.map((side, at) => (
                  <text
                    key={`letter ${at}`}
                    x={side.x}
                    y={side.y + 5}
                    {...text}
                    fill={tone(line)}
                    strokeWidth="6"
                    textAnchor="middle"
                    fontSize="14"
                    fontWeight="700"
                  >
                    {lineKind(line).letter}
                  </text>
                ))}
              {line.note && line.middle && (
                <text
                  x={line.middle.x}
                  y={line.middle.y}
                  dy="16"
                  {...text}
                  fill={tone(line)}
                  textAnchor="middle"
                  fontSize="12.5"
                  fontWeight="650"
                  transform={`rotate(${line.middle.turn} ${line.middle.x} ${line.middle.y})`}
                >
                  {line.note}
                </text>
              )}
              {sides &&
                line.sides.map((side, at) => (
                  <text
                    key={at}
                    x={side.x + (lineKind(line)?.letter ? 12 : 6)}
                    y={side.y - (lineKind(line)?.letter ? 10 : 6)}
                    {...text}
                    fontSize="12"
                    fontWeight="600"
                  >
                    {metres(side.metres, 2)}
                  </text>
                ))}
            </g>
          ))}
          {last && cursor && !draft.closed && (
            <line
              x1={last.x}
              y1={last.y}
              x2={cursor[0]}
              y2={cursor[1]}
              stroke={tones.draft}
              strokeWidth="2.4"
              strokeDasharray="7 6"
              pointerEvents="none"
            />
          )}
          {drawing.bases.map((b) => (
            <g key={b.name}>
              <path
                d={`M${b.x} ${b.y - 9} l8 15 h-16 z`}
                fill={halo}
                stroke={ink}
                strokeWidth="2"
              />
              <text x={b.x + 12} y={b.y + 5} {...text} fontSize="13">
                {b.name}
              </text>
            </g>
          ))}
          {drawing.points
            .filter((p) => p.inside)
            .map((p) => {
              const inDraft = draft?.ids.includes(p.id),
                sign = !inDraft && pointKind(p),
                act = tap(() => onPoint?.(p.id));
              return (
                <g
                  key={p.id}
                  data-point={p.name}
                  role="button"
                  tabIndex={0}
                  aria-label={t("Point {0}", [p.name])}
                  aria-pressed={
                    inDraft || opened === p.id || picked.includes(p.id)
                  }
                  style={{ cursor: "pointer" }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={act}
                  onKeyDown={(event) => {
                    if (event.key !== " " && event.key !== "Enter") return;
                    event.preventDefault();
                    event.stopPropagation();
                    onPoint?.(p.id);
                  }}
                >
                  <title>{[p.name, p.code].filter(Boolean).join(" · ")}</title>
                  <circle cx={p.x} cy={p.y} r="17" fill="transparent" />
                  {(opened === p.id || picked.includes(p.id)) && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r="11"
                      fill="none"
                      stroke={ink}
                      strokeWidth="2.4"
                    />
                  )}
                  {sign ? (
                    <Sign
                      kind={sign}
                      x={p.x}
                      y={p.y}
                      tone={sign.tone[light ? 0 : 1]}
                      halo={halo}
                    />
                  ) : (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={inDraft ? 6.5 : 5}
                      fill={inDraft ? tones.draft : "#ffb74d"}
                      stroke={light ? "#3b2500" : "#101216"}
                      strokeWidth="1.3"
                    />
                  )}
                  {names && p.label && (
                    <text
                      x={p.x + 9}
                      y={p.y - 8}
                      {...text}
                      fontSize="13"
                      fontWeight="650"
                    >
                      {p.name}
                    </text>
                  )}
                  {names && p.label && p.note && (
                    <text
                      x={p.x + 9}
                      y={p.y + 14}
                      {...text}
                      fontSize="12"
                      fontWeight="500"
                    >
                      {p.note}
                    </text>
                  )}
                </g>
              );
            })}
          {live?.points.map((r) => (
            <g key={r.id} data-rover={r.name} pointerEvents="none">
              <circle cx={r.x} cy={r.y} r="17" fill={r.tone} opacity="0.25" />
              <circle
                cx={r.x}
                cy={r.y}
                r="7"
                fill={r.tone}
                stroke="#fff"
                strokeWidth="2.4"
              />
              <text
                x={r.x + 14}
                y={r.y + 5}
                {...text}
                fontSize="13"
                fontWeight="700"
              >
                {r.title}
              </text>
            </g>
          ))}
          <g
            transform={`translate(${(pad[3] || 0) + 18} ${area.h - foot - 16})`}
          >
            <path
              d={`M0 -6 v6 h${drawing.scale.pixels} v-6`}
              stroke={halo}
              strokeWidth="5"
              fill="none"
            />
            <path
              d={`M0 -6 v6 h${drawing.scale.pixels} v-6`}
              stroke={ink}
              strokeWidth="2"
              fill="none"
            />
            <text x={0} y={-12} {...text} fontSize="13" fontWeight="650">
              {ruler(drawing.scale.metres)}
            </text>
          </g>
        </Box>
      )}
      {drawing && buttons && (
        <Paper
          variant="outlined"
          sx={{
            position: "absolute",
            right: 12 + aside,
            bottom: foot + 34,
            borderRadius: 3,
            display: "grid",
          }}
        >
          {button(t("Closer"), Add, () =>
            setFrame(zoom(now.current, 1.6, null, null, area)),
          )}
          {button(t("Farther"), Remove, () =>
            setFrame(zoom(now.current, 1 / 1.6, null, null, area)),
          )}
          {button(t("Show everything"), FitScreen, () => setFrame(null))}
        </Paper>
      )}
      <Loading left={(pad[3] || 0) + 16} bottom={foot + 62} />
      {paper && base.credit && (
        <Box
          sx={{
            position: "absolute",
            right: 0,
            bottom: foot,
            px: 1,
            py: 0.25,
            fontSize: 11.5,
            color: "#14181d",
            bgcolor: "rgba(255,255,255,.85)",
          }}
        >
          {base.href ? (
            <Link
              href={base.href}
              target="_blank"
              rel="noreferrer"
              color="inherit"
            >
              {base.credit}
            </Link>
          ) : (
            base.credit
          )}
        </Box>
      )}
    </Box>
  );
}

/** A slow map server must not look like a map with holes. */
function Loading({ left, bottom }) {
  const count = useSquaresLeft();
  if (!count) return null;
  return (
    <Paper
      variant="outlined"
      sx={{
        position: "absolute",
        left,
        bottom,
        px: 1.25,
        py: 0.5,
        fontSize: 13,
        pointerEvents: "none",
      }}
    >
      {t("The map is loading, squares left: {0}", [count])}
    </Paper>
  );
}

function Shape({ line, tone, width, dash, onClick }) {
  const Form = line.closed ? "polygon" : "polyline",
    style = onClick ? { cursor: "pointer" } : undefined;
  return (
    <>
      <Form
        points={line.path}
        fill={line.closed ? tone : "none"}
        fillOpacity="0.13"
        stroke={tone}
        strokeWidth={width}
        strokeDasharray={dash}
        strokeLinejoin="round"
        strokeLinecap="round"
        pointerEvents="none"
      />
      {onClick && (
        // A thin line is hard to hit, so a wide unseen one lies over it.
        <Form
          points={line.path}
          fill="none"
          stroke="transparent"
          strokeWidth="16"
          pointerEvents="stroke"
          style={style}
          onClick={onClick}
          data-hit=""
        />
      )}
    </>
  );
}

const BORDER = {
  light: {
    land: "#7e22ce",
    building: "#475569",
    zone: "#0f766e",
    quarter: "#7e22ce",
  },
  dark: {
    land: "#d8a4ff",
    building: "#a8b3c2",
    zone: "#5eead4",
    quarter: "#d8a4ff",
  },
};
const Borders = React.memo(
  BorderShapes,
  (a, b) =>
    // The way from places to pixels is a new function each time; the frame is not.
    ["items", "area", "light", "opened"].every((key) => a[key] === b[key]) &&
    !!a.onOpen === !!b.onOpen &&
    [0, 1].every((i) => a.at([53, 83])[i] === b.at([53, 83])[i]) &&
    a.at([54, 84])[0] === b.at([54, 84])[0],
);
function BorderShapes({ items, at, area, light, text, opened, onOpen }) {
  const tones = BORDER[light ? "light" : "dark"];
  // Large ones first, so that small ones lie above and can be tapped.
  return [...items].reverse().map((item) => {
    const rings = item.rings.map((ring) =>
      ring.map(([, , lat, lon]) => at([lat, lon])),
    );
    const xs = rings.flat().map((p) => p[0]),
      ys = rings.flat().map((p) => p[1]);
    const [x0, x1, y0, y1] = [xs, ys].flatMap((list) => [
      list.reduce((a, b) => Math.min(a, b)),
      list.reduce((a, b) => Math.max(a, b)),
    ]);
    if (x1 < 0 || y1 < 0 || x0 > area.w || y0 > area.h) return null;
    const surface = item.kind === "land" || item.kind === "building",
      path = rings
        .map(
          (ring) =>
            `M${ring.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L")}`,
        )
        .join("");
    const short = item.number.split(":").at(-1);
    return (
      <g key={item.id} data-border={item.number}>
        <path
          d={path}
          fillRule="evenodd"
          fill={surface ? tones[item.kind] : "none"}
          fillOpacity={opened === item.id ? 0.22 : 0.05}
          stroke={tones[item.kind]}
          strokeWidth={
            opened === item.id ? 2.6 : item.kind === "quarter" ? 2 : 1.4
          }
          strokeDasharray={{ quarter: "14 5 3 5", zone: "7 5" }[item.kind]}
          strokeLinejoin="round"
          pointerEvents={onOpen ? (surface ? "all" : "stroke") : "none"}
          style={onOpen && { cursor: "pointer" }}
          onClick={onOpen?.(item)}
        />
        {surface && x1 - x0 > 44 && y1 - y0 > 24 && (
          <text
            x={(Math.max(x0, 0) + Math.min(x1, area.w)) / 2}
            // The number of a parcel stands at its edge: houses are in the middle.
            y={
              item.kind === "land"
                ? Math.max(y0, 0) + 20
                : (Math.max(y0, 0) + Math.min(y1, area.h)) / 2 + 4
            }
            {...text}
            fill={tones[item.kind]}
            fontSize="12"
            fontWeight="650"
            textAnchor="middle"
          >
            :{short}
          </text>
        )}
      </g>
    );
  });
}
