import React, { useContext, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { t } from "../i18n";
import { api } from "../api";
import { Session } from "../session";
import { useAction, useResource } from "../hooks";
import {
  Confirm,
  DataTable,
  Empty,
  Notice,
  PageTitle,
  Panel,
  ResourceState,
  number,
} from "../components";
import { aim, along, reach, side } from "../aim";
import { metres, solutions } from "./Field";

const NEAR = 0.02; // metres: on the spot
const cm = (value) =>
  value == null
    ? "—"
    : (value > 0 ? "+" : value < 0 ? "−" : "") +
      metres(Math.abs(value) * 100, 1);
const long = (value) =>
  value >= 1000
    ? t("{0} km", [metres(value / 1000, 2)])
    : t("{0} m", [metres(value, value >= 100 ? 0 : 2)]);

/** The rover around the target: north is up, the target stands in the middle. */
function Sight({ go, tone, line, rover }) {
  const size = reach(go.way),
    r = 88,
    x = 100 - (go.east / size) * r,
    y = 100 + (go.north / size) * r;
  // The line on the picture, whose middle is the place to go to.
  const path = line?.map(
    ([n, e]) =>
      `${100 + ((e - rover.y - go.east) / size) * r},${100 - ((n - rover.x - go.north) / size) * r}`,
  );
  return (
    <Box
      component="svg"
      viewBox="0 0 200 212"
      role="img"
      aria-label={t("The rover and the point, north is up")}
      sx={{ width: "100%", maxWidth: 330, display: "block", mx: "auto" }}
    >
      <g fill="none" stroke="currentColor" opacity=".35">
        <circle cx="100" cy="100" r={r} />
        <circle cx="100" cy="100" r={r / 2} strokeDasharray="3 3" />
        <path d="M100 6V194M6 100H194" strokeWidth=".6" />
      </g>
      <g fill="currentColor" fontSize="9" textAnchor="middle">
        <text x="100" y="9">
          {t("N")}
        </text>
        <text x="100" y="208" opacity=".75">
          {t("Radius {0}", [
            size < 1
              ? t("{0} cm", [number(size * 100)])
              : t("{0} m", [number(size)]),
          ])}
        </text>
      </g>
      {path && (
        <>
          <clipPath id="sight">
            <circle cx="100" cy="100" r={r} />
          </clipPath>
          <polyline
            points={path.join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            clipPath="url(#sight)"
          />
        </>
      )}
      <line x1={x} y1={y} x2="100" y2="100" stroke={tone} strokeWidth="2.5" />
      <path
        d="M100 92V108M92 100H108"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <circle cx={x} cy={y} r="6.5" fill={tone} stroke="#fff" strokeWidth="2" />
    </Box>
  );
}

const STEPS = [0, 5, 10, 20, 50, 100];

function Guide({ target, rover, onStop }) {
  const [step, setStep] = useState(0);
  const sees =
    rover?.online && rover.fresh && rover.x != null && rover.fix?.quality;
  const by = sees && target.line ? along(target.line, rover, step) : null,
    go = by ? by.stake || by : sees ? aim(target, rover) : null,
    there = go && go.way <= NEAR,
    fixed = sees && rover.fix.quality === 4,
    tone = there ? "#1f9d6b" : fixed ? "#2f7fd6" : "#d97706";
  return (
    <Panel
      sx={{ mb: 3 }}
      title={t(target.line ? "Along the line {0}" : "To the point {0}", [
        target.name,
      ])}
      action={
        <Stack direction="row" spacing={1}>
          {target.line && (
            <TextField
              select
              size="small"
              label={t("Stakes")}
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
              sx={{ minWidth: 130 }}
            >
              {STEPS.map((size) => (
                <MenuItem key={size} value={size}>
                  {size
                    ? t("every {0} m", [number(size)])
                    : t("without stakes")}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Button size="small" variant="outlined" onClick={onStop}>
            {t("Stop")}
          </Button>
        </Stack>
      }
    >
      {!go ? (
        <Alert severity="warning">
          {rover?.online
            ? t("The rover sends no position.")
            : t("No rover is connected.")}
        </Alert>
      ) : (
        <Box
          sx={{
            display: "grid",
            gap: 3,
            alignItems: "center",
            gridTemplateColumns: { xs: "1fr", sm: "minmax(0, 330px) 1fr" },
          }}
        >
          <Sight go={go} tone={tone} line={target.line} rover={rover} />
          {/* On a phone the numbers stand above the picture. */}
          <Box sx={{ order: { xs: -1, sm: 0 } }}>
            {by && (
              <Typography sx={{ fontSize: "1.1rem", mb: 1 }}>
                {t("From the beginning {0} of {1}", [
                  t("{0} m", [metres(by.station, 2)]),
                  t("{0} m", [metres(by.length, 2)]),
                ])}
                {by.stake && (
                  <>
                    <br />
                    {t("To the line {0}", [long(by.way)])}
                    <br />
                    {t("Stake {0}:", [t("{0} m", [number(by.stake.station)])])}
                  </>
                )}
              </Typography>
            )}
            <Typography
              variant="h3"
              component="p"
              className="gnss-mono"
              sx={{ fontSize: { xs: "2.4rem", md: "3rem" } }}
            >
              {there ? t("{0} cm", [metres(go.way * 100, 1)]) : long(go.way)}
            </Typography>
            <Typography variant="h6" component="p" sx={{ mb: 2 }}>
              {there
                ? t(by && !by.stake ? "On the line" : "On the spot")
                : t(side(go.turn))}
              {by?.side && !there
                ? `, ${t(by.side > 0 ? "you are to the right of the line" : "you are to the left of the line")}`
                : ""}
            </Typography>
            <Typography sx={{ fontSize: "1.1rem" }}>
              {t(go.north >= 0 ? "North {0}" : "South {0}", [
                long(Math.abs(go.north)),
              ])}
              <br />
              {t(go.east >= 0 ? "East {0}" : "West {0}", [
                long(Math.abs(go.east)),
              ])}
              {go.up != null && (
                <>
                  <br />
                  {t(go.up >= 0 ? "Height: fill up {0}" : "Height: cut {0}", [
                    long(Math.abs(go.up)),
                  ])}
                </>
              )}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {rover.rover} ·{" "}
              {t(solutions[rover.fix.quality] || "Other solution")}
              {rover.silent != null &&
                ` · ${t("{0} s ago", [number(Math.round(rover.silent))])}`}
            </Typography>
            {!fixed && (
              <Alert severity="warning" sx={{ mt: 1.5 }}>
                {t("There is no fixed solution: the place is rough.")}
              </Alert>
            )}
            {rover.interval > 3 && (
              <Alert severity="info" sx={{ mt: 1.5 }}>
                {t(
                  "The rover sends its position every {0} s: wait after each step.",
                  [number(Math.round(rover.interval))],
                )}
              </Alert>
            )}
          </Box>
        </Box>
      )}
    </Panel>
  );
}

const layouts = {
  nxyh: "Name, X, Y, height",
  nyxh: "Name, Y, X, height",
  ncxyh: "Name, code, X, Y, height",
  ncyxh: "Name, code, Y, X, height",
  xyh: "X, Y, height",
  yxh: "Y, X, height",
  head: "As the heading says",
  "head-yx": "As the heading says, X and Y the other way",
};

/** How the lines are understood: a person says whether this is right. */
function Understood({ seen, onLayout, busy }) {
  return (
    <>
      <Typography sx={{ mb: 1.5 }}>
        {t("Points in the list: {0}. Compare the first lines with the file.", [
          number(seen.count),
        ])}
      </Typography>
      <TextField
        select
        fullWidth
        size="small"
        label={t("What the columns are")}
        value={seen.layout}
        disabled={busy || !seen.options.length}
        onChange={(e) => onLayout(e.target.value)}
        sx={{ mb: 2 }}
      >
        {[seen.layout, ...seen.options].map((key) => (
          <MenuItem key={key} value={key}>
            {t(layouts[key])}
          </MenuItem>
        ))}
      </TextField>
      <DataTable
        rows={seen.rows.map((row, id) => ({ id, ...row }))}
        columns={[
          { key: "name", label: "Point" },
          { key: "x", label: "X (north)", render: (r) => metres(r.x) },
          { key: "y", label: "Y (east)", render: (r) => metres(r.y) },
          { key: "h", label: "H (m)", render: (r) => metres(r.h) },
          { key: "code", label: "Code", render: (r) => r.code || "—" },
        ]}
      />
      {(seen.far || seen.flat > 0 || seen.twins > 0) && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {seen.far && (
            <div>
              {t("The point {0} is {1} away from the others.", [
                seen.far.name,
                long(seen.far.metres),
              ])}
            </div>
          )}
          {seen.flat > 0 && (
            <div>{t("Points without a height: {0}", [number(seen.flat)])}</div>
          )}
          {seen.twins > 0 && (
            <div>{t("Names that repeat: {0}", [number(seen.twins)])}</div>
          )}
        </Alert>
      )}
      {seen.exists && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {t(
            "There is a list with this name. Replace it, or keep both: the new one gets a number.",
          )}
        </Alert>
      )}
    </>
  );
}

/** From which point of the list to which the line goes. */
function LineForm({ list, onClose, onLead }) {
  const [from, setFrom] = useState(list.targets[0].id),
    [to, setTo] = useState(list.targets.at(-1).id),
    [straight, setStraight] = useState(false);
  const pick = (label, value, act) => (
    <TextField
      select
      fullWidth
      label={label}
      value={value}
      onChange={(e) => act(Number(e.target.value))}
      sx={{ mb: 2 }}
    >
      {list.targets.map((item) => (
        <MenuItem key={item.id} value={item.id}>
          {item.name}
        </MenuItem>
      ))}
    </TextField>
  );
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t("Along a line")}</DialogTitle>
      <DialogContent dividers>
        {pick(t("From the point"), from, setFrom)}
        {pick(t("To the point"), to, setTo)}
        <FormControlLabel
          control={
            <Checkbox
              checked={straight}
              onChange={(e) => setStraight(e.target.checked)}
            />
          }
          label={t("Straight, without the points between them")}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button
          variant="contained"
          disabled={from === to}
          onClick={() => onLead(`${straight ? "d" : "l"}${from}-${to}`)}
        >
          {t("Lead")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function LoadForm({ onClose, onDone }) {
  const action = useAction(),
    [name, setName] = useState(""),
    [text, setText] = useState(""),
    [seen, setSeen] = useState(null);
  const look = (layout) =>
    action.run(
      () =>
        api("/api/rovers/targets/preview", {
          method: "POST",
          body: layout ? { name, text, layout } : { name, text },
        }),
      setSeen,
    );
  const load = (same) =>
    action.run(
      () =>
        api("/api/rovers/targets", {
          method: "POST",
          body: { name, text, layout: seen.layout, ...(same && { same }) },
        }),
      (answer) => onDone(answer.id),
    );
  const read = async (file) => {
    if (file.size > 1_000_000) {
      action.setNotice({ severity: "error", text: t("The file is too large") });
      return;
    }
    const bytes = await file.arrayBuffer();
    let body;
    try {
      body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      body = new TextDecoder("windows-1251").decode(bytes);
    }
    setText(body);
    setName((old) => old || file.name.replace(/\.\w+$/, "").slice(0, 60));
  };
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle>{t("Points of a project")}</DialogTitle>
      <DialogContent dividers>
        <Notice value={action.notice} />
        {seen ? (
          <Understood seen={seen} onLayout={look} busy={action.busy} />
        ) : (
          <>
            <Typography variant="body2" sx={{ mb: 2 }}>
              {t(
                "A line for each point: name, X, Y, height. A file of AutoCAD, CREDO or a field program in TXT or CSV fits too. The order of X and Y is found by the base.",
              )}
            </Typography>
            <Button component="label" variant="outlined" sx={{ mb: 2 }}>
              {t("Choose a file")}
              <input
                hidden
                type="file"
                accept=".txt,.csv,.dat"
                aria-label={t("File with points")}
                onChange={(e) => {
                  const file = e.target.files[0];
                  e.target.value = "";
                  if (file) read(file);
                }}
              />
            </Button>
            <TextField
              fullWidth
              size="small"
              label={t("Name of the list")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 60 } }}
              sx={{ mb: 2 }}
            />
            <TextField
              fullWidth
              multiline
              minRows={6}
              maxRows={14}
              label={t("Points")}
              placeholder={"1  602010.25  2388015.40  135.20"}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={action.busy}>
          {t("Cancel")}
        </Button>
        {seen ? (
          <>
            <Button
              disabled={action.busy}
              onClick={() => {
                setSeen(null);
                action.setNotice(null);
              }}
            >
              {t("Back")}
            </Button>
            {seen.exists && (
              <Button disabled={action.busy} onClick={() => load("replace")}>
                {t("Replace the old one")}
              </Button>
            )}
            <Button
              variant="contained"
              disabled={action.busy}
              onClick={() => load(seen.exists ? "both" : undefined)}
            >
              {t(seen.exists ? "Keep both" : "Right, load")}
            </Button>
          </>
        ) : (
          <Button
            variant="contained"
            disabled={action.busy || !name.trim() || !text.trim()}
            onClick={() => look()}
          >
            {t("Check the list")}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export default function Stakeout() {
  const { canEdit } = useContext(Session);
  const [asked] = useState(() =>
    Number(new URLSearchParams(location.search).get("point")),
  );
  const [chosen, setChosen] = useState(() => {
      const line = new URLSearchParams(location.search).get("line");
      return asked ? `p${asked}` : /^w\d+(-\d+)?$/.test(line) ? line : "";
    }),
    [picked, setPicked] = useState(null),
    [who, setWho] = useState(""),
    [form, setForm] = useState("");
  const resource = useResource("/api/rovers/targets", 10000),
    live = useResource("/api/rovers/live", chosen ? 1000 : 5000),
    measured = useResource(
      asked ? `/api/rovers/points?ids=${asked}` : null,
      10000,
    ),
    way = useResource(
      /^[ldw]/.test(chosen) ? `/api/rovers/way/${chosen}` : null,
      10000,
    );
  const lists = resource.data?.lists || [],
    list = lists.find((l) => l.id === picked) || lists[0],
    rovers = (live.data?.items || []).filter((r) => r.online),
    rover = rovers.find((r) => String(r.rover_id) === who) || rovers[0];
  const target =
    chosen[0] === "p"
      ? measured.data?.items?.[0]
      : chosen[0] !== "t"
        ? !way.error && way.data
        : lists
            .filter((l) => l.same)
            .flatMap((l) => l.targets)
            .find((item) => `t${item.id}` === chosen);
  // Numbers of two ties must never meet: the page waits until both are of one.
  const source =
      chosen[0] === "p"
        ? measured.data
        : chosen[0] === "t"
          ? resource.data
          : way.data,
    agreed = source?.tie === live.data?.tie;
  const away = (item) =>
    rover?.fresh && rover.x != null ? aim(item, rover).way : null;
  const done = list?.targets.filter((item) => item.done).length;
  const lead = (item) => {
    setChosen(`t${item.id}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  return (
    <>
      <PageTitle
        title={t("Set out")}
        description="Find points of a project on the ground and see how exactly they are set out."
        action={
          <Stack direction="row" spacing={1.5}>
            {rovers.length > 1 && (
              <TextField
                select
                size="small"
                label={t("Rover")}
                value={String(rover.rover_id)}
                onChange={(e) => setWho(e.target.value)}
                sx={{ minWidth: 130 }}
              >
                {rovers.map((r) => (
                  <MenuItem key={r.rover_id} value={String(r.rover_id)}>
                    {r.rover}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {canEdit && (
              <Button
                variant="contained"
                disabled={!resource.data?.flat}
                onClick={() => setForm("load")}
              >
                {t("Load points")}
              </Button>
            )}
          </Stack>
        }
      />
      {resource.data && !resource.data.flat && (
        <Alert severity="warning" sx={{ mb: 3 }}>
          {t(
            "Choose a plane coordinate system first: “Survey” → “Coordinate system”.",
          )}
        </Alert>
      )}
      {target &&
        (target.line || target.x != null) &&
        (agreed ? (
          <Guide target={target} rover={rover} onStop={() => setChosen("")} />
        ) : (
          <Alert severity="warning" sx={{ mb: 3 }}>
            {t("The tie of the coordinates has changed. Wait a few seconds.")}
          </Alert>
        ))}
      {chosen &&
        !target &&
        (chosen[0] === "p"
          ? measured.data
          : chosen[0] === "t"
            ? resource.data
            : way.error) && (
          <Alert
            severity="warning"
            sx={{ mb: 3 }}
            onClose={() => setChosen("")}
          >
            {t(
              "The way is stopped: the point, its list or the coordinate system has changed. Choose the point again.",
            )}
          </Alert>
        )}
      <Panel>
        <ResourceState
          resource={{
            ...resource,
            loading: !resource.data && resource.loading,
          }}
        />
        {!list ? (
          resource.data && (
            <Empty
              title="No points of a project yet"
              text="Load a list with names, X, Y and heights. A point measured before is found from its card on the map: “Find on the ground”."
            />
          )
        ) : (
          <>
            <Stack
              direction="row"
              useFlexGap
              flexWrap="wrap"
              spacing={1}
              alignItems="center"
              sx={{ mb: 2 }}
            >
              <TextField
                select
                size="small"
                label={t("List")}
                value={list.id}
                onChange={(e) => setPicked(Number(e.target.value))}
                sx={{ minWidth: 200 }}
              >
                {lists.map((l) => (
                  <MenuItem key={l.id} value={l.id}>
                    {l.name}
                  </MenuItem>
                ))}
              </TextField>
              <Typography sx={{ flex: 1, minWidth: 140 }}>
                {t("Set out: {0} of {1}", [
                  number(done),
                  number(list.targets.length),
                ])}
              </Typography>
              <Button
                size="small"
                variant="outlined"
                disabled={!list.same || list.targets.length < 2}
                onClick={() => setForm("line")}
              >
                {t("Along a line")}
              </Button>
              <Button
                size="small"
                href={`/api/rovers/targets/${list.id}/file?format=csv`}
              >
                {t("Report (CSV)")}
              </Button>
              <Button
                size="small"
                href={`/api/rovers/targets/${list.id}/file?format=txt`}
              >
                {t("TXT for UniFix")}
              </Button>
              {canEdit && (
                <Button
                  size="small"
                  color="error"
                  onClick={() => setForm("delete")}
                >
                  {t("Delete the list")}
                </Button>
              )}
            </Stack>
            {list.check && (
              <Alert
                severity="warning"
                sx={{ mb: 2 }}
                action={
                  canEdit && (
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => setForm("agree")}
                    >
                      {t("Checked")}
                    </Button>
                  )
                }
              >
                {t(
                  "The tie of the coordinates has changed since this list was loaded, or is not known. Stand on a point you know, compare X, Y and the height, then press “Checked”.",
                )}
              </Alert>
            )}
            {!list.same && !list.check && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                {t(
                  "This list was loaded in another coordinate system. Return to it or load the list again.",
                )}
              </Alert>
            )}
            <DataTable
              rows={list.targets}
              columns={[
                {
                  key: "name",
                  label: "Point",
                  render: (r) => (r.done ? `✅ ${r.name}` : r.name),
                },
                { key: "x", label: "X (north)", render: (r) => metres(r.x) },
                { key: "y", label: "Y (east)", render: (r) => metres(r.y) },
                { key: "h", label: "H (m)", render: (r) => metres(r.h) },
                {
                  key: "away",
                  label: "To the rover",
                  render: (r) =>
                    list.same && away(r) != null ? long(away(r)) : "—",
                },
                {
                  key: "done",
                  label: "Off by X / Y / H, cm",
                  render: (r) =>
                    r.done
                      ? [r.done.dx, r.done.dy, r.done.dh].map(cm).join(" / ")
                      : "—",
                },
              ]}
              actions={(r) => (
                <Button
                  size="small"
                  disabled={!list.same}
                  aria-label={t("Lead to the point {0}", [r.name])}
                  onClick={() => lead(r)}
                >
                  {t("Lead")}
                </Button>
              )}
            />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {t(
                "A point counts as set out when the rover has recorded a point within half a metre of it after the list was loaded. The latest one is taken.",
              )}
            </Typography>
          </>
        )}
      </Panel>
      {form === "line" && list && (
        <LineForm
          list={list}
          onClose={() => setForm("")}
          onLead={(key) => {
            setChosen(key);
            setForm("");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}
      {form === "load" && (
        <LoadForm
          onClose={() => setForm("")}
          onDone={(id) => {
            setPicked(id);
            setForm("");
            resource.refresh();
          }}
        />
      )}
      {form === "agree" && list && (
        <Confirm
          title={t("Is the list {0} right in the present tie?", [list.name])}
          description="The numbers of the list stay as they are. If the project was made in the old tie, they lead to a wrong place."
          onClose={() => setForm("")}
          onConfirm={async () => {
            const answer = await api(`/api/rovers/targets/${list.id}/agree`, {
              method: "POST",
            });
            resource.refresh();
            return answer;
          }}
        />
      )}
      {form === "delete" && list && (
        <Confirm
          title={t("Delete the list {0}?", [list.name])}
          description="Points recorded by the rover stay."
          onClose={() => setForm("")}
          onConfirm={async () => {
            const answer = await api(`/api/rovers/targets/${list.id}/delete`, {
              method: "POST",
            });
            setPicked(null);
            setChosen("");
            resource.refresh();
            return answer;
          }}
        />
      )}
    </>
  );
}
