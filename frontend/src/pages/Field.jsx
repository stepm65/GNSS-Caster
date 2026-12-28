import { t, getLocale, serverMessage } from "../i18n";
import React, { useContext, useEffect, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { Session } from "../session";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import {
  Confirm,
  DataTable,
  Empty,
  Fields,
  FormDialog,
  GridBox,
  Metric,
  Notice,
  Panel,
  ResourceState,
  Status,
  date,
  number,
} from "../components";
import { plan } from "../plan";

const solutions = {
  0: "No solution",
  1: "Autonomous",
  2: "Differential",
  4: "Fixed",
  5: "Float",
  6: "Dead reckoning",
};
const problems = {
  offline: "The rover is not connected.",
  no_position:
    "The rover receives corrections but does not send its position. In the phone app load the list of base stations again and choose the station, and if there is such a setting, turn on sending of NMEA GGA to the caster.",
  no_solution:
    "The receiver has no position yet. Check the antenna and sky view.",
  coarse:
    "The app sends coordinates too coarsely for points: at least five digits after the decimal point of minutes are needed.",
  not_fixed: "There is no fixed solution yet, so points are not recorded.",
  old_corrections:
    "Corrections reach the rover too late, so points are not recorded. Check the mobile connection.",
  rare: "The position comes rarely, so a point needs a longer stop: at least three readings.",
};
const metres = (value, digits = 3) =>
  value == null
    ? "—"
    : new Intl.NumberFormat(getLocale(), {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(value);
const far = (value) =>
  value == null
    ? "—"
    : value < 1000
      ? t("{0} m", [metres(value, 0)])
      : t("{0} km", [metres(value / 1000, 2)]);

const recording = [
  {
    key: "record",
    type: "boolean",
    label: "Record points of this rover",
    wide: true,
  },
  {
    key: "pole",
    type: "number",
    label: "Pole height (m)",
    min: 0,
    max: 10,
    help: "From the ground to the point the receiver refers its height to. Subtracted from the height.",
  },
  {
    key: "hold",
    type: "number",
    label: "Stand still for (seconds)",
    min: 2,
    max: 600,
  },
  {
    key: "spread",
    type: "number",
    label: "Counts as standing within (m)",
    min: 0.01,
    max: 0.5,
    help: "Larger if the pole is held by hand.",
  },
  {
    key: "track",
    type: "boolean",
    label: "Keep the track for 90 days",
  },
];

export function RoversNow() {
  const { canEdit } = useContext(Session),
    resource = useResource("/api/rovers/live", 3000),
    [edit, setEdit] = useState(null);
  const items = resource.data?.items || [];
  return (
    <>
      <ResourceState resource={resource} />
      {resource.data && !items.length && (
        <Empty
          title="No rovers yet"
          text="Add a rover on the access tab first."
        />
      )}
      <Stack spacing={3}>
        {items.map((r) => {
          const fix = r.fresh && r.fix?.quality ? r.fix : null;
          return (
            <Panel
              key={r.rover_id}
              title={r.rover}
              caption={
                r.online
                  ? [r.mountpoint, r.base].filter(Boolean).join(" · ")
                  : t("Not connected")
              }
              action={
                canEdit && (
                  <Button onClick={() => setEdit(r)}>
                    {t("Recording of points")}
                  </Button>
                )
              }
            >
              <Stack
                direction="row"
                useFlexGap
                flexWrap="wrap"
                spacing={1}
                sx={{ mb: 2 }}
              >
                <Status value={r.online ? "connected" : "disconnected"} />
                {fix && (
                  <Status
                    value={
                      fix.quality === 4
                        ? "active"
                        : fix.quality === 5
                          ? "warning"
                          : "error"
                    }
                    text={solutions[fix.quality] || "Other solution"}
                  />
                )}
                {r.settings.record && (
                  <Status
                    value={r.standing?.point ? "active" : "info"}
                    text={
                      r.standing?.point
                        ? t("Point recorded, averaging: {0}", [
                            r.standing.readings,
                          ])
                        : r.standing
                          ? t("Standing for {0} s", [r.standing.seconds])
                          : t("Recording is on")
                    }
                  />
                )}
              </Stack>
              {r.online && r.problem && (
                <Alert
                  severity={r.problem === "no_position" ? "info" : "warning"}
                  sx={{ mb: 2 }}
                >
                  {t(problems[r.problem])}
                </Alert>
              )}
              {fix ? (
                <>
                  <GridBox columns={4}>
                    <Metric
                      label={t("Satellites")}
                      value={fix.satellites ?? "—"}
                      caption={fix.hdop != null ? `HDOP ${fix.hdop}` : ""}
                    />
                    <Metric
                      label={t("Age of corrections")}
                      value={
                        fix.age == null ? "—" : t("{0} s", [metres(fix.age, 1)])
                      }
                    />
                    <Metric
                      label={t("To the base")}
                      value={far(r.distance)}
                      caption={r.base}
                    />
                    <Metric
                      label={t("Position comes every")}
                      value={
                        r.interval ? t("{0} s", [metres(r.interval, 1)]) : "—"
                      }
                      caption={t("{0} digits in minutes", [fix.decimals])}
                    />
                  </GridBox>
                  <Typography
                    variant="body2"
                    sx={{ mt: 2, fontFamily: "monospace" }}
                  >
                    {r.x != null
                      ? `${resource.data.system}: X ${metres(r.x)}  Y ${metres(r.y)}  H ${metres(r.h)}`
                      : `${fix.lat.toFixed(8)}, ${fix.lon.toFixed(8)}, ${metres(fix.alt)}`}
                  </Typography>
                </>
              ) : (
                r.received_at > 0 && (
                  <Typography variant="body2" color="text.secondary">
                    {t("Last position: {0}", [date(r.received_at)])}
                  </Typography>
                )
              )}
            </Panel>
          );
        })}
      </Stack>
      {edit && (
        <FormDialog
          title={t("Recording of points: {0}", [edit.rover])}
          schema={recording}
          initial={edit.settings}
          onClose={() => setEdit(null)}
          onSubmit={async (value) => {
            await api(`/api/rovers/${edit.rover_id}/recording`, {
              method: "POST",
              body: value,
            });
            resource.refresh();
          }}
        />
      )}
    </>
  );
}

function Plan({ points, track, bases }) {
  const drawing = plan(points, track, bases);
  if (!drawing) return null;
  const { width, height, scale } = drawing;
  return (
    <Box sx={{ mb: 3 }}>
      <Box
        component="svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={t("Plan of points, north is up")}
        sx={{
          width: 1,
          maxHeight: 460,
          borderRadius: 2,
          bgcolor: "action.hover",
          color: "text.primary",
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
        {drawing.points.map((p) => (
          <g key={p.id}>
            <title>{[p.name, p.code].filter(Boolean).join(" · ")}</title>
            <circle cx={p.x} cy={p.y} r="4" fill="#ffb74d" stroke="#5d3a00" />
            {drawing.labels && (
              <text x={p.x + 7} y={p.y - 6} fontSize="12" fill="currentColor">
                {p.name}
              </text>
            )}
          </g>
        ))}
        <g stroke="currentColor" strokeWidth="2" fill="none">
          <path d={`M16 ${height - 22} v6 h${scale.pixels} v-6`} />
        </g>
        <text x={16} y={height - 28} fontSize="12" fill="currentColor">
          {far(scale.metres)}
        </text>
      </Box>
      {drawing.far.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t("Outside the plan, too far away: {0}", [drawing.far.join(", ")])}
        </Typography>
      )}
    </Box>
  );
}

const point = [
  { key: "name", label: "Point name", required: true, maxLength: 40 },
  { key: "code", label: "Code or note", maxLength: 80 },
  {
    key: "pole",
    type: "number",
    label: "Pole height (m)",
    min: 0,
    max: 10,
  },
];
const formats = [
  ["csv", "CSV"],
  ["txt", "TXT for CAD"],
  ["kml", "KML"],
  ["geojson", "GeoJSON"],
];
export function Points({ rovers = [] }) {
  const { canEdit } = useContext(Session),
    action = useAction();
  const [days, setDays] = useState(7),
    [rover, setRover] = useState(""),
    [picked, setPicked] = useState([]),
    [edit, setEdit] = useState(null),
    [confirm, setConfirm] = useState(false);
  const query = `days=${days}${rover ? `&rover_id=${rover}` : ""}`,
    resource = useResource(`/api/rovers/points?${query}`, 15000),
    track = useResource(
      rover
        ? `/api/rovers/${rover}/track?days=${Math.min(days || 90, 90)}`
        : null,
      60000,
    );
  const data = resource.data,
    rows = data?.items || [],
    flat = rows.some((r) => r.x != null) || (data && data.system !== "WGS84"),
    selected = picked.filter((id) => rows.some((r) => r.id === id)),
    all = rows.length > 0 && selected.length === rows.length;
  return (
    <Stack spacing={3}>
      <Panel
        title={t("Points")}
        caption={
          data ? t("Coordinate system: {0}", [t(data.system)]) : undefined
        }
      >
        <Stack
          direction="row"
          useFlexGap
          flexWrap="wrap"
          spacing={2}
          alignItems="center"
          sx={{ mb: 2 }}
        >
          <TextField
            select
            size="small"
            label={t("Period")}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            sx={{ minWidth: 150 }}
          >
            {[
              [1, t("{0} d", [1])],
              [7, t("{0} d", [7])],
              [30, t("{0} d", [30])],
              [365, t("{0} d", [365])],
              [0, t("All the time")],
            ].map(([value, name]) => (
              <MenuItem key={value} value={value}>
                {name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label={t("Rover")}
            value={rover}
            onChange={(e) => setRover(e.target.value)}
            sx={{ minWidth: 190 }}
          >
            <MenuItem value="">{t("All rovers")}</MenuItem>
            {rovers.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.username}
              </MenuItem>
            ))}
          </TextField>
          {rows.length > 0 &&
            formats
              .filter(([key]) => key !== "txt" || flat)
              .map(([key, name]) => (
                <Button
                  key={key}
                  size="small"
                  href={`/api/rovers/points/export?${query}&format=${key}`}
                >
                  {t(name)}
                </Button>
              ))}
          {selected.length > 0 && (
            <Button size="small" color="error" onClick={() => setConfirm(true)}>
              {t("Delete selected ({0})", [selected.length])}
            </Button>
          )}
        </Stack>
        <ResourceState resource={resource} />
        <Notice value={action.notice} />
        {data?.truncated && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t(
              "The latest {0} of {1} points are shown. A file contains all of them.",
              [number(rows.length), number(data.total)],
            )}
          </Alert>
        )}
        <Plan
          points={rows}
          track={track.data?.items || []}
          bases={track.data?.bases || []}
        />
        {canEdit && rows.length > 1 && (
          <Button
            size="small"
            onClick={() => setPicked(all ? [] : rows.map((r) => r.id))}
          >
            {all ? t("Clear the selection") : t("Select all")}
          </Button>
        )}
        <DataTable
          rows={rows}
          empty="No points yet. Turn recording on for a rover on the “Now” tab and stand still on a mark."
          columns={[
            ...(canEdit
              ? [
                  {
                    key: "select",
                    label: "Select",
                    sx: { width: 48 },
                    render: (r) => (
                      <Checkbox
                        size="small"
                        checked={selected.includes(r.id)}
                        slotProps={{
                          input: { "aria-label": t("Select {0}", [r.name]) },
                        }}
                        onChange={(e) =>
                          setPicked(
                            e.target.checked
                              ? [...selected, r.id]
                              : selected.filter((x) => x !== r.id),
                          )
                        }
                      />
                    ),
                  },
                ]
              : []),
            { key: "name", label: "Point" },
            {
              key: "code",
              label: "Code",
              render: (r) => r.code || "—",
            },
            {
              key: "x",
              label: flat ? "X (north)" : "Latitude",
              render: (r) => (flat ? metres(r.x) : r.lat.toFixed(8)),
            },
            {
              key: "y",
              label: flat ? "Y (east)" : "Longitude",
              render: (r) => (flat ? metres(r.y) : r.lon.toFixed(8)),
            },
            { key: "h", label: "H (m)", render: (r) => metres(r.h) },
            {
              key: "spread",
              label: "Spread in plan / height (readings)",
              render: (r) =>
                t("{0} / {1} mm ({2})", [
                  number(Math.round(r.spread * 1000)),
                  r.spread_h == null
                    ? "—"
                    : number(Math.round(r.spread_h * 1000)),
                  number(r.readings),
                ]),
            },
            {
              key: "distance",
              label: "To the base",
              render: (r) => far(r.distance),
            },
            ...(rover ? [] : [{ key: "rover", label: "Rover" }]),
            { key: "started", label: "Time", render: (r) => date(r.started) },
          ]}
          actions={
            canEdit
              ? (r) => (
                  <Button size="small" onClick={() => setEdit(r)}>
                    {t("Edit")}
                  </Button>
                )
              : undefined
          }
        />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          {t(
            "Points and tracks are kept in the caster's backups. The spread shows how well the readings agree, not how close they are to the true place. The height is above sea level by the model of the receiver, until it is tied to a known mark.",
          )}
        </Typography>
      </Panel>
      <Coordinates points={rows} onSaved={resource.refresh} />
      {edit && (
        <FormDialog
          title={t("Point {0}", [edit.name])}
          schema={point}
          initial={{ name: edit.name, code: edit.code, pole: edit.pole }}
          onClose={() => setEdit(null)}
          onSubmit={async (value) => {
            await api(`/api/rovers/points/${edit.id}/update`, {
              method: "POST",
              body: value,
            });
            resource.refresh();
          }}
        />
      )}
      {confirm && (
        <Confirm
          title="Delete the selected points?"
          description="They cannot be restored. Export them first if they may be needed."
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            const result = await api("/api/rovers/points/delete", {
              method: "POST",
              body: { ids: selected },
            });
            setPicked([]);
            resource.refresh();
            action.setNotice({ severity: "info", text: result.message });
            return result;
          }}
        />
      )}
    </Stack>
  );
}

