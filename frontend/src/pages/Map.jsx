import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Slider,
  Snackbar,
  Stack,
  Switch,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import NearMe from "@mui/icons-material/NearMeOutlined";
import Polyline from "@mui/icons-material/Timeline";
import Straighten from "@mui/icons-material/Straighten";
import Undo from "@mui/icons-material/Undo";
import Layers from "@mui/icons-material/LayersOutlined";
import Download from "@mui/icons-material/FileDownloadOutlined";
import Fullscreen from "@mui/icons-material/Fullscreen";
import FullscreenExit from "@mui/icons-material/FullscreenExit";
import Close from "@mui/icons-material/Close";
import ExpandLess from "@mui/icons-material/ExpandLess";
import ExpandMore from "@mui/icons-material/ExpandMore";
import { getLocale, serverMessage, t } from "../i18n";
import { api } from "../api";
import { copyText } from "../clipboard";
import { useAction, useResource } from "../hooks";
import { measure } from "../plan";
import { nearest } from "../cadastre";
import { CadastreForm, borderName } from "./Cadastre";
import { DrawingsForm } from "./Drawings";
import { SOLUTIONS, TIMES, usePlans } from "./Underlay";
import { Session } from "../session";
import {
  Confirm,
  DataTable,
  FormDialog,
  Notice,
  date,
  number,
} from "../components";
import { Coordinates, far, metres, place, solutions } from "./Field";
import { MapView } from "./MapView";
import { PointPhotos } from "./Photos";
import { SheetForm } from "./Sheet";
import { VolumeForm } from "./Volume";
import { KindSelect, kindName, useKinds } from "./Kinds";
import {
  Lines,
  MoveForm,
  ObjectActions,
  ObjectList,
  Picked,
  lineKey,
  title as objectTitle,
  useSurvey,
} from "./Survey";

const pointFields = [
  { key: "name", label: "Point name", required: true, maxLength: 40 },
  {
    key: "code",
    label: "Line or note",
    maxLength: 80,
    help: "Points of an object with one name of the line are joined.",
  },
  {
    key: "note",
    label: "Caption on the plan",
    maxLength: 60,
    help: "For example: top of the pipe, KK-4, depth 2.5.",
  },
  { key: "pole", type: "number", label: "Pole height (m)", min: 0, max: 10 },
];
const formats = [
  ["csv", "CSV"],
  ["txt", "TXT for UniFix and CAD"],
  ["dxf", "DXF"],
  ["kml", "KML"],
  ["geojson", "GeoJSON"],
];
const OSM = {
  link: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  credit: "© OpenStreetMap",
  href: "https://www.openstreetmap.org/copyright",
};
const VIEW = {
  lines: true,
  sides: true,
  names: true,
  others: true,
  rovers: true,
  track: false,
  tone: "quality", // of the way of a rover: quality or time
  drawings: {}, // {id: false}: an old plan that is hidden
  planOpacity: 60,
  bases: false,
  cadastre: true,
  nspd: {},
  base: "none",
  opacity: 70,
};
const KEEP = "gnss_survey_view";
function useView() {
  const [view, setView] = useState(() => {
    try {
      return { ...VIEW, ...JSON.parse(localStorage.getItem(KEEP) || "{}") };
    } catch {
      return VIEW;
    }
  });
  const change = (more) =>
    setView((old) => {
      const next = { ...old, ...more };
      try {
        localStorage.setItem(KEEP, JSON.stringify(next));
      } catch {}
      return next;
    });
  return [view, change];
}

/** The page itself, and the whole screen where the browser can do it. */
function useWhole() {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    const left = () => !document.fullscreenElement && setWhole(false);
    document.addEventListener("fullscreenchange", left);
    return () => document.removeEventListener("fullscreenchange", left);
  }, []);
  const turn = () => {
    // The document and not the map: dialogs open beside the map.
    if (whole) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } else document.documentElement.requestFullscreen?.()?.catch(() => {});
    setWhole(!whole);
  };
  return [whole, turn];
}

const NONE = [];
/** The address of the ways: of a day or of the time the objects were measured. */
function wayOf({ day, rover }, shown, rovers) {
  let since, until, who;
  if (day) {
    const from = new Date(`${day}T00:00`);
    if (Number.isNaN(from.getTime())) return null;
    since = from.getTime() / 1000;
    from.setDate(from.getDate() + 1);
    until = from.getTime() / 1000 - 1;
  } else {
    if (!shown.length) return null;
    since = Math.min(...shown.map((s) => s.started)) - 300;
    until = Math.max(...shown.map((s) => s.ended)) + 300;
    who = rovers
      .filter((r) => shown.some((s) => s.rovers.includes(r.username)))
      .map((r) => r.id);
    if (!who.length) return null;
  }
  if (rover) who = [rover];
  return `/api/rovers/ways?since=${since}&until=${until}${who ? `&rover=${who.join()}` : ""}`;
}
const signed = (v) => `${v >= 0 ? "+" : "−"}${metres(Math.abs(v), 2)}`;
const near = (a, b) =>
  Math.hypot(
    a.lat - b.lat,
    (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180),
  ) * 111320;
const total = (points, closed) => {
  const { length, area } = measure(points, closed);
  return [
    t("{0} m", [metres(length, 2)]),
    area ? t("{0} m²", [metres(area, 1)]) : "",
  ]
    .filter(Boolean)
    .join(" · ");
};

