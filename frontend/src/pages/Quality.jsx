import { t, getLocale } from "../i18n";
import React, { useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useResource } from "../hooks";
import {
  DataTable,
  GridBox,
  Metric,
  Panel,
  ResourceState,
  date,
  number,
} from "../components";
import { duration } from "./RoverHistory";
import { stepPath } from "./step";

const H = 100,
  PAD = 6;
const format = (value, digits) =>
  Number(value).toLocaleString(getLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

function Chart({ title, hint, id, data, digits, max, hover, setHover }) {
  const box = useRef(null);
  const { points, step, since, until } = data;
  const values = points.map((p) => p[id]).filter((v) => v != null);
  if (!values.length) return null;
  const top = max || Math.max(...values) * 1.35 || 1,
    span = Math.max(1, until - since);
  const x = (ts) =>
      Math.round(Math.min(1, Math.max(0, (ts - since) / span)) * 10000) / 10,
    y = (v) => Math.round((H - PAD - (v / top) * (H - 2 * PAD)) * 100) / 100;
  const nearest = (event) => {
    const area = box.current.getBoundingClientRect();
    const ts = since + ((event.clientX - area.left) / area.width) * span;
    let best = 0;
    points.forEach((p, i) => {
      if (
        Math.abs(p.ts + step / 2 - ts) <
        Math.abs(points[best].ts + step / 2 - ts)
      )
        best = i;
    });
    setHover(best);
  };
  const current = hover == null ? null : points[hover];
  const at = current ? x(current.ts + step / 2) / 10 : 0;
  return (
    <Box sx={{ mb: 3.5 }}>
      <Stack direction="row" justifyContent="space-between" spacing={2}>
        <Typography component="h2" sx={{ fontWeight: 650 }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {hint}
        </Typography>
      </Stack>
      <Box
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuenow={hover ?? points.length - 1}
        aria-valuetext={
          current
            ? `${date(current.ts)}: ${current[id] == null ? "—" : format(current[id], digits)}`
            : hint
        }
        onPointerMove={nearest}
        onPointerDown={nearest}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!move) return;
          e.preventDefault();
          setHover(
            Math.min(
              points.length - 1,
              Math.max(0, (hover ?? points.length) + move),
            ),
          );
        }}
        sx={{ position: "relative", height: 110, mt: 1, touchAction: "pan-y" }}
      >
        <Box
          component="svg"
          aria-hidden="true"
          viewBox={`0 0 1000 ${H}`}
          preserveAspectRatio="none"
          sx={{ width: 1, height: 1, display: "block", color: "primary.main" }}
        >
          {[PAD, H / 2, H - PAD].map((v) => (
            <Box
              component="line"
              key={v}
              x1="0"
              x2="1000"
              y1={v}
              y2={v}
              vectorEffect="non-scaling-stroke"
              sx={{ stroke: (th) => th.palette.divider }}
            />
          ))}
          <path
            d={stepPath(points, id, step, x, y)}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </Box>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ position: "absolute", top: 9, left: 4 }}
        >
          {format(top, max ? 0 : digits)}
        </Typography>
        {current && (
          <>
            <Box
              sx={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${at}%`,
                borderLeft: 1,
                borderColor: "text.secondary",
                pointerEvents: "none",
              }}
            />
            <Box
              sx={{
                position: "absolute",
                top: 6,
                ...(at > 60
                  ? { right: `calc(${100 - at}% + 8px)` }
                  : { left: `calc(${at}% + 8px)` }),
                px: 1.25,
                py: 0.5,
                border: 1,
                borderColor: "divider",
                borderRadius: 1.5,
                bgcolor: "background.default",
                pointerEvents: "none",
                whiteSpace: "nowrap",
              }}
            >
              <Typography sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                {current[id] == null ? "—" : format(current[id], digits)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {date(current.ts)}
              </Typography>
            </Box>
          </>
        )}
      </Box>
      <Stack direction="row" justifyContent="space-between">
        {[since, until].map((ts) => (
          <Typography key={ts} variant="caption" color="text.secondary">
            {date(ts)}
          </Typography>
        ))}
      </Stack>
    </Box>
  );
}

export function Quality({ id }) {
  const [hours, setHours] = useState(24),
    [hover, setHover] = useState(null);
  const resource = useResource(
    `/api/base_stations/${id}/quality?hours=${hours}`,
    60000,
  );
  const data = resource.data,
    points = data?.points || [];
  const lowest = points
    .map((p) => p.satellites)
    .filter((v) => v != null)
    .reduce((a, b) => (a == null ? b : Math.min(a, b)), null);
  const shared = { data, hover: points[hover] ? hover : null, setHover };
  return (
    <>
      <Stack
        direction="row"
        spacing={2}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
        sx={{ mb: 2.5 }}
      >
        <TextField
          select
          label={t("Period")}
          value={hours}
          onChange={(e) => {
            setHover(null);
            setHours(e.target.value);
          }}
          sx={{ minWidth: 160 }}
        >
          {[1, 7, 30, 90].map((d) => (
            <MenuItem key={d} value={d * 24}>
              {t("{0} d", [d])}
            </MenuItem>
          ))}
        </TextField>
        <Button href={`/api/base_stations/${id}/quality/export?hours=${hours}`}>
          {t("Export CSV")}
        </Button>
      </Stack>
      <ResourceState resource={resource} />
      {data && !points.length && (
        <Alert severity="info">
          {t(
            "Nothing has been recorded for this period yet. The first point appears within ten minutes.",
          )}
        </Alert>
      )}
      {points.length > 0 && (
        <Box sx={{ opacity: resource.loading ? 0.6 : 1 }}>
          <GridBox columns={4}>
            <Metric
              label={t("Time with corrections")}
              value={`${format(data.availability, 1)} %`}
              caption={t("While the caster was running")}
            />
            <Metric label={t("Breaks")} value={number(data.break_count)} />
            <Metric
              label={t("Fewest satellites")}
              value={lowest == null ? "—" : number(lowest)}
            />
            <Metric
              label={t("Watched")}
              value={duration(data.observed_seconds)}
            />
          </GridBox>
          <Panel sx={{ mt: 3 }}>
            <Chart
              {...shared}
              id="availability"
              title={t("Time with corrections, %")}
              hint={t("higher is better")}
              digits={1}
              max={100}
            />
            <Chart
              {...shared}
              id="satellites"
              title={t("Satellites in use")}
              hint={t("lowest per step")}
              digits={0}
            />
            <Chart
              {...shared}
              id="hdop"
              title={t("HDOP")}
              hint={t("worst per step, lower is better")}
              digits={1}
            />
            <Chart
              {...shared}
              id="offset_m"
              title={t("Distance from the configured point, m")}
              hint={t("largest per step")}
              digits={2}
            />
            {points.every((p) => p.satellites == null) && (
              <Typography variant="body2" color="text.secondary">
                {t(
                  "The receiver does not report satellites and position. They appear when its output format is BOTH.",
                )}
              </Typography>
            )}
          </Panel>
          <Panel title={t("Breaks in corrections")} sx={{ mt: 3 }}>
            <DataTable
              rows={data.breaks.map((b) => ({ ...b, id: b.start + b.kind }))}
              empty={t("There were no breaks longer than a minute.")}
              columns={[
                {
                  key: "start",
                  label: t("Session start"),
                  render: (b) => date(b.start),
                },
                {
                  key: "end",
                  label: t("Session end"),
                  render: (b) => date(b.end),
                },
                {
                  key: "seconds",
                  label: t("Without corrections"),
                  render: (b) => duration(b.seconds),
                },
                {
                  key: "kind",
                  label: t("Reason"),
                  render: (b) =>
                    b.kind === "caster"
                      ? t("The caster was not running")
                      : t("The station sent no corrections"),
                },
              ]}
            />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {t("Times are accurate to five minutes.")}
            </Typography>
          </Panel>
        </Box>
      )}
    </>
  );
}