function Coordinates({ points, onSaved }) {
  const { canEdit } = useContext(Session),
    resource = useResource("/api/rovers/coordinates", 0),
    action = useAction();
  const [value, setValue] = useState(null),
    [known, setKnown] = useState({ mark: "", x: "", y: "", h: "" });
  const data = resource.data,
    saved = data?.config;
  useEffect(() => {
    if (!data) return;
    setValue(data.config);
    setKnown((old) => ({
      ...old,
      mark: old.mark || (data.bases[0] ? `base_id:${data.bases[0].id}` : ""),
    }));
  }, [data]);
  if (!value) return <ResourceState resource={resource} />;
  const plane = value.system !== "wgs84",
    same = value.system === saved.system,
    shifted = same && (saved.dx || saved.dy || saved.dh);
  const system = data.systems.find((s) => s.id === value.system),
    label = ({ id, name, region }) =>
      id === "custom"
        ? t("Another zone, Krasovsky ellipsoid")
        : region
          ? `${name} — ${region}`
          : name,
    // Zones reach at most 3 degrees from the axis; a little more is still in use.
    away =
      system.lon0 != null &&
      data.bases
        .map(({ lat, lon }) => {
          const degrees = Math.abs(((lon - system.lon0 + 540) % 360) - 180);
          return degrees > 4
            ? degrees * 111.3 * Math.cos((lat * Math.PI) / 180)
            : 0;
        })
        .find(Boolean);
  const save = (body) =>
    action.run(
      () => api("/api/rovers/coordinates", { method: "POST", body }),
      () => {
        resource.refresh();
        onSaved();
      },
    );
  return (
    <Panel
      title={t("Coordinate system")}
      caption={t(
        "Points are stored as the receiver gives them, in WGS84, and are converted when shown. The system can be changed at any time.",
      )}
    >
      <Notice value={action.notice} />
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          save(same ? value : { ...value, marks: null, dx: 0, dy: 0, dh: 0 });
        }}
      >
        <Autocomplete
          disableClearable
          disabled={!canEdit || action.busy}
          options={data.systems}
          value={system}
          getOptionLabel={label}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          onChange={(_, option) => setValue({ ...value, system: option.id })}
          noOptionsText={t("Nothing found")}
          renderInput={(input) => (
            <TextField
              {...input}
              label={t("System")}
              helperText={t("Type the number or the name of the region.")}
            />
          )}
          sx={{ mb: value.system === "custom" ? 2 : 0, maxWidth: 640 }}
        />
        <Fields
          disabled={!canEdit || action.busy}
          value={value}
          onChange={setValue}
          schema={
            value.system === "custom"
              ? [
                  { key: "name", label: "Name", maxLength: 40 },
                  {
                    key: "lon0",
                    label: "Central meridian (degrees)",
                    type: "number",
                    required: true,
                  },
                  {
                    key: "x0",
                    label: "Shift to the north (m)",
                    type: "number",
                  },
                  { key: "y0", label: "Shift to the east (m)", type: "number" },
                ]
              : []
          }
        />
        {away && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {t(
              "The axis of this zone is {0} km away from the base station. Check the region and the number of the zone.",
              [number(Math.round(away))],
            )}
          </Alert>
        )}
        {canEdit && (
          <Button
            type="submit"
            variant="contained"
            disabled={action.busy}
            sx={{ mt: 2 }}
          >
            {t("Save")}
          </Button>
        )}
      </Box>
      {plane && same && data.bases.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="h6">{t("Tie to a known mark")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t(
              "Published parameters of local systems give an error of a metre or more. Measure a mark with known coordinates with the rover, choose it here and enter its true coordinates: the caster finds the shift and applies it to every point. The base antenna can serve as the mark too. Then check a second known mark: a shift alone may not be enough far away. After changing the coordinates of the base, tie again.",
            )}
          </Typography>
          <DataTable
            rows={data.bases}
            columns={[
              { key: "name", label: "Base station" },
              { key: "x", label: "X (north)", render: (r) => metres(r.x) },
              { key: "y", label: "Y (east)", render: (r) => metres(r.y) },
              { key: "h", label: "H (m)", render: (r) => metres(r.h) },
            ]}
          />
          {!!shifted && (
            <Alert severity="success" sx={{ my: 2 }}>
              {t("Tied. Shift: X {0}, Y {1}, H {2} m", [
                metres(saved.dx),
                metres(saved.dy),
                metres(saved.dh),
              ])}
            </Alert>
          )}
          {canEdit && (
            <Box
              component="form"
              sx={{ mt: 2 }}
              onSubmit={(e) => {
                e.preventDefault();
                const { mark, ...truth } = known,
                  [kind, id] = mark.split(":");
                save({ ...value, known: { ...truth, [kind]: Number(id) } });
              }}
            >
              <Fields
                value={known}
                onChange={setKnown}
                disabled={action.busy}
                schema={[
                  {
                    key: "mark",
                    label: "Known mark",
                    help: known.mark.startsWith("point_id")
                      ? "Enter the height of the ground at this mark."
                      : "If the base and the rover stand on poles of equal height, enter the height of the ground under the base and set the pole height of the rover to 0.",
                    options: [
                      ...data.bases.map((b) => ({
                        value: `base_id:${b.id}`,
                        label: t("Base station {0}", [b.name]),
                        literal: true,
                      })),
                      ...points.map((p) => ({
                        value: `point_id:${p.id}`,
                        label: t("Measured point {0}", [
                          [p.name, p.code, date(p.started)]
                            .filter(Boolean)
                            .join(" · "),
                        ]),
                        literal: true,
                      })),
                    ],
                  },
                  { key: "x", label: "True X (north)", required: true },
                  { key: "y", label: "True Y (east)", required: true },
                  { key: "h", label: "True H (m)", required: true },
                ]}
              />
              <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
                <Button type="submit" variant="outlined" disabled={action.busy}>
                  {t("Tie")}
                </Button>
                {!!shifted && (
                  <Button
                    disabled={action.busy}
                    onClick={() => save({ ...value, dx: 0, dy: 0, dh: 0 })}
                  >
                    {t("Remove the shift")}
                  </Button>
                )}
              </Stack>
            </Box>
          )}
          <Marks data={data} value={value} canEdit={canEdit} onSave={save} />
        </Box>
      )}
    </Panel>
  );
}