export default function SurveyMap() {
  const { canEdit, isAdmin } = useContext(Session),
    small = useMediaQuery("(max-width:899px)", { noSsr: true });
  const [whole, turnWhole] = useWhole(),
    [view, setView] = useView(),
    survey = useSurvey(),
    kinds = useKinds(),
    action = useAction();
  const [list, setList] = useState(null), // null: as the screen allows
    [sheet, setSheet] = useState(""), // layers or table
    [tool, setTool] = useState("pick"),
    [draft, setDraft] = useState(null),
    [gauge, setGauge] = useState([]),
    [opened, setOpened] = useState(null), // {point} or {line}
    [picked, setPicked] = useState([]),
    [hidden, setHidden] = useState([]),
    [past, setPast] = useState([]),
    [form, setForm] = useState(""),
    [anchor, setAnchor] = useState(null),
    // Whose way to show: of the objects or of a day, of all rovers or of one.
    [walk, setWalk] = useState({ day: "", rover: "" });
  const listed = list ?? (!small && !whole);

  const { shown, items } = survey,
    names = shown.map((s) => s.id).join(",");
  const roverList = useResource("/api/rovers", 60000),
    rovers = roverList.data || [],
    resource = useResource(
      names ? `/api/rovers/points?survey=${names}` : null,
      15000,
    ),
    data = names ? resource.data : null;
  const middle = shown.find((s) => s.lat != null);
  const beside = view.others
    ? items
        .filter(
          (s) =>
            s.points &&
            s.lat != null &&
            !shown.includes(s) &&
            middle &&
            near(s, middle) < 1500,
        )
        .slice(0, 40)
    : [];
  const others = useResource(
      beside.length
        ? `/api/rovers/points?survey=${beside.map((s) => s.id).join(",")}`
        : null,
      60000,
    ),
    track = useResource(view.track ? wayOf(walk, shown, rovers) : null, 60000),
    live = useResource(view.rovers ? "/api/rovers/live" : null, 3000),
    own = useResource("/api/rovers/map", 0),
    mapNspd = useResource("/api/rovers/map/nspd", 30000),
    plans = useResource("/api/rovers/cadastre", 0),
    drawings = useResource("/api/rovers/drawings", 0);

  const every = data?.items || [],
    byId = useMemo(() => new Map(every.map((p) => [p.id, p])), [every]),
    points = every.filter((p) => !hidden.includes(p.code)),
    seen = new Set(points.map((p) => p.id));
  // Boundaries around everything that is shown, with a margin of 300 m.
  const span = every.length
    ? [Math.min, Math.max].map((edge) =>
        ["lat", "lon"].map((key) =>
          every.reduce((a, p) => edge(a, p[key]), every[0][key]),
        ),
      )
    : null;
  const around = span && {
    lat: (span[0][0] + span[1][0]) / 2,
    lon: (span[0][1] + span[1][1]) / 2,
  };
  const borders = useResource(
      view.cadastre && around && plans.data?.plans.length
        ? `/api/rovers/cadastre/objects?lat=${around.lat.toFixed(4)}&lon=${around.lon.toFixed(4)}&radius=${Math.round(near({ lat: span[0][0], lon: span[0][1] }, around) / 50) * 50 + 300}`
        : null,
      0,
    ),
    parcels = (view.cadastre && borders.data?.items) || NONE;
  // Only the plans that lie near the work are read.
  const old = (drawings.data?.drawings || []).filter(
      (p) => p.lat != null && (!around || near(p, around) < p.reach + 1500),
    ),
    sheets = usePlans(old.filter((p) => view.drawings?.[p.id] !== false)),
    ways = (view.track && track.data?.items) || NONE,
    only =
      walk.day && ways.length
        ? ways.flatMap((w) => w.items.map(([, lat, lon]) => ({ lat, lon })))
        : !every.length && sheets.length
          ? sheets.flatMap((s) => s.corners)
          : undefined;
  const allLines = data?.lines || [];
  // A drawn line without some of its corners would be another line.
  const lines = allLines.filter(
    (line) =>
      !hidden.includes(lineKey(line)) && line.ids.every((id) => seen.has(id)),
  );
  const flat =
    every.some((p) => p.x != null) || (data && data.system !== "WGS84");
  const volume = shown.length === 1 && flat && every.length > 2 && (
    <Button size="small" onClick={() => setForm("volume")}>
      {t("Volume")}
    </Button>
  );
  const chosen = picked.filter((id) => seen.has(id)),
    card = opened?.point && byId.get(opened.point),
    parcel =
      opened?.border && parcels.find((item) => item.id === opened.border),
    line =
      opened?.line &&
      allLines.find(
        (l) =>
          l.survey_id === opened.line.survey_id &&
          (opened.line.drawn
            ? l.drawn === opened.line.drawn
            : !l.drawn && l.code === opened.line.code),
      );
  const cornersOf = (ids) => ids.map((id) => byId.get(id)).filter(Boolean);

  // Another object: what was open belongs to the former one.
  useEffect(() => {
    setOpened(null);
    setPicked([]);
    setHidden([]);
    setDraft(null);
    setGauge([]);
  }, [names]);

  // A card and the layers share one place: the last asked for is seen.
  useEffect(() => {
    if (opened) setSheet((old) => (old === "layers" ? "" : old));
  }, [opened]);

  const again = () => {
    survey.refresh();
    resource.refresh();
  };
  const post = (path, body = {}) => api(path, { method: "POST", body });
  // `back` undoes what `act` did; it gets the answer of the caster.
  const act = (work, back) =>
    action.run(work, (result) => {
      if (back) setPast((old) => [...old.slice(-29), () => back(result)]);
      again();
    });
  const undo = () => {
    if (draft)
      return draft.ids.length > 1
        ? setDraft({ ...draft, ids: draft.ids.slice(0, -1), closed: false })
        : setDraft(null);
    const step = past.at(-1);
    if (!step) return;
    setPast(past.slice(0, -1));
    action.run(async () => {
      await step();
      return { message: "Undone" };
    }, again);
  };

  // -- lines ---------------------------------------------------------------
  const linesPath = (id) => `/api/rovers/surveys/${id}/lines`,
    rulesOf = (id) => items.find((s) => s.id === id)?.lines;
  const start = (ids = []) => {
    setOpened(null);
    setPicked([]);
    setGauge([]);
    setSheet("");
    setTool("line");
    setDraft(ids.length ? begin(ids) : null);
  };
  // "Line 3" or, when it is known what it is, "Fence" and then "Fence 2".
  const freeName = (survey_id, kind) => {
    const taken = allLines
        .filter((l) => l.survey_id === survey_id)
        .map((l) => l.code),
      word = kindName(kinds.lines, kind),
      name = (n) =>
        word ? (n > 1 ? `${word} ${n}` : word) : t("Line {0}", [n]);
    let n = 1;
    while (taken.includes(name(n))) n++;
    return name(n);
  };
  const begin = (ids) => {
    const survey_id = byId.get(ids[0]).survey_id;
    return {
      survey_id,
      ids: ids.filter((id) => byId.get(id)?.survey_id === survey_id),
      closed: false,
      kind: "",
      name: freeName(survey_id, ""),
    };
  };
  const draftKind = (kind) =>
    setDraft({
      ...draft,
      kind,
      // A name typed by a person stays.
      name:
        draft.name === freeName(draft.survey_id, draft.kind)
          ? freeName(draft.survey_id, kind)
          : draft.name,
      closed:
        draft.closed ||
        (draft.ids.length > 2 &&
          !!kinds.lines.find((k) => k.key === kind)?.closed),
    });
  const extend = (id) => {
    if (!draft?.ids.length) return setDraft({ ...begin([id]), ...draft?.old });
    if (byId.get(id).survey_id !== draft.survey_id)
      return action.setNotice({
        severity: "info",
        text: t("A line goes through the points of one object."),
      });
    if (id === draft.ids.at(-1) && !draft.closed) return;
    if (id === draft.ids[0] && draft.ids.length > 2)
      return setDraft({ ...draft, closed: !draft.closed });
    setDraft({ ...draft, ids: [...draft.ids, id], closed: false });
  };
  const keep = async () => {
    if (!draft || draft.ids.length < 2 || action.busy) return;
    const { survey_id, was, name, ids, closed, kind } = draft,
      path = linesPath(survey_id),
      apart = rulesOf(survey_id)?.apart || [];
    const body = {
      ids,
      closed,
      // Not chosen: the name may tell it, "Fence 2".
      ...(kind || was?.kind ? { kind: kind || "" } : {}),
      name: name.trim() || begin(ids).name,
      ...(was?.drawn
        ? { id: was.drawn }
        : was
          ? { instead: was.code, note: was.note || "" }
          : {}),
    };
    const done = await act(
      () => post(path, body),
      async (result) => {
        if (was?.drawn)
          return post(path, {
            id: was.drawn,
            name: was.code,
            ids: was.ids,
            closed: was.closed,
            kind: was.kind,
          });
        await post(`${path}/${result.id}/delete`);
        if (was)
          await post(`/api/rovers/surveys/${survey_id}/update`, { apart });
      },
    );
    if (done) setDraft(null);
  };
  const change = (l) => {
    setTool("line");
    setOpened(null);
    setDraft({
      survey_id: l.survey_id,
      ids: l.ids,
      closed: l.closed,
      kind: l.kind,
      name: l.code || begin(l.ids).name,
      was: l,
    });
  };
  const erase = (l) => {
    const path = linesPath(l.survey_id),
      apart = rulesOf(l.survey_id)?.apart || [],
      update = `/api/rovers/surveys/${l.survey_id}/update`;
    setOpened(null);
    if (l.drawn)
      act(
        () => post(`${path}/${l.drawn}/delete`),
        () =>
          post(path, {
            id: l.drawn,
            name: l.code,
            ids: l.ids,
            closed: l.closed,
            kind: l.kind,
            ...(l.note ? { note: l.note } : {}),
          }),
      );
    else
      act(
        () => post(update, { apart: [...apart, l.code] }),
        () => post(update, { apart }),
      );
  };

  const setLineKind = (l, kind) => {
    const path = l.drawn
        ? linesPath(l.survey_id)
        : `/api/rovers/surveys/${l.survey_id}/update`,
      body = (value) =>
        l.drawn
          ? {
              id: l.drawn,
              name: l.code,
              ids: l.ids,
              closed: l.closed,
              kind: value,
            }
          : { kinds: { [l.code]: value } },
      old = l.drawn ? l.kind : (rulesOf(l.survey_id)?.kinds?.[l.code] ?? null);
    act(
      () => post(path, body(kind)),
      () => post(path, body(old)),
    );
  };

  const setLineNote = (l, note) => {
    const path = l.drawn
        ? linesPath(l.survey_id)
        : `/api/rovers/surveys/${l.survey_id}/update`,
      body = (value) =>
        l.drawn
          ? {
              id: l.drawn,
              name: l.code,
              ids: l.ids,
              closed: l.closed,
              note: value,
            }
          : { notes: { [l.code]: value } };
    act(
      () => post(path, body(note)),
      () => post(path, body(l.note || "")),
    );
  };

  // -- points --------------------------------------------------------------
  const setPointKind = (ids, kind) => {
    const path = "/api/rovers/points/kind",
      old = Map.groupBy
        ? [...Map.groupBy(ids, (id) => byId.get(id)?.kind || "")]
        : ids.map((id) => [byId.get(id)?.kind || "", [id]]);
    act(
      () => post(path, { ids, kind }),
      async () => {
        for (const [was, own] of old) await post(path, { ids: own, kind: was });
      },
    );
  };
  const moveTo = async (ids, { survey_id, name }) => {
    const from = byId.get(ids[0])?.survey_id,
      whole_ = every.filter((p) => p.survey_id === from).length <= ids.length,
      single = ids.every((id) => byId.get(id)?.survey_id === from);
    const result = await post("/api/rovers/points/move", {
      ids,
      survey_id: Number(survey_id) || null,
      name,
    });
    // An object that lost all its points is gone, there is nothing to return to.
    if (single && !whole_)
      setPast((old) => [
        ...old.slice(-29),
        () => post("/api/rovers/points/move", { ids, survey_id: from }),
      ]);
    survey.setPicked([...shown.map((s) => s.id), result.id]);
    setPicked([]);
    setOpened(null);
    again();
    return result;
  };
  const onPoint = (id) => {
    if (tool === "line") return extend(id);
    if (tool === "ruler")
      return setGauge(
        gauge.length > 2 && id === gauge[0]
          ? [...gauge, id]
          : gauge.length > 3 && gauge[0] === gauge.at(-1)
            ? [id]
            : [...gauge, id],
      );
    if (picked.length)
      return setPicked(
        picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id],
      );
    setOpened(opened?.point === id ? null : { point: id });
    if (small) setSheet("");
  };
  const choose = (next) => {
    setTool(next);
    setDraft(null);
    setGauge([]);
    setOpened(null);
    setPicked([]);
  };

  useEffect(() => {
    const press = (event) => {
      if (
        form ||
        anchor ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) ||
        document.querySelector('[role="dialog"],[role="listbox"]')
      )
        return;
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyZ") {
        event.preventDefault();
        undo();
      } else if (event.key === "Escape") {
        if (draft || gauge.length) {
          setDraft(null);
          setGauge([]);
        } else if (opened) setOpened(null);
        else if (tool !== "pick") choose("pick");
      } else if (
        event.key === "Enter" &&
        draft &&
        event.target === document.body
      )
        keep();
      else if (event.key === "Backspace" && draft) undo();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  // -- files ---------------------------------------------------------------
  const file = new URLSearchParams(
    chosen.length ? { ids: chosen.join(",") } : { survey: names },
  );
  if (!chosen.length && points.length < every.length)
    new Set(points.map((p) => p.code)).forEach((code) =>
      file.append("code", code),
    );
  allLines
    .filter((l) => l.drawn && !lines.includes(l))
    .forEach((l) => file.append("hide", `${l.survey_id}:${l.drawn}`));

  const asked = useRef(0);
  const overlays = mapNspd.data?.referer
    ? (mapNspd.data.layers || [])
        .filter((l) => view.nspd?.[l.key])
        .map((l) => ({ key: l.key, opacity: view.opacity }))
    : NONE;
  const base =
    view.base === "osm"
      ? { ...OSM, opacity: view.opacity }
      : view.base === "link" && own.data?.url
        ? {
            link: own.data.url,
            credit: own.data.credit,
            proxy: !!own.data.referer,
            href: own.data.referer ? "https://nspd.gov.ru/map" : undefined,
            opacity: view.opacity,
          }
        : null;
  const closedGauge = gauge.length > 3 && gauge[0] === gauge.at(-1),
    corners = closedGauge ? gauge.slice(0, -1) : gauge,
    title =
      shown.length === 1
        ? objectTitle(shown[0])
        : t("Objects: {0}", [number(shown.length)]);
  const floating = {
    position: "absolute",
    borderRadius: "16px",
    boxShadow: "0 6px 24px rgba(0,0,0,.28)",
    zIndex: 2,
  };
  const Tool = ({ id, icon: Icon, name, active, onClick, disabled }) => (
    <ButtonBase
      onClick={onClick || (() => choose(id))}
      disabled={disabled}
      aria-pressed={active}
      sx={(th) => ({
        width: { xs: 64, md: 78 },
        py: 0.9,
        borderRadius: "12px",
        display: "grid",
        justifyItems: "center",
        gap: 0.3,
        fontSize: 11.5,
        fontWeight: 650,
        fontFamily: "inherit",
        color: active ? th.palette.primary.contrastText : "text.secondary",
        bgcolor: active ? "primary.main" : "transparent",
        "&.Mui-disabled": { opacity: 0.4 },
        "&:hover": { bgcolor: active ? "primary.main" : "action.hover" },
        "&.Mui-focusVisible": {
          outline: `2px solid ${th.palette.primary.main}`,
        },
      })}
    >
      <Icon sx={{ fontSize: 21 }} />
      {name}
    </ButtonBase>
  );
  const tools = (
    <>
      <Tool
        id="pick"
        icon={NearMe}
        name={t("Select")}
        active={tool === "pick"}
      />
      {canEdit && (
        <Tool
          id="line"
          icon={Polyline}
          name={t("Line")}
          active={tool === "line"}
        />
      )}
      <Tool
        id="ruler"
        icon={Straighten}
        name={t("Measure")}
        active={tool === "ruler"}
      />
      {canEdit && (
        <Tool
          icon={Undo}
          name={t("Undo")}
          disabled={!draft && !past.length}
          onClick={undo}
        />
      )}
      {!small && (
        <Tool
          icon={Layers}
          name={t("Layers")}
          active={sheet === "layers"}
          onClick={() => setSheet(sheet === "layers" ? "" : "layers")}
        />
      )}
      <Tool
        icon={Download}
        name={t("Download")}
        disabled={!points.length}
        onClick={(e) => setAnchor(e.currentTarget)}
      />
    </>
  );
  const fullName = whole ? t("Collapse") : t("Full screen"),
    FullIcon = whole ? FullscreenExit : Fullscreen;
  const objects = (
    <ObjectList
      survey={survey}
      rovers={rovers}
      canEdit={canEdit}
      sx={small ? { border: 0 } : { p: 2, md: 2 }}
      onChoose={small || whole ? () => setList(false) : undefined}
    />
  );
  const bar = small ? 98 : 52; // the strip at the bottom
  const foot = {
    ...floating,
    left: "50%",
    transform: "translateX(-50%)",
    bottom: bar + 12,
    width: "max-content",
    maxWidth: "calc(100% - 24px)",
  };

  return (
    <Box
      sx={{
        position: whole ? "fixed" : "relative",
        inset: whole ? 0 : undefined,
        zIndex: whole ? 1250 : undefined,
        flex: 1,
        minHeight: whole ? undefined : 460,
        overflow: "hidden",
        bgcolor: "background.default",
      }}
    >
      <Typography component="h1" sx={hide}>
        {t("Survey")}
      </Typography>
      <MapView
        key={`${names} ${view.track ? walk.day : ""}`}
        points={points}
        lines={
          view.lines
            ? lines.filter(
                (l) => !draft?.was || lineKey(l) !== lineKey(draft.was),
              )
            : []
        }
        others={beside.length ? others.data?.items : undefined}
        otherLines={beside.length ? others.data?.lines : undefined}
        otherNames={beside.map((s) => ({
          id: s.id,
          name: objectTitle(s),
          lat: s.lat,
          lon: s.lon,
        }))}
        plans={sheets}
        planOpacity={view.planOpacity}
        ways={ways}
        wayTone={view.tone}
        only={only}
        bases={view.bases ? data?.bases : undefined}
        rovers={
          view.rovers
            ? (live.data?.items || [])
                .filter((r) => r.fresh && r.fix?.quality)
                .map((r) => ({
                  id: r.rover_id,
                  name: r.rover,
                  lat: r.fix.lat,
                  lon: r.fix.lon,
                  title: `${r.rover} · ${t(solutions[r.fix.quality] || "Other solution")}`,
                  tone:
                    r.fix.quality === 4
                      ? "#1f9d6b"
                      : r.fix.quality === 5
                        ? "#d97706"
                        : "#c2183c",
                }))
            : undefined
        }
        draft={
          draft || (gauge.length ? { ids: corners, closed: closedGauge } : null)
        }
        picked={chosen}
        kinds={kinds}
        opened={opened?.point}
        names={view.names}
        sides={view.sides}
        borders={parcels}
        openedBorder={opened?.border}
        onBorder={
          tool === "pick" && !picked.length
            ? (item) =>
                setOpened(
                  opened?.border === item.id ? null : { border: item.id },
                )
            : undefined
        }
        base={base}
        overlays={overlays}
        onBroken={() => {
          // Many squares fail at once; one question about the reason is enough.
          if (!overlays.length || Date.now() - asked.current < 10000) return;
          asked.current = Date.now();
          mapNspd.refresh();
        }}
        crosshair={tool !== "pick"}
        // The bar of a tool opens above the strip and must not cover points.
        pad={
          small ? [64, 0, bar + 120, 0] : [84, 40, bar + 70, listed ? 300 : 0]
        }
        foot={bar}
        aside={
          !small && (sheet === "layers" || card || line || parcel) ? 302 : 0
        }
        buttons={!small || (tool === "pick" && !card && !line && !parcel)}
        // What a card covers: its point is moved out from under it.
        cover={small ? { bottom: bar + 410 } : { right: 310 }}
        onPoint={onPoint}
        onLine={
          tool === "pick" && !picked.length
            ? (l) => setOpened({ line: l })
            : undefined
        }
        onOther={(id) => tool === "pick" && survey.setPicked([id])}
        onEmpty={() => tool === "pick" && setOpened(null)}
      />
      {!points.length && !only && (
        <Typography
          color="text.secondary"
          sx={{
            position: "absolute",
            top: "45%",
            left: listed && !small ? 320 : 24,
            right: 24,
            textAlign: "center",
          }}
        >
          {resource.loading || survey.resource.loading
            ? t("Loading…")
            : t(
                "No points yet. Turn recording on in “Rovers” → “Now” and stand still on a mark.",
              )}
        </Typography>
      )}

      {small ? (
        <>
          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{
              position: "absolute",
              top: 10,
              left: 10,
              right: 10,
              zIndex: 2,
            }}
          >
            <Button
              variant="outlined"
              endIcon={<ExpandMore />}
              onClick={() => setList(true)}
              sx={{ bgcolor: "background.paper", minWidth: 0 }}
            >
              <Box
                component="span"
                sx={{ overflow: "hidden", textOverflow: "ellipsis" }}
              >
                {shown.length ? title : t("Objects")}
              </Box>
            </Button>
            <Box sx={{ flex: 1 }} />
            {[
              [
                t("Layers"),
                Layers,
                () => setSheet(sheet === "layers" ? "" : "layers"),
              ],
              [fullName, FullIcon, turnWhole],
            ].map(([name, Icon, go]) => (
              <IconButton
                key={name}
                aria-label={name}
                onClick={go}
                sx={{
                  bgcolor: "background.paper",
                  border: 1,
                  borderColor: "divider",
                  "&:hover": { bgcolor: "background.paper" },
                }}
              >
                <Icon />
              </IconButton>
            ))}
          </Stack>
          <Drawer
            anchor="bottom"
            open={Boolean(list)}
            onClose={() => setList(false)}
          >
            {objects}
          </Drawer>
        </>
      ) : (
        <>
          {listed ? (
            <Box
              sx={{
                position: "absolute",
                left: 12,
                top: 12,
                width: 288,
                zIndex: 2,
                overflowY: "auto",
                borderRadius: "18px",
                maxHeight:
                  sheet === "table"
                    ? "calc(100% - 46dvh - 76px)"
                    : "calc(100% - 76px)",
                "& > .MuiPaper-root": {
                  boxShadow: floating.boxShadow,
                },
              }}
            >
              {objects}
            </Box>
          ) : (
            <Button
              variant="outlined"
              endIcon={<ExpandMore />}
              onClick={() => setList(true)}
              sx={{
                ...floating,
                left: 12,
                top: 12,
                bgcolor: "background.paper",
              }}
            >
              {shown.length ? title : t("Objects")}
            </Button>
          )}
          <Paper
            variant="outlined"
            sx={{
              ...floating,
              top: 12,
              left: listed ? 312 : "50%",
              transform: listed ? undefined : "translateX(-50%)",
              p: 0.6,
              display: "flex",
              gap: 0.25,
            }}
          >
            {tools}
          </Paper>
          <Paper
            variant="outlined"
            sx={{ ...floating, top: 12, right: 12, p: 0.6 }}
          >
            <Tool icon={FullIcon} name={fullName} onClick={turnWhole} />
          </Paper>
        </>
      )}

      {sheet === "layers" && (
        <LayersPanel
          view={view}
          onView={setView}
          own={own.data}
          isAdmin={isAdmin}
          nspd={mapNspd.data}
          plans={plans.data?.plans}
          onLink={() => setForm("link")}
          onNspd={() => setForm("nspd")}
          onCadastre={() => setForm("cadastre")}
          drawings={old}
          allDrawings={drawings.data?.drawings}
          onDrawings={() => setForm("drawings")}
          rovers={rovers}
          walk={walk}
          onWalk={(more) => setWalk({ ...walk, ...more })}
          ways={track}
          onClose={() => setSheet("")}
          sx={{
            ...floating,
            right: 12,
            top: small ? 62 : 96,
            width: 290,
            zIndex: 4,
          }}
        />
      )}
      {(card || line || parcel) && sheet !== "layers" && (
        <Paper
          variant="outlined"
          role="region"
          aria-label={
            parcel
              ? borderName(parcel)
              : card
                ? t("Point {0}", [card.name])
                : t("Line {0}", [line.code || t("Without a line")])
          }
          sx={{
            ...floating,
            p: 2,
            ...(small
              ? { left: 10, right: 10, bottom: bar + 10 }
              : { right: 12, top: 96, width: 280 }),
            zIndex: 3,
          }}
        >
          {parcel ? (
            <ParcelCard item={parcel} onClose={() => setOpened(null)} />
          ) : card ? (
            <PointCard
              point={card}
              border={nearest(card, parcels)}
              flat={flat}
              canEdit={canEdit}
              kinds={kinds.points}
              onKind={(kind) => setPointKind([card.id], kind)}
              onClose={() => setOpened(null)}
              onEdit={() => setForm("point")}
              onMove={() => setForm("move")}
              onLine={() => start([card.id])}
              onMore={() => {
                setPicked([card.id]);
                setOpened(null);
              }}
              onDelete={() => setForm("delete")}
              photos={
                <PointPhotos
                  key={card.id}
                  name={card.name}
                  ids={card.photos}
                  canEdit={canEdit}
                  onChange={again}
                />
              }
            />
          ) : (
            <>
              <CardTitle onClose={() => setOpened(null)}>
                {line.code || t("Without a line")}
              </CardTitle>
              <Typography sx={{ mb: 1.5 }}>
                {total(cornersOf(line.ids), line.closed)}
                <Typography
                  variant="body2"
                  color="text.secondary"
                  component="span"
                  sx={{ display: "block" }}
                >
                  {t("points: {0}", [number(line.ids.length)])}
                  {" · "}
                  {t("along the slope {0} m", [metres(line.length, 2)])}
                </Typography>
              </Typography>
              {canEdit ? (
                <KindSelect
                  fullWidth
                  list={kinds.lines}
                  value={line.kind}
                  empty="Not chosen"
                  label={t("What it is")}
                  disabled={action.busy}
                  onChange={(kind) => setLineKind(line, kind)}
                  sx={{ mb: 1.5 }}
                />
              ) : (
                <Typography variant="body2" sx={{ mb: 1.5 }}>
                  {[kindName(kinds.lines, line.kind), line.note]
                    .filter(Boolean)
                    .join(", ")}
                </Typography>
              )}
              {canEdit && (line.code || line.drawn) && (
                <NoteField
                  key={`${lineKey(line)} ${line.note}`}
                  value={line.note || ""}
                  onSave={(note) => setLineNote(line, note)}
                />
              )}
              {canEdit && (
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => change(line)}
                  >
                    {t("Edit")}
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    onClick={() => erase(line)}
                  >
                    {t("Delete the line")}
                  </Button>
                </Stack>
              )}
            </>
          )}
        </Paper>
      )}

      {tool === "line" && (
        <Paper
          variant="outlined"
          component="form"
          aria-label={t("Line")}
          onSubmit={(e) => {
            e.preventDefault();
            keep();
          }}
          sx={{ ...foot, p: 1.25, px: 2 }}
        >
          {draft ? (
            <Stack
              direction="row"
              useFlexGap
              flexWrap="wrap"
              spacing={1}
              alignItems="center"
            >
              <KindSelect
                list={kinds.lines}
                value={draft.kind}
                empty="Not chosen"
                label={t("What it is")}
                onChange={draftKind}
                sx={{ width: { xs: 150, md: 170 } }}
              />
              <TextField
                size="small"
                label={t("Name of the line")}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                slotProps={{ htmlInput: { maxLength: 60 } }}
                sx={{ width: { xs: 150, md: 170 } }}
              />
              <Typography variant="body2" sx={{ minWidth: 110 }}>
                {draft.ids.length > 1
                  ? total(cornersOf(draft.ids), draft.closed)
                  : t("Tap the next point")}
              </Typography>
              <IconButton
                size="small"
                aria-label={t("Cancel")}
                onClick={() => setDraft(null)}
              >
                <Close fontSize="small" />
              </IconButton>
              <Button size="small" onClick={undo}>
                {t("Remove the last")}
              </Button>
              <Button
                size="small"
                aria-pressed={draft.closed}
                disabled={draft.ids.length < 3}
                variant={draft.closed ? "contained" : "outlined"}
                onClick={() => setDraft({ ...draft, closed: !draft.closed })}
              >
                {t("Close the line")}
              </Button>
              <Button
                size="small"
                type="submit"
                variant="contained"
                disabled={draft.ids.length < 2 || action.busy}
              >
                {t("Done")}
              </Button>
            </Stack>
          ) : (
            <Typography variant="body2">
              {t(
                "Tap points one after another. Tap the first one again to close the line.",
              )}
            </Typography>
          )}
        </Paper>
      )}
      {tool === "ruler" && (
        <Paper
          variant="outlined"
          role="status"
          sx={{ ...foot, p: 1.25, px: 2 }}
        >
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Typography variant="body2">
              {corners.length > 1
                ? total(cornersOf(corners), closedGauge)
                : t("Tap two or more points: nothing is saved.")}
            </Typography>
            {gauge.length > 0 && (
              <Button size="small" onClick={() => setGauge([])}>
                {t("Again")}
              </Button>
            )}
          </Stack>
        </Paper>
      )}
      {tool === "pick" && picked.length > 0 && canEdit && (
        <Box sx={foot}>
          <Picked
            ids={chosen}
            onDone={() => setPicked([])}
            onLine={() => start(chosen)}
            onMove={() => setForm("move")}
          >
            <KindSelect
              list={kinds.points}
              value={
                chosen.every(
                  (id) => byId.get(id).kind === byId.get(chosen[0]).kind,
                )
                  ? byId.get(chosen[0])?.kind
                  : ""
              }
              empty="Just a point"
              label={t("What it is")}
              disabled={action.busy || !chosen.length}
              onChange={(kind) => setPointKind(chosen, kind)}
              sx={{ width: 190 }}
            />
            <Button
              size="small"
              color="error"
              onClick={() => setForm("delete")}
            >
              {t("Delete selected ({0})", [chosen.length])}
            </Button>
          </Picked>
        </Box>
      )}

      <Paper
        variant="outlined"
        sx={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius: 0,
          zIndex: 3,
        }}
      >
        {small && (
          <Stack direction="row" justifyContent="space-around" sx={{ p: 0.75 }}>
            {tools}
          </Stack>
        )}
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ minHeight: small ? 0 : 50, px: 1 }}
        >
          <Button
            size="small"
            aria-expanded={sheet === "table"}
            endIcon={sheet === "table" ? <ExpandMore /> : <ExpandLess />}
            onClick={() => setSheet(sheet === "table" ? "" : "table")}
            sx={{ py: small ? 0 : undefined }}
          >
            {t("Table: points {0}, lines {1}", [
              number(data?.total || 0),
              number(allLines.length),
            ])}
          </Button>
          {!small && volume}
          {data && (
            <Button
              size="small"
              color="inherit"
              onClick={() => setForm("system")}
              sx={{ py: small ? 0 : undefined }}
            >
              {t(data.system)}
            </Button>
          )}
        </Stack>
        {sheet === "table" && (
          <Box
            tabIndex={0}
            role="region"
            aria-label={t("Points and lines")}
            sx={{
              maxHeight: small ? "56dvh" : "46dvh",
              overflowY: "auto",
              p: 2,
              borderTop: 1,
              borderColor: "divider",
            }}
          >
            <Stack
              direction="row"
              alignItems="center"
              spacing={1}
              sx={{ mb: 1 }}
            >
              <Typography variant="h6" component="h2">
                {title}
              </Typography>
              {canEdit && <ObjectActions survey={survey} onChange={again} />}
              {small && volume}
            </Stack>
            {data?.truncated && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {t(
                  "The latest {0} of {1} points are shown. A file contains all of them.",
                  [number(every.length), number(data.total)],
                )}
              </Alert>
            )}
            {shown.length === 1 && every.length > 0 && (
              <Lines
                item={shown[0]}
                points={every}
                lines={allLines}
                hidden={hidden}
                kinds={kinds.lines}
                onHide={setHidden}
                canEdit={canEdit}
                onChange={again}
              />
            )}
            <PointTable
              points={points}
              kinds={kinds.points}
              shown={shown}
              flat={flat}
              canEdit={canEdit}
              picked={chosen}
              onPicked={(ids) => {
                choose("pick");
                setPicked(ids);
              }}
              onOpen={(id) => {
                choose("pick");
                setOpened({ point: id });
                if (small) setSheet("");
              }}
            />
          </Box>
        )}
      </Paper>

      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
      >
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ px: 2, py: 0.5 }}
        >
          {chosen.length
            ? t("Selected points: {0}", [number(chosen.length)])
            : title}
        </Typography>
        {flat && (
          <MenuItem
            onClick={() => {
              setAnchor(null);
              setForm("sheet");
            }}
          >
            {t("Topographic plan…")}
          </MenuItem>
        )}
        {formats
          .filter(([key]) => !["txt", "dxf"].includes(key) || flat)
          .map(([key, name]) => (
            <MenuItem
              key={key}
              component="a"
              href={`/api/rovers/points/export?${file}&format=${key}&lang=${getLocale().slice(0, 2)}`}
              onClick={() => setAnchor(null)}
            >
              {t(name)}
            </MenuItem>
          ))}
        {points.some(
          (p) => p.photos?.length && (!chosen.length || chosen.includes(p.id)),
        ) && (
          <MenuItem
            component="a"
            href={`/api/rovers/photos/archive?${file}`}
            onClick={() => setAnchor(null)}
          >
            {t("Photos (ZIP)")}
          </MenuItem>
        )}
      </Menu>
      <Snackbar
        open={Boolean(action.notice)}
        autoHideDuration={action.notice?.severity === "error" ? 8000 : 2500}
        onClose={(_, reason) =>
          reason !== "clickaway" && action.setNotice(null)
        }
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        sx={{ top: { xs: 130, md: 150 } }}
      >
        <Box sx={{ "& .MuiAlert-root": { mb: 0 } }}>
          <Notice value={action.notice} />
        </Box>
      </Snackbar>

      {form === "point" && card && (
        <FormDialog
          title={t("Point {0}", [card.name])}
          schema={pointFields}
          initial={{
            name: card.name,
            code: card.code,
            note: card.note || "",
            pole: card.pole,
          }}
          onClose={() => setForm("")}
          onSubmit={async (value) => {
            const path = `/api/rovers/points/${card.id}/update`,
              old = {
                name: card.name,
                code: card.code,
                note: card.note || "",
                pole: card.pole,
              };
            await post(path, value);
            setPast((steps) => [...steps.slice(-29), () => post(path, old)]);
            again();
          }}
        />
      )}
      {form === "move" && (card || chosen.length > 0) && (
        <MoveForm
          items={items}
          onClose={() => setForm("")}
          onSubmit={(value) => moveTo(card ? [card.id] : chosen, value)}
        />
      )}
      {form === "delete" && (card || chosen.length > 0) && (
        <Confirm
          title={
            card
              ? t("Delete point {0}?", [card.name])
              : "Delete the selected points?"
          }
          description="They cannot be restored. Export them first if they may be needed."
          onClose={() => setForm("")}
          onConfirm={async () => {
            const result = await post("/api/rovers/points/delete", {
              ids: card ? [card.id] : chosen,
            });
            setPicked([]);
            setOpened(null);
            again();
            action.setNotice({
              severity: "info",
              text: serverMessage(result.message),
            });
            return result;
          }}
        />
      )}
      {form === "volume" && shown.length === 1 && (
        <VolumeForm
          item={shown[0]}
          others={survey.items.filter((s) => s.id !== shown[0].id)}
          lines={allLines}
          onClose={() => setForm("")}
        />
      )}
      {form === "sheet" && (
        <SheetForm
          query={String(file)}
          object={shown.length === 1 ? shown[0].name : ""}
          canEdit={canEdit}
          onClose={() => setForm("")}
        />
      )}
      {form === "link" && (
        <MapLinkForm
          initial={{
            url: own.data?.url || "",
            credit: own.data?.credit || "",
            referer: own.data?.referer || "",
          }}
          onClose={() => setForm("")}
          onSubmit={async (value) => {
            await post("/api/rovers/map", value);
            setView({ base: value.url ? "link" : "none" });
            // The page is allowed to load only what it was opened with.
            location.reload();
          }}
        />
      )}
      {form === "nspd" && (
        <NspdForm
          data={mapNspd.data}
          onClose={() => setForm("")}
          onSubmit={async (value) => {
            await post("/api/rovers/map/nspd", value);
            mapNspd.refresh();
          }}
        />
      )}
      {form === "cadastre" && (
        <CadastreForm
          data={plans.data}
          canEdit={canEdit}
          onClose={() => setForm("")}
          onChange={() => {
            plans.refresh();
            borders.refresh();
            setView({ cadastre: true });
          }}
          onSystem={() => setForm("system")}
        />
      )}
      {form === "drawings" && (
        <DrawingsForm
          data={drawings.data}
          canEdit={canEdit}
          onClose={() => setForm("")}
          onChange={(id) => {
            drawings.refresh();
            if (id) setView({ drawings: { ...view.drawings, [id]: true } });
          }}
          onSystem={() => setForm("system")}
        />
      )}
      <Dialog
        open={form === "system"}
        onClose={() => setForm("")}
        maxWidth="lg"
        fullWidth
        fullScreen={small}
        aria-label={t("Coordinate system")}
      >
        <IconButton
          aria-label={t("Close")}
          onClick={() => setForm("")}
          sx={{ position: "absolute", right: 10, top: 10 }}
        >
          <Close />
        </IconButton>
        <Coordinates
          points={every}
          onSaved={() => {
            resource.refresh();
            plans.refresh();
            borders.refresh();
          }}
        />
      </Dialog>
    </Box>
  );
}
const hide = {
  position: "absolute",
  width: 1,
  height: 1,
  maxWidth: "1px",
  maxHeight: "1px",
  overflow: "hidden",
  clipPath: "inset(50%)",
};

