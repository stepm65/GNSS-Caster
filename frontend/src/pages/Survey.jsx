import React, { useDeferredValue, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { getLocale, t } from "../i18n";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import { DataTable, FormDialog, Notice, Panel, number } from "../components";
import { measure } from "../plan";
import { far, metres } from "./Field";
import { kindName } from "./Kinds";

const clock = (ts) =>
  new Date(ts * 1000).toLocaleTimeString(getLocale(), {
    hour: "2-digit",
    minute: "2-digit",
  });
const day = (ts) =>
  new Date(ts * 1000).toLocaleDateString(getLocale(), {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
/** A nameless object is told by its beginning. */
export const title = (item) =>
  item.name ||
  t("No name, {0}", [
    new Date(item.started * 1000).toLocaleString(getLocale(), {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }),
  ]);
const midnight = (back = 0) => {
  const now = new Date();
  return (
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - back) / 1000
  );
};
// The beginning of a day in the calendar of the viewer.
const date = (text, more = 0) => {
  const [y, m, d] = text.split("-").map(Number);
  return new Date(y, m - 1, d + more) / 1000;
};

/** Objects that fit the filter and those of them that are shown. */
export function useSurvey() {
  const [filter, setFilter] = useState({
      q: "",
      when: "all",
      from: "",
      to: "",
      rover: "",
    }),
    [picked, setPicked] = useState([]);
  const q = useDeferredValue(filter.q.trim());
  const since =
    filter.when === "today"
      ? midnight()
      : filter.when === "week"
        ? midnight(6)
        : filter.when === "dates" && filter.from
          ? date(filter.from)
          : 0;
  const until =
    filter.when === "dates" && filter.to ? date(filter.to, 1) : undefined;
  const query = new URLSearchParams(
    Object.entries({ q, since, until, rover_id: filter.rover }).filter(
      ([, value]) => value,
    ),
  );
  const resource = useResource(`/api/rovers/surveys?${query}`, 15000);
  const items = resource.data?.items || [];
  const chosen = items.filter((i) => picked.includes(i.id));
  // Until something is chosen the latest object is shown, also when it is new.
  const shown = chosen.length ? chosen : items.slice(0, 1);
  return {
    filter,
    setFilter,
    resource,
    items,
    shown,
    latest: !chosen.length,
    setPicked,
    refresh: resource.refresh,
  };
}

export function ObjectList({ survey, rovers, canEdit, sx, onChoose }) {
  const { filter, setFilter, items, shown, setPicked, refresh, resource } =
    survey;
  const [begin, setBegin] = useState(false);
  const change = (more) => setFilter({ ...filter, ...more });
  const isShown = (item) => shown.some((s) => s.id === item.id);
  let before = "";
  return (
    <Panel
      sx={sx}
      title={t("Objects")}
      action={
        canEdit && (
          <Button
            size="small"
            variant="outlined"
            onClick={() => setBegin(true)}
          >
            {t("New object")}
          </Button>
        )
      }
    >
      <TextField
        size="small"
        fullWidth
        label={t("Name, line or number of a point")}
        value={filter.q}
        onChange={(e) => change({ q: e.target.value })}
      />
      <Stack
        direction="row"
        useFlexGap
        flexWrap="wrap"
        spacing={1}
        sx={{ my: 1.5 }}
      >
        {[
          ["all", t("All")],
          ["today", t("Today")],
          ["week", t("Week")],
          ["dates", t("Dates")],
        ].map(([when, name]) => (
          <Chip
            key={when}
            label={name}
            clickable
            aria-pressed={filter.when === when}
            color={filter.when === when ? "primary" : "default"}
            onClick={() => change({ when })}
          />
        ))}
      </Stack>
      {filter.when === "dates" && (
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          {[
            ["from", t("From")],
            ["to", t("To")],
          ].map(([key, name]) => (
            <TextField
              key={key}
              type="date"
              size="small"
              fullWidth
              label={name}
              value={filter[key]}
              onChange={(e) => change({ [key]: e.target.value })}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          ))}
        </Stack>
      )}
      {rovers.length > 1 && (
        <TextField
          select
          size="small"
          fullWidth
          label={t("Rover")}
          value={filter.rover}
          onChange={(e) => change({ rover: e.target.value })}
          sx={{ mb: 1.5 }}
        >
          <MenuItem value="">{t("All rovers")}</MenuItem>
          {rovers.map((r) => (
            <MenuItem key={r.id} value={r.id}>
              {r.username}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Box
        component="ul"
        aria-label={t("Objects")}
        tabIndex={0}
        sx={{
          m: 0,
          p: 0,
          listStyle: "none",
          maxHeight: { xs: "40dvh", md: "calc(100dvh - 420px)" },
          minHeight: 120,
          overflowY: "auto",
        }}
      >
        {items.map((item) => {
          const header = day(item.started),
            first = header !== before;
          before = header;
          return (
            <Box component="li" key={item.id}>
              {first && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  component="div"
                  sx={{ mt: 1.5, mb: 0.5 }}
                >
                  {header}
                </Typography>
              )}
              <Stack
                direction="row"
                alignItems="center"
                sx={{
                  borderRadius: 2,
                  bgcolor: isShown(item) ? "action.selected" : undefined,
                }}
              >
                <Checkbox
                  size="small"
                  checked={isShown(item)}
                  slotProps={{
                    input: { "aria-label": t("Show {0}", [title(item)]) },
                  }}
                  onChange={(e) =>
                    setPicked(
                      e.target.checked
                        ? [...shown.map((s) => s.id), item.id]
                        : shown.map((s) => s.id).filter((id) => id !== item.id),
                    )
                  }
                />
                <Button
                  color="inherit"
                  onClick={() => {
                    setPicked([item.id]);
                    onChoose?.();
                  }}
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    display: "block",
                    textAlign: "left",
                    borderRadius: 2,
                    pl: 0.5,
                  }}
                >
                  <Box
                    sx={{
                      fontWeight: 650,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {title(item)}
                  </Box>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    component="div"
                  >
                    {[
                      `${clock(item.started)}–${clock(item.ended)}`,
                      t("points: {0}", [number(item.points)]),
                      item.distance == null
                        ? ""
                        : t("{0} to the base", [far(item.distance)]),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Typography>
                </Button>
              </Stack>
            </Box>
          );
        })}
      </Box>
      {resource.data && !items.length && (
        <Typography variant="body2" color="text.secondary">
          {t("Nothing found")}
        </Typography>
      )}
      {begin && (
        <FormDialog
          title={t("New object")}
          schema={[
            {
              key: "name",
              label: "Name of the object",
              maxLength: 60,
              help: "New points go to this object until another one begins, at any distance. Numbers begin from 1.",
            },
            {
              key: "rover_id",
              label: "Rover",
              options: [
                { value: "0", label: "All rovers" },
                ...rovers.map((r) => ({
                  value: String(r.id),
                  label: r.username,
                  literal: true,
                })),
              ],
            },
          ]}
          initial={{
            name: "",
            rover_id: rovers.length === 1 ? String(rovers[0].id) : "0",
          }}
          onClose={() => setBegin(false)}
          onSubmit={async (value) => {
            await api("/api/rovers/surveys", { method: "POST", body: value });
            setPicked([]);
            refresh();
          }}
        />
      )}
    </Panel>
  );
}

/** Rename one object or make one of several. */
export function ObjectActions({ survey, onChange }) {
  const { shown, setPicked } = survey,
    [form, setForm] = useState(false),
    action = useAction();
  if (!shown.length) return null;
  if (shown.length === 1)
    return (
      <>
        <Button size="small" onClick={() => setForm(true)}>
          {t("Rename")}
        </Button>
        {form && (
          <FormDialog
            title={title(shown[0])}
            schema={[
              { key: "name", label: "Name of the object", maxLength: 60 },
            ]}
            initial={{ name: shown[0].name }}
            onClose={() => setForm(false)}
            onSubmit={async (value) => {
              await api(`/api/rovers/surveys/${shown[0].id}/update`, {
                method: "POST",
                body: value,
              });
              onChange();
            }}
          />
        )}
      </>
    );
  const into = shown.at(-1);
  return (
    <>
      <Button
        size="small"
        disabled={action.busy}
        onClick={() =>
          action.run(
            () =>
              api(`/api/rovers/surveys/${into.id}/join`, {
                method: "POST",
                body: { ids: shown.slice(0, -1).map((s) => s.id) },
              }),
            () => {
              setPicked([into.id]);
              onChange();
            },
          )
        }
      >
        {t("Join into “{0}”", [title(into)])}
      </Button>
      {action.notice?.severity === "error" && <Notice value={action.notice} />}
    </>
  );
}

/** What to do with the points that are picked. */
export function Picked({ ids, onDone, onLine, onMove, children }) {
  return (
    <Alert
      severity="info"
      icon={false}
      sx={{ "& .MuiAlert-message": { width: 1 } }}
    >
      <Stack
        direction="row"
        useFlexGap
        flexWrap="wrap"
        spacing={1}
        alignItems="center"
      >
        <Typography variant="body2" sx={{ mr: 1 }}>
          {t("Selected points: {0}", [number(ids.length)])}
        </Typography>
        <Button size="small" variant="outlined" onClick={onLine}>
          {t("Join by a line")}
        </Button>
        <Button size="small" variant="outlined" onClick={onMove}>
          {t("Move to an object")}
        </Button>
        {children}
        <Button size="small" onClick={onDone}>
          {t("Clear the selection")}
        </Button>
      </Stack>
    </Alert>
  );
}

/** Points go to another object or to a new one. */
export function MoveForm({ items, onClose, onSubmit }) {
  return (
    <FormDialog
      title={t("Move to an object")}
      schema={[
        {
          key: "survey_id",
          label: "Object",
          options: [
            { value: "", label: "A new object" },
            ...items.map((i) => ({
              value: String(i.id),
              label: title(i),
              literal: true,
            })),
          ],
        },
        { key: "name", label: "Name of a new object", maxLength: 60 },
      ]}
      initial={{ survey_id: "", name: "" }}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

const DISTANCES = [0, 10, 20, 50, 100, 500, 100000];

/** What tells a drawn line among the hidden ones. */
export const lineKey = (line) =>
  line.drawn ? `#${line.survey_id}:${line.drawn}` : line.code;

/** Lines of one object: what is shown, joined and closed, their lengths. */
export function Lines({
  item,
  points,
  lines,
  hidden,
  kinds,
  onHide,
  canEdit,
  onChange,
}) {
  const action = useAction(),
    rules = item.lines;
  const save = (body) =>
    action.run(
      () =>
        api(`/api/rovers/surveys/${item.id}/update`, { method: "POST", body }),
      onChange,
    );
  const turn = (key, code, on) =>
    save({
      [key]: on
        ? [...rules[key], code]
        : rules[key].filter((other) => other !== code),
    });
  const codes = [...new Set(points.map((p) => p.code))].sort(
    (a, b) => !a - !b || a.localeCompare(b),
  );
  const byId = new Map(points.map((p) => [p.id, p]));
  const sum = (own) =>
    own
      .map((line) =>
        measure(
          line.ids.map((id) => byId.get(id)).filter(Boolean),
          line.closed,
        ),
      )
      .reduce(
        (a, b) => ({ length: a.length + b.length, area: a.area + b.area }),
        { length: 0, area: 0 },
      );
  const rows = [
    ...lines
      .filter((line) => line.drawn)
      .map((line) => ({
        id: lineKey(line),
        key: lineKey(line),
        code: line.code,
        kind: line.kind,
        drawn: true,
        points: line.ids.length,
        ...sum([line]),
      })),
    ...codes.map((code) => ({
      id: code || "-",
      key: code,
      code,
      kind: lines.find((line) => !line.drawn && line.code === code)?.kind,
      points: points.filter((p) => p.code === code).length,
      ...sum(lines.filter((line) => !line.drawn && line.code === code)),
    })),
  ];
  const box = (r, label, on, act, disabled) => (
    <Checkbox
      size="small"
      checked={on}
      disabled={disabled}
      slotProps={{
        input: { "aria-label": t(label, [r.code || t("Without a line")]) },
      }}
      onChange={(e) => act(e.target.checked)}
    />
  );
  const locked = !canEdit || action.busy;
  return (
    <Box sx={{ mb: 3 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>
        {t("Lines")}
      </Typography>
      {action.notice?.severity === "error" && <Notice value={action.notice} />}
      <DataTable
        rows={rows}
        columns={[
          {
            key: "code",
            label: "Line",
            render: (r) => r.code || t("Without a line"),
          },
          {
            key: "kind",
            label: "What it is",
            render: (r) => kindName(kinds, r.kind) || "—",
          },
          { key: "points", label: "Points", render: (r) => number(r.points) },
          {
            key: "show",
            label: "Show",
            render: (r) =>
              box(r, "Show {0}", !hidden.includes(r.key), (on) =>
                onHide(
                  on
                    ? hidden.filter((key) => key !== r.key)
                    : [...hidden, r.key],
                ),
              ),
          },
          {
            key: "join",
            label: "Join",
            render: (r) =>
              r.drawn ? (
                t("Drawn on the map")
              ) : r.code === "" ? (
                <TextField
                  select
                  size="small"
                  variant="standard"
                  value={DISTANCES.includes(rules.near) ? rules.near : 50}
                  disabled={locked}
                  slotProps={{
                    select: {
                      inputProps: {
                        "aria-label": t("Join points without a line"),
                      },
                    },
                  }}
                  onChange={(e) => save({ near: e.target.value })}
                >
                  {DISTANCES.map((near) => (
                    <MenuItem key={near} value={near}>
                      {near === 0
                        ? t("Do not join")
                        : near === 100000
                          ? t("In a row")
                          : t("If closer than {0} m", [number(near)])}
                    </MenuItem>
                  ))}
                </TextField>
              ) : (
                box(
                  r,
                  "Join {0}",
                  !rules.apart.includes(r.code),
                  (on) => turn("apart", r.code, !on),
                  locked,
                )
              ),
          },
          {
            key: "close",
            label: "Close the line",
            render: (r) =>
              !r.drawn &&
              box(
                r,
                "Close {0}",
                rules.closed.includes(r.code),
                (on) => turn("closed", r.code, on),
                locked,
              ),
          },
          {
            key: "length",
            label: "Length (m)",
            render: (r) => (r.length ? metres(r.length, 2) : "—"),
          },
          {
            key: "area",
            label: "Area (m²)",
            render: (r) => (r.area ? metres(r.area, 1) : "—"),
          },
          {
            key: "lead",
            label: "On the ground",
            render: (r) => {
              const line = lines.find((other) => lineKey(other) === r.key);
              return line && points[0]?.x != null ? (
                <Button
                  size="small"
                  href={`/stakeout?line=w${line.ids[0]}-${line.ids.at(-1)}`}
                  aria-label={t("Lead along the line {0}", [
                    r.code || t("Without a line"),
                  ])}
                >
                  {t("Lead")}
                </Button>
              ) : (
                "—"
              );
            },
          },
        ]}
      />
    </Box>
  );
}