// Field programs on Russian Windows and Android may save names in cp1251.
async function readText(file) {
  const bytes = await file.slice(0, 200000).arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1251").decode(bytes);
  }
}

const offset = (v) => (v == null ? "—" : metres(v));
const worst = (rows) =>
  rows.reduce(
    (most, m) => [
      Math.max(most[0], Math.hypot(m.dx, m.dy)),
      Math.max(most[1], Math.abs(m.dh)),
    ],
    [0, 0],
  );

function Marks({ data, value, canEdit, onSave }) {
  const action = useAction();
  const [text, setText] = useState(""),
    [draft, setDraft] = useState(null);
  const { marks: _marks, fit: _fit, ...plain } = value;
  const check = (body) =>
    action.run(
      () =>
        api("/api/rovers/coordinates", {
          method: "POST",
          body: { ...plain, ...body, check: true },
        }),
      setDraft,
    );
  const shown = draft || data,
    rows = shown.marks || [],
    used = rows.filter((m) => m.used),
    [flat, height] = worst(used),
    ellipsoid = !!shown.config.ellipsoid;
  const again = (more) =>
    check({
      ellipsoid,
      marks: rows.map(({ dx: _x, dy: _y, dh: _h, ...m }) => m),
      ...more,
    });
  return (
    <Box sx={{ mt: 4 }}>
      <Typography variant="h6">{t("Tie to several marks")}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "More accurate than one mark: the caster also finds the rotation and the slope of heights. Paste the localization list of the field app or type it. A line is a name, latitude, longitude, height by the receiver, then true X, Y and height, separated by semicolons.",
        )}
      </Typography>
      {action.notice?.severity === "error" && <Notice value={action.notice} />}
      {canEdit && (
        <Stack spacing={2} alignItems="flex-start">
          <TextField
            label={t("List of marks")}
            placeholder="A1;55.50000000;80.50000000;120.000;540059.325;3235295.237;122.000"
            value={text}
            onChange={(e) => setText(e.target.value)}
            multiline
            minRows={3}
            maxRows={12}
            fullWidth
            disabled={action.busy}
          />
          <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap">
            <Button component="label" disabled={action.busy}>
              {t("Open a file")}
              <input
                hidden
                type="file"
                onChange={async (e) => {
                  const file = e.target.files[0];
                  e.target.value = "";
                  if (file) setText(await readText(file));
                }}
              />
            </Button>
            <Button
              variant="outlined"
              disabled={action.busy || !text.trim()}
              onClick={() => check({ marks_text: text })}
            >
              {t("Calculate")}
            </Button>
          </Stack>
        </Stack>
      )}
      {rows.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Alert severity={draft ? "info" : "success"} sx={{ mb: 2 }}>
            {t(
              draft
                ? "Not saved yet. Marks: {0}. Largest error: {1} m in plan, {2} m in height."
                : "Tied. Marks: {0}. Largest error: {1} m in plan, {2} m in height.",
              [number(used.length), metres(flat), metres(height)],
            )}
          </Alert>
          {used.length < 3 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {t(
                "At least three marks are needed to find the rotation. Now only the shift is used.",
              )}
            </Alert>
          )}
          <DataTable
            rows={rows.map((m) => ({ ...m, id: m.name }))}
            pageSize={20}
            columns={[
              { key: "name", label: "Mark" },
              { key: "dx", label: "Error X (m)", render: (m) => offset(m.dx) },
              { key: "dy", label: "Error Y (m)", render: (m) => offset(m.dy) },
              { key: "dh", label: "Error H (m)", render: (m) => offset(m.dh) },
              {
                key: "used",
                label: "Use",
                render: (m) => (
                  <Checkbox
                    size="small"
                    checked={m.used}
                    disabled={!canEdit || action.busy}
                    slotProps={{
                      input: { "aria-label": t("Use {0}", [m.name]) },
                    }}
                    onChange={(e) =>
                      again({
                        marks: rows.map(({ dx: _x, dy: _y, dh: _h, ...r }) =>
                          r.name === m.name
                            ? { ...r, used: e.target.checked }
                            : r,
                        ),
                      })
                    }
                  />
                ),
              },
            ]}
          />
          <Stack direction="row" alignItems="center" sx={{ mt: 1 }}>
            <Checkbox
              checked={ellipsoid}
              disabled={!canEdit || action.busy}
              slotProps={{
                input: {
                  "aria-label": t(
                    "Heights by the receiver in the list are above the ellipsoid",
                  ),
                },
              }}
              onChange={(e) => again({ ellipsoid: e.target.checked })}
            />
            <Typography variant="body2">
              {t("Heights by the receiver in the list are above the ellipsoid")}
              {". "}
              {t(
                "Turn on only if the check below shows a height error of tens of metres.",
              )}
            </Typography>
          </Stack>
          {canEdit && (
            <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
              {draft ? (
                <>
                  <Button
                    variant="contained"
                    disabled={action.busy}
                    onClick={() => {
                      onSave(draft.config);
                      setDraft(null);
                      setText("");
                    }}
                  >
                    {t("Use this tie")}
                  </Button>
                  <Button onClick={() => setDraft(null)}>{t("Cancel")}</Button>
                </>
              ) : (
                <Button
                  disabled={action.busy}
                  onClick={() => onSave({ ...plain, dx: 0, dy: 0, dh: 0 })}
                >
                  {t("Remove the tie")}
                </Button>
              )}
            </Stack>
          )}
          {!draft && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="subtitle1">
                {t("Check by the rover")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t(
                  "Stand on any mark of the list: the difference from its true coordinates appears here by itself. It shows whether the base still stands on the same coordinates.",
                )}
              </Typography>
              {data.visits?.length > 0 && (
                <DataTable
                  rows={data.visits.map((v) => ({ ...v, id: v.name }))}
                  columns={[
                    { key: "name", label: "Mark" },
                    { key: "point", label: "Point" },
                    {
                      key: "started",
                      label: "Time",
                      render: (v) => date(v.started),
                    },
                    {
                      key: "dx",
                      label: "Error X (m)",
                      render: (v) => offset(v.dx),
                    },
                    {
                      key: "dy",
                      label: "Error Y (m)",
                      render: (v) => offset(v.dy),
                    },
                    {
                      key: "dh",
                      label: "Error H (m)",
                      render: (v) => offset(v.dh),
                    },
                  ]}
                />
              )}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
