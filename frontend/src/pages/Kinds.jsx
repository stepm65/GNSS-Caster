import React from "react";
import { MenuItem, TextField } from "@mui/material";
import { getLocale, t } from "../i18n";
import { useResource } from "../hooks";

const NONE = { lines: [], points: [] };

/** What lines and points can be: the caster keeps one list for the plan, files and Telegram. */
export function useKinds() {
  const { data } = useResource("/api/rovers/kinds", 0);
  return data || NONE;
}

export const kindName = (list, key) => {
  const item = list.find((i) => i.key === key);
  return item ? item[getLocale().startsWith("ru") ? "ru" : "en"] : "";
};

export function KindSelect({ list, value, empty, label, onChange, ...more }) {
  return (
    <TextField
      select
      size="small"
      label={label}
      value={list.some((i) => i.key === value) ? value : ""}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{
        select: { displayEmpty: true },
        inputLabel: { shrink: true },
      }}
      {...more}
    >
      <MenuItem value="">{t(empty)}</MenuItem>
      {list.map((i) => (
        <MenuItem key={i.key} value={i.key}>
          {kindName(list, i.key)}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** The sign of a point, drawn as on paper; `size` is pixels in its millimetre. */
export function Sign({ kind, x, y, tone, halo, size = 6 }) {
  return (
    <g transform={`translate(${x} ${y})`} data-kind={kind.key}>
      {[true, false].flatMap((under) =>
        kind.sign.map(([shape, a, b, c, d], i) => {
          const pen = {
            stroke: under ? halo : tone,
            strokeWidth: under ? 4.5 : 1.7,
            strokeLinecap: "round",
          };
          return shape === "line" ? (
            <line
              key={`${under}${i}`}
              x1={a * size}
              y1={-b * size}
              x2={c * size}
              y2={-d * size}
              {...pen}
            />
          ) : (
            <circle
              key={`${under}${i}`}
              cx={a * size}
              cy={-b * size}
              r={c * size + (kind.letter ? 2 : 0)}
              fill={under ? halo : shape === "dot" ? tone : "none"}
              {...pen}
            />
          );
        }),
      )}
      {kind.letter && (
        <text
          textAnchor="middle"
          y="4"
          fontSize="11"
          fontWeight="700"
          fill={tone}
        >
          {kind.letter}
        </text>
      )}
    </g>
  );
}