function CardTitle({ children, onClose }) {
  return (
    <Stack
      direction="row"
      justifyContent="space-between"
      alignItems="flex-start"
    >
      <Typography variant="h6" component="h2" sx={{ overflowWrap: "anywhere" }}>
        {children}
      </Typography>
      <IconButton size="small" aria-label={t("Close")} onClick={onClose}>
        <Close fontSize="small" />
      </IconButton>
    </Stack>
  );
}

function ParcelCard({ item, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <CardTitle onClose={onClose}>{borderName(item)}</CardTitle>
      <Typography sx={{ mb: 1 }}>
        {[
          item.area != null && t("{0} m²", [number(item.area)]),
          item.purpose,
          item.address,
        ]
          .filter(Boolean)
          .map((line) => (
            <Box key={line} component="span" sx={{ display: "block" }}>
              {line}
            </Box>
          ))}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        {item.formed
          ? t("Rosreestr data as of {0}", [
              new Date(`${item.formed}T12:00`).toLocaleDateString(getLocale()),
            ])
          : t("Rosreestr data")}
        {item.accuracy != null &&
          ` · ${t("accuracy of corners {0} m", [metres(item.accuracy, 2)])}`}
      </Typography>
      {item.number && (
        <Button
          size="small"
          variant="outlined"
          onClick={async () => setCopied(await copyText(item.number))}
        >
          {copied ? t("Copied") : t("Copy the number")}
        </Button>
      )}
    </>
  );
}

function PointCard({
  point: p,
  border,
  flat,
  canEdit,
  kinds,
  onKind,
  onClose,
  onEdit,
  onMove,
  onLine,
  onMore,
  onDelete,
  photos,
}) {
  const [copied, setCopied] = useState(0);
  const rows =
    flat && p.x != null
      ? [
          ["X", metres(p.x)],
          ["Y", metres(p.y)],
          ["H", metres(p.h)],
        ]
      : [
          [t("Latitude"), p.lat.toFixed(8)],
          [t("Longitude"), p.lon.toFixed(8)],
          ["H", metres(p.h)],
        ];
  return (
    <>
      <CardTitle onClose={onClose}>{t("Point {0}", [p.name])}</CardTitle>
      <Typography variant="body2" color="text.secondary">
        {[kindName(kinds, p.kind), p.code, p.rover, date(p.started)]
          .filter(Boolean)
          .join(" · ")}
      </Typography>
      <Box
        className="gnss-mono"
        sx={{
          my: 1.25,
          px: 1.5,
          py: 1,
          borderRadius: 2,
          bgcolor: "action.hover",
          fontSize: ".84rem",
          lineHeight: 1.7,
        }}
      >
        {rows.map(([name, value]) => (
          <Box key={name}>
            <Box component="span" sx={{ color: "text.secondary", mr: 1 }}>
              {name}
            </Box>
            {value}
          </Box>
        ))}
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        {t("Spread {0} mm in plan, {1} mm in height", [
          number(Math.round(p.spread * 1000)),
          p.spread_h == null ? "—" : number(Math.round(p.spread_h * 1000)),
        ])}
        {p.distance != null && ` · ${t("{0} to the base", [far(p.distance)])}`}
      </Typography>
      {photos}
      {flat && (
        <Button
          size="small"
          variant="outlined"
          fullWidth
          href={`/stakeout?point=${p.id}`}
          sx={{ mb: 1 }}
        >
          {t("Find on the ground")}
        </Button>
      )}
      {border && (
        <Typography variant="body2" sx={{ mb: 1.25 }}>
          {t(
            border.distance < 0.005
              ? "On the boundary of {0}"
              : border.inside
                ? "{1} m to the boundary of {0}, inside"
                : "{1} m to the boundary of {0}, outside",
            [borderName(border.item), metres(border.distance, 2)],
          )}
          {border.corner.distance < 2 && (
            <Box component="span" sx={{ display: "block" }}>
              {t("From its corner: X {0}, Y {1} m", [
                signed(border.corner.dx),
                signed(border.corner.dy),
              ])}
            </Box>
          )}
        </Typography>
      )}
      {canEdit && (
        <KindSelect
          fullWidth
          list={kinds}
          value={p.kind}
          empty="Just a point"
          label={t("What it is")}
          onChange={onKind}
          sx={{ mt: 0.5, mb: 1.25 }}
        />
      )}
      <Button
        fullWidth
        variant="contained"
        aria-label={t("Copy the coordinates of {0}", [p.name])}
        onClick={async () => (await copyText(place(p))) && setCopied(p.id)}
      >
        {copied === p.id ? t("Copied") : t("Copy")}
      </Button>
      {canEdit && (
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)",
            gap: 1,
            mt: 1,
          }}
        >
          <Button size="small" variant="outlined" onClick={onEdit}>
            {t("Edit")}
          </Button>
          <Button size="small" variant="outlined" onClick={onLine}>
            {t("Line from here")}
          </Button>
          <Button size="small" variant="outlined" onClick={onMove}>
            {t("Move")}
          </Button>
          <Button size="small" variant="outlined" onClick={onMore}>
            {t("Select more")}
          </Button>
          <Button
            size="small"
            color="error"
            onClick={onDelete}
            sx={{ gridColumn: "1 / -1" }}
          >
            {t("Delete the point")}
          </Button>
        </Box>
      )}
    </>
  );
}

const NSPD_REFERER =
  "https://nspd.gov.ru/map?theme_id=1&is_copy_url=true&active_layers=&baseLayerId=";
const NSPD_DEFAULT = [
  { key: "parcels", name: "Земельные участки из ЕГРН", id: "36048" },
  { key: "buildings", name: "Здания", id: "36049" },
  { key: "quarters", name: "Кадастровые кварталы", id: "36071" },
];

/** Rosreestr (NSPD) overlay layers: a shared referer and editable layer numbers. */
function NspdForm({ data, onClose, onSubmit }) {
  const action = useAction();
  const [referer, setReferer] = useState(data?.referer || NSPD_REFERER);
  const [layers, setLayers] = useState(
    data?.layers?.length ? data.layers : NSPD_DEFAULT,
  );
  const setLayer = (i, patch) =>
    setLayers(layers.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="md"
      fullWidth
    >
      <DialogTitle>{t("Rosreestr (NSPD) layers")}</DialogTitle>
      <DialogContent dividers>
        <Notice value={action.notice} />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            "The caster fetches these layers from the Rosreestr portal and lays them under the plan. It needs the Mintsifry certificates and a route to the portal from a Russian address. The numbers are the portal's own; change them if F12 on the portal shows other ones.",
          )}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <TextField
            fullWidth
            size="small"
            label={t("Referer")}
            value={referer}
            onChange={(e) => setReferer(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
          <Button size="small" onClick={() => setReferer(NSPD_REFERER)}>
            {t("Default")}
          </Button>
        </Stack>
        {layers.map((l, i) => (
          <Stack key={i} direction="row" spacing={1} sx={{ mb: 1 }}>
            <TextField
              size="small"
              label={t("Name")}
              value={l.name}
              onChange={(e) => setLayer(i, { name: e.target.value })}
              sx={{ flex: 1 }}
              slotProps={{ htmlInput: { maxLength: 60 } }}
            />
            <TextField
              size="small"
              label={t("Layer number")}
              value={l.id}
              onChange={(e) =>
                setLayer(i, {
                  id: e.target.value.replace(/\D/g, "").slice(0, 8),
                })
              }
              sx={{ width: 150 }}
            />
            <IconButton
              aria-label={t("Delete")}
              onClick={() => setLayers(layers.filter((_, n) => n !== i))}
            >
              <Close fontSize="small" />
            </IconButton>
          </Stack>
        ))}
        {layers.length < 8 && (
          <Button
            size="small"
            onClick={() =>
              setLayers([
                ...layers,
                { key: "l" + Date.now().toString(36), name: "", id: "" },
              ])
            }
          >
            {t("Add a layer")}
          </Button>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={action.busy}>
          {t("Cancel")}
        </Button>
        <Button
          variant="contained"
          disabled={action.busy}
          onClick={() =>
            action.run(
              () =>
                onSubmit({
                  referer,
                  layers: layers
                    .filter((l) => l.id && l.name)
                    .map((l, i) => ({
                      key: /^[a-z0-9]+$/.test(l.key || "") ? l.key : "l" + i,
                      name: l.name,
                      id: l.id,
                    })),
                }),
              onClose,
            )
          }
        >
          {t("Save changes")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** The owner sets a base map under the plan: tiles or WMS, direct or through the caster. */
function MapLinkForm({ initial, onClose, onSubmit }) {
  const [value, setValue] = useState(initial);
  const action = useAction();
  const field = (key, label, help, props = {}) => (
    <TextField
      fullWidth
      size="small"
      label={t(label)}
      value={value[key]}
      helperText={t(help)}
      onChange={(e) => setValue({ ...value, [key]: e.target.value })}
      sx={{ mb: 2 }}
      {...props}
    />
  );
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="md"
      fullWidth
    >
      <DialogTitle>{t("Map by a link")}</DialogTitle>
      <DialogContent dividers>
        <Notice value={action.notice} />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            "A background under the plan. Tiles: https://…/{z}/{x}/{y}.png. WMS: a GetMap link with BBOX={bbox}, CRS=EPSG:3857, WIDTH=256 and HEIGHT=256. If the map answers only its own site (the Rosreestr portal), fill in the referer and the caster will fetch the tiles itself.",
          )}
        </Typography>
        {field("url", "Link", "Leave empty to switch the map off.", {
          multiline: true,
          minRows: 2,
          slotProps: { htmlInput: { maxLength: 1000 } },
        })}
        {field(
          "referer",
          "Referer",
          "For a map that answers only its own site, put its address here. Leave empty for ordinary maps.",
          { slotProps: { htmlInput: { maxLength: 300 } } },
        )}
        {field("credit", "Whose map it is", "Shown in the corner of the map.", {
          slotProps: { htmlInput: { maxLength: 120 } },
        })}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={action.busy}>
          {t("Cancel")}
        </Button>
        <Button
          variant="contained"
          disabled={action.busy}
          onClick={() => action.run(() => onSubmit(value), onClose)}
        >
          {t("Save changes")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const switches = [
  ["lines", "Lines and areas"],
  ["sides", "Lengths of sides"],
  ["names", "Numbers of points"],
  ["others", "Neighbouring objects"],
  ["rovers", "Rovers now"],
  ["track", "Track of the rover"],
  ["bases", "Base stations"],
];
function LayersPanel({
  view,
  onView,
  own,
  isAdmin,
  nspd,
  plans,
  onLink,
  onNspd,
  onCadastre,
  drawings,
  allDrawings,
  onDrawings,
  rovers,
  walk,
  onWalk,
  ways,
  onClose,
  sx,
}) {
  const overlayOn = (nspd?.layers || []).some((l) => view.nspd?.[l.key]);
  return (
    <Paper
      variant="outlined"
      role="region"
      aria-label={t("Layers")}
      sx={{ ...sx, p: 2, maxHeight: "calc(100% - 180px)", overflowY: "auto" }}
    >
      <CardTitle onClose={onClose}>{t("Layers")}</CardTitle>
      <TextField
        select
        fullWidth
        size="small"
        label={t("Map")}
        value={view.base === "link" && !own?.url ? "none" : view.base}
        onChange={(e) => onView({ base: e.target.value })}
        sx={{ mt: 1.5 }}
      >
        <MenuItem value="none">{t("Without a map")}</MenuItem>
        <MenuItem value="osm">OpenStreetMap</MenuItem>
        {own?.url && (
          <MenuItem value="link">{own.credit || t("Map by a link")}</MenuItem>
        )}
      </TextField>
      {(view.base !== "none" || overlayOn) && (
        <>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 1 }}>
            <Typography variant="body2">
              {t("Visibility of the map")}
            </Typography>
            <Slider
              size="small"
              min={20}
              max={100}
              step={10}
              value={view.opacity}
              aria-label={t("Visibility of the map")}
              onChange={(_, opacity) => onView({ opacity })}
            />
          </Stack>
          <Typography variant="caption" color="text.secondary" component="p">
            {t(
              (own?.referer && view.base === "link") || overlayOn
                ? "The map goes through the caster: the map server sees the address of the caster, not of the browser. It is a background, not a source of coordinates."
                : "The map comes from the Internet: its server sees the place you look at and the address of the cabinet. It is a background, not a source of coordinates.",
            )}
          </Typography>
        </>
      )}
      {isAdmin && (
        <Button size="small" onClick={onLink}>
          {t("Map by a link")}
        </Button>
      )}
      <Box sx={{ borderTop: 1, borderColor: "divider", mt: 1, pt: 1 }}>
        {plans?.length > 0 && (
          <Stack
            component="label"
            direction="row"
            alignItems="center"
            justifyContent="space-between"
          >
            <Typography variant="body2">{t("Rosreestr boundaries")}</Typography>
            <Switch
              size="small"
              checked={view.cadastre}
              onChange={(e) => onView({ cadastre: e.target.checked })}
            />
          </Stack>
        )}
        <Button size="small" variant="outlined" onClick={onCadastre}>
          {plans?.length
            ? t("Rosreestr files: {0}", [number(plans.length)])
            : t("Add Rosreestr boundaries")}
        </Button>
      </Box>
      <Box sx={{ borderTop: 1, borderColor: "divider", mt: 1, pt: 1 }}>
        {drawings.map((p) => (
          <Stack
            key={p.id}
            component="label"
            direction="row"
            alignItems="center"
            justifyContent="space-between"
          >
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {p.name}
            </Typography>
            <Switch
              size="small"
              checked={view.drawings?.[p.id] !== false}
              onChange={(e) =>
                onView({
                  drawings: { ...view.drawings, [p.id]: e.target.checked },
                })
              }
            />
          </Stack>
        ))}
        {drawings.some((p) => view.drawings?.[p.id] !== false) && (
          <Stack direction="row" spacing={2} alignItems="center">
            <Typography variant="body2">
              {t("Visibility of old plans")}
            </Typography>
            <Slider
              size="small"
              min={20}
              max={100}
              step={10}
              value={view.planOpacity}
              aria-label={t("Visibility of old plans")}
              onChange={(_, planOpacity) => onView({ planOpacity })}
            />
          </Stack>
        )}
        <Button size="small" variant="outlined" onClick={onDrawings}>
          {allDrawings?.length
            ? t("Old plans: {0}", [number(allDrawings.length)])
            : t("Add an old plan (DWG, DXF)")}
        </Button>
      </Box>
      {(nspd?.referer || isAdmin) && (
        <Box sx={{ borderTop: 1, borderColor: "divider", mt: 1, pt: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 650, mb: 0.5 }}>
            {t("Rosreestr (NSPD)")}
          </Typography>
          {overlayOn && nspd.problem && (
            <Alert severity="warning" sx={{ mb: 1 }}>
              {serverMessage(nspd.problem)}
            </Alert>
          )}
          {nspd?.referer &&
            (nspd.layers || []).map((l) => (
              <Stack
                key={l.key}
                component="label"
                direction="row"
                alignItems="center"
                justifyContent="space-between"
              >
                <Typography variant="body2">{l.name || l.id}</Typography>
                <Switch
                  size="small"
                  checked={!!view.nspd?.[l.key]}
                  onChange={(e) =>
                    onView({
                      nspd: { ...view.nspd, [l.key]: e.target.checked },
                    })
                  }
                />
              </Stack>
            ))}
          {isAdmin && (
            <Button
              size="small"
              variant="outlined"
              onClick={onNspd}
              sx={{ mt: 0.5 }}
            >
              {nspd?.referer
                ? t("Set up Rosreestr (NSPD) layers")
                : t("Add Rosreestr (NSPD) layers")}
            </Button>
          )}
        </Box>
      )}
      <Box sx={{ borderTop: 1, borderColor: "divider", mt: 1, pt: 1 }}>
        {switches.map(([key, name]) => (
          <Stack
            key={key}
            component="label"
            direction="row"
            alignItems="center"
            justifyContent="space-between"
          >
            <Typography variant="body2">{t(name)}</Typography>
            <Switch
              size="small"
              checked={view[key]}
              onChange={(e) => onView({ [key]: e.target.checked })}
            />
          </Stack>
        ))}
      </Box>
      {view.track && (
        <Walk
          view={view}
          onView={onView}
          rovers={rovers}
          walk={walk}
          onWalk={onWalk}
          ways={ways}
        />
      )}
    </Paper>
  );
}

const today = () => {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
};
const lasted = (seconds) =>
  seconds < 60
    ? t("{0} s", [number(Math.round(seconds))])
    : seconds < 3600
      ? t("{0} min", [number(Math.round(seconds / 60))])
      : t("{0} h {1} min", [
          number(Math.floor(seconds / 3600)),
          number(Math.round((seconds % 3600) / 60)),
        ]);

/** Whose way is shown, what its colours mean and what it adds up to. */
function Walk({ view, onView, rovers, walk, onWalk, ways }) {
  const theme = useTheme(),
    light = view.base !== "none" || theme.palette.mode === "light",
    items = ways.data?.items || [],
    group = useRef(null);
  // The panel is long: what has just appeared must be seen.
  useEffect(() => group.current.scrollIntoView({ block: "nearest" }), []);
  const legend =
    view.tone === "time"
      ? TIMES.map(([until, day, night], i) => [
          light ? day : night,
          i === TIMES.length - 1
            ? t("longer than {0}", [lasted(TIMES[i - 1][0])])
            : t("up to {0}", [lasted(until)]),
        ])
      : [
          [SOLUTIONS[2], "FIX"],
          [SOLUTIONS[1], "FLOAT"],
          [SOLUTIONS[0], t("without corrections")],
        ];
  const choice = (label, value, onChange, options) => (
    <TextField
      select
      fullWidth
      size="small"
      label={t(label)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      sx={{ mt: 1.25 }}
    >
      {options.map(([key, name]) => (
        <MenuItem key={key} value={key}>
          {name}
        </MenuItem>
      ))}
    </TextField>
  );
  return (
    <Box
      ref={group}
      role="group"
      aria-label={t("Track of the rover")}
      sx={{ borderTop: 1, borderColor: "divider", mt: 1, pt: 1 }}
    >
      <Typography variant="body2" sx={{ fontWeight: 650 }}>
        {t("Track of the rover")}
      </Typography>
      {choice("Colour", view.tone, (tone) => onView({ tone }), [
        ["quality", t("By the solution")],
        ["time", t("By the time at a place")],
      ])}
      {choice(
        "Time",
        walk.day ? "day" : "object",
        (value) => onWalk({ day: value === "day" ? today() : "" }),
        [
          ["object", t("While the object was measured")],
          ["day", t("A chosen day")],
        ],
      )}
      {walk.day && (
        <TextField
          type="date"
          fullWidth
          size="small"
          label={t("Date")}
          value={walk.day}
          onChange={(e) => e.target.value && onWalk({ day: e.target.value })}
          slotProps={{
            inputLabel: { shrink: true },
            htmlInput: { max: today() },
          }}
          sx={{ mt: 1.25 }}
        />
      )}
      {rovers.length > 1 &&
        choice(
          "Rover",
          walk.rover || "all",
          (rover) => onWalk({ rover: rover === "all" ? "" : rover }),
          [["all", t("All rovers")], ...rovers.map((r) => [r.id, r.username])],
        )}
      <Stack
        direction="row"
        flexWrap="wrap"
        useFlexGap
        sx={{ mt: 1.25, columnGap: 1.5, rowGap: 0.25 }}
      >
        {legend.map(([tone, name]) => (
          <Stack key={name} direction="row" alignItems="center" spacing={0.75}>
            <Box
              sx={{ width: 11, height: 11, borderRadius: "50%", bgcolor: tone }}
            />
            <Typography variant="caption">{name}</Typography>
          </Stack>
        ))}
      </Stack>
      {items.map((way) => {
        const { fixed, float, other } = way.seconds,
          all = fixed + float + other;
        return (
          <Typography key={way.rover_id} variant="body2" sx={{ mt: 1 }}>
            <b>{way.rover}</b>:{" "}
            {[
              lasted(all),
              t("{0} m", [number(way.metres)]),
              all && `FIX ${number(Math.round((100 * fixed) / all))} %`,
            ]
              .filter(Boolean)
              .join(", ")}
          </Typography>
        );
      })}
      {!items.length && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t(
            ways.loading
              ? "Loading…"
              : "No track for this time. It is kept while the recording of points is on.",
          )}
        </Typography>
      )}
    </Box>
  );
}

/** What is written along a line: saved by Enter or by leaving the field. */
function NoteField({ value, onSave }) {
  const [text, setText] = useState(value);
  const save = () => text.trim() !== value && onSave(text.trim());
  return (
    <TextField
      fullWidth
      size="small"
      label={t("Diameter, material, depth")}
      placeholder={t("d-110 PE, -1.8")}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.target.blur();
      }}
      slotProps={{ htmlInput: { maxLength: 60 } }}
      sx={{ mb: 1.5 }}
    />
  );
}

function PointTable({
  points,
  kinds,
  shown,
  flat,
  canEdit,
  picked,
  onPicked,
  onOpen,
}) {
  const all = points.length > 0 && picked.length === points.length;
  return (
    <>
      {canEdit && points.length > 1 && (
        <Button
          size="small"
          onClick={() => onPicked(all ? [] : points.map((r) => r.id))}
        >
          {all ? t("Clear the selection") : t("Select all")}
        </Button>
      )}
      <DataTable
        rows={points}
        empty="Nothing found"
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
                      checked={picked.includes(r.id)}
                      slotProps={{
                        input: { "aria-label": t("Select {0}", [r.name]) },
                      }}
                      onChange={(e) =>
                        onPicked(
                          e.target.checked
                            ? [...picked, r.id]
                            : picked.filter((x) => x !== r.id),
                        )
                      }
                    />
                  ),
                },
              ]
            : []),
          { key: "name", label: "Point" },
          ...(shown.length > 1
            ? [
                {
                  key: "survey_id",
                  label: "Object",
                  render: (r) => {
                    const own = shown.find((s) => s.id === r.survey_id);
                    return own ? objectTitle(own) : "—";
                  },
                },
              ]
            : []),
          {
            key: "kind",
            label: "What it is",
            render: (r) => kindName(kinds, r.kind) || "—",
          },
          { key: "code", label: "Line", render: (r) => r.code || "—" },
          { key: "note", label: "Caption", render: (r) => r.note || "—" },
          ...(points.some((r) => r.photos?.length)
            ? [
                {
                  key: "photos",
                  label: "Photos",
                  render: (r) => r.photos?.length || "—",
                },
              ]
            : []),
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
          { key: "rover", label: "Rover" },
          { key: "started", label: "Time", render: (r) => date(r.started) },
        ]}
        actions={(r) => (
          <Button
            size="small"
            aria-label={t("Show point {0}", [r.name])}
            onClick={() => onOpen(r.id)}
          >
            {t("Show")}
          </Button>
        )}
      />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t(
          "Points and tracks are kept in the caster's backups. The spread shows how well the readings agree, not how close they are to the true place. The height is above sea level by the model of the receiver, until it is tied to a known mark.",
        )}
      </Typography>
    </>
  );
}
