import { t, getLocale, serverMessage } from "../i18n";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import ExpandMore from "@mui/icons-material/ExpandMore";
import { api } from "../api";
import { useResource } from "../hooks";
import {
  Empty,
  GridBox,
  Metric,
  Notice,
  PageTitle,
  Panel,
  ResourceState,
  Status,
  date,
  number,
} from "../components";
import { describe, group, patternsFor } from "../journal";

const periods = [
  ["1", "Last 24 hours"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["", "All the time"],
  ["dates", "Choose dates"],
];
const levels = [
  ["", "Everything"],
  ["problems", "Warnings and errors"],
  ["errors", "Only errors"],
];
const sections = [
  ["", "All sections"],
  ["bluetooth,serial,station", "Receivers and stations"],
  ["ntrip", "Rovers"],
  ["auth", "Sign-in and accounts"],
  ["maintenance,power", "Backups and maintenance"],
  ["tls", "Certificates"],
  ["audit", "Changes of settings"],
];
const names = {
  bluetooth: "Receivers and stations",
  serial: "Receivers and stations",
  station: "Receivers and stations",
  ntrip: "Rovers",
  auth: "Sign-in and accounts",
  maintenance: "Backups and maintenance",
  power: "Backups and maintenance",
  tls: "Certificates",
  audit: "Changes of settings",
  telegram: "Telegram bot",
  system: "Power and network",
};
const words = { INFO: "Event", WARNING: "Attention", ERROR: "Error" };
const empty = {
  period: "7",
  from: "",
  to: "",
  level: "",
  module: "",
  user: "",
  q: "",
  technical: false,
};
const day = (value, plus = 0) => {
  const at = new Date(`${value}T00:00:00`);
  at.setDate(at.getDate() + plus);
  return Math.floor(at.getTime() / 1000);
};
function build(filter, now) {
  const params = new URLSearchParams();
  if (filter.period === "dates") {
    if (filter.from) params.set("since", day(filter.from));
    if (filter.to) params.set("until", day(filter.to, 1));
  } else if (filter.period)
    params.set("since", now - Number(filter.period) * 86400);
  for (const key of ["level", "module", "user"])
    if (filter[key]) params.set(key, filter[key]);
  if (filter.q.trim()) {
    params.set("q", filter.q.trim());
    patternsFor(filter.q).forEach((like) => params.append("like", like));
  }
  if (filter.technical) params.set("technical", "1");
  return params.toString();
}
const clock = (at) =>
  new Date(at * 1000).toLocaleTimeString(getLocale(), {
    hour: "2-digit",
    minute: "2-digit",
  });
const sameDay = (a, b) =>
  new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString();

function Entry({ entry, fresh }) {
  const [open, setOpen] = useState(false);
  const many = entry.count > 1;
  return (
    <Box
      component="li"
      sx={{
        borderTop: "1px solid",
        borderColor: "divider",
        py: 0.5,
        "@keyframes arrived": { from: { backgroundColor: "action.selected" } },
        "@media (prefers-reduced-motion: no-preference)": {
          animation: fresh ? "arrived 2.5s ease-out" : undefined,
        },
      }}
    >
      <Button
        fullWidth
        color="inherit"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr auto",
            md: "165px 110px minmax(0,1fr) 190px 24px",
          },
          gap: { xs: 0.5, md: 2 },
          alignItems: "center",
          textAlign: "left",
          borderRadius: 2,
          fontWeight: 400,
          px: 1,
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {date(entry.last)}
        </Typography>
        <Box sx={{ justifySelf: { xs: "end", md: "start" } }}>
          <Status value={entry.level} text={words[entry.level]} />
        </Box>
        <Box sx={{ gridColumn: { xs: "1 / -1", md: "auto" }, minWidth: 0 }}>
          <Typography
            variant="body2"
            color="text.primary"
            sx={{ overflowWrap: "anywhere" }}
          >
            {entry.text}
          </Typography>
          {many && (
            <Typography variant="body2" color="text.secondary">
              {sameDay(entry.first, entry.last)
                ? t("{0} times, from {1} to {2}", [
                    number(entry.count),
                    clock(entry.first),
                    clock(entry.last),
                  ])
                : t("{0} times since {1}", [
                    number(entry.count),
                    date(entry.first),
                  ])}
            </Typography>
          )}
        </Box>
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ display: { xs: "none", md: "block" } }}
        >
          {t(names[entry.module] || entry.module)}
        </Typography>
        <ExpandMore
          fontSize="small"
          sx={{
            display: { xs: "none", md: "block" },
            transform: open ? "rotate(180deg)" : "none",
          }}
        />
      </Button>
      <Collapse in={open} unmountOnExit>
        <Stack spacing={1.5} sx={{ px: 1, pb: 2, pt: 1 }}>
          {entry.reason && (
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {t("Reason: {0}", [serverMessage(entry.reason)])}
            </Typography>
          )}
          {entry.hint && (
            <Alert
              severity="info"
              action={
                entry.link && (
                  <Button size="small" href={entry.link.href}>
                    {t(entry.link.text)}
                  </Button>
                )
              }
            >
              {t(entry.hint)}
            </Alert>
          )}
          {entry.ip && (
            <Typography variant="body2">
              {t("From the address {0}", [entry.ip])}
            </Typography>
          )}
          <Box>
            <Typography variant="body2" color="text.secondary">
              {t("Technical record")}
            </Typography>
            <Box
              component="pre"
              tabIndex={0}
              sx={{
                m: 0,
                mt: 0.5,
                p: 1.5,
                borderRadius: 2,
                bgcolor: "action.hover",
                fontSize: ".75rem",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                maxHeight: 240,
                overflow: "auto",
              }}
            >
              {entry.rows
                .slice(0, 20)
                .map(
                  (row) =>
                    `${date(row.timestamp)}  ${row.level}  ${row.module}  ${row.message}`,
                )
                .join("\n")}
            </Box>
          </Box>
        </Stack>
      </Collapse>
    </Box>
  );
}
export default function Journal() {
  const [filter, setFilter] = useState(empty),
    [query, setQuery] = useState(""),
    [now, setNow] = useState(() => Math.floor(Date.now() / 1000)),
    [older, setOlder] = useState({ items: [], more: null }),
    [paused, setPaused] = useState(false),
    [fresh, setFresh] = useState([]),
    [held, setHeld] = useState([]),
    [lost, setLost] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  useEffect(() => {
    if (query === filter.q) return;
    const timer = setTimeout(() => change({ q: query }), 400);
    return () => clearTimeout(timer);
  }, [query]);
  function change(value) {
    setNow(Math.floor(Date.now() / 1000));
    startOver();
    setFilter((old) => ({ ...old, ...value }));
  }
  function startOver() {
    setOlder({ items: [], more: null });
    setFresh([]);
    setHeld([]);
    setError(null);
  }
  const params = useMemo(() => build(filter, now), [filter, now]),
    resource = useResource(`/api/logs/page?${params}&limit=200`, 0),
    summary = useResource("/api/logs/summary", 60000),
    data = resource.data,
    sum = summary.data;
  // The feed asks only for entries newer than the last one it has seen.
  const live = !(filter.period === "dates" && filter.to),
    pausedNow = useRef(false);
  pausedNow.current = paused;
  useEffect(() => {
    if (!data || !live) return;
    let active = true,
      timer,
      last = data.newest;
    async function look() {
      let wait = 3000;
      if (!document.hidden)
        try {
          const page = await api(
            `/api/logs/page?${params}&limit=200&after=${last}`,
            { background: true },
          );
          if (!active) return;
          setLost(false);
          if (page.items.length) {
            last = page.items[0].id;
            const add = (old) => [...page.items, ...old].slice(0, 1000);
            (pausedNow.current ? setHeld : setFresh)(add);
            if (page.more) wait = 300;
          }
        } catch (problem) {
          if (!active || problem.status === 401) return;
          setLost(true);
          wait = 10000;
        }
      if (active) timer = setTimeout(look, wait);
    }
    timer = setTimeout(look, 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [data, params, live]);
  function proceed() {
    setFresh((old) => [...held, ...old].slice(0, 1000));
    setHeld([]);
    setPaused(false);
  }
  const rows = useMemo(() => {
    const known = new Map();
    for (const row of [...fresh, ...(data?.items || []), ...older.items])
      known.set(row.id, row);
    return [...known.values()].sort(
      (a, b) => b.timestamp - a.timestamp || b.id - a.id,
    );
  }, [data, older, fresh]);
  const newest = useMemo(() => new Set(fresh.map((row) => row.id)), [fresh]);
  const entries = useMemo(() => group(rows), [rows, getLocale()]),
    more = older.more ?? data?.more,
    lastError = sum?.last_error,
    filtered = JSON.stringify(filter) !== JSON.stringify(empty);
  async function loadMore() {
    setBusy(true);
    setError(null);
    try {
      const page = await api(
        `/api/logs/page?${params}&limit=200&before=${rows.at(-1).id}`,
      );
      setOlder((old) => ({
        items: [...old.items, ...page.items],
        more: page.more,
      }));
    } catch (problem) {
      setError({ text: problem.message, status: problem.status });
    } finally {
      setBusy(false);
    }
  }
  const select = (key, label, options, width = 190) => (
    <TextField
      select
      size="small"
      label={t(label)}
      value={filter[key]}
      onChange={(e) => change({ [key]: e.target.value })}
      sx={{ minWidth: width, flex: { xs: "1 1 100%", sm: "0 1 auto" } }}
      slotProps={{
        inputLabel: { shrink: true },
        select: { displayEmpty: true },
      }}
    >
      {options.map(([value, name, literal]) => (
        <MenuItem key={value} value={value}>
          {literal ? name : t(name)}
        </MenuItem>
      ))}
    </TextField>
  );
  return (
    <>
      <PageTitle
        title={t("Event logs")}
        eyebrow={t("MAINTENANCE")}
        description={t(
          "What happened to the stations, rovers and settings, and what to do about it.",
        )}
        action={
          <Button
            variant="outlined"
            href={`/api/logs/export?${params}&limit=10000`}
          >
            {t("Export CSV")}
          </Button>
        }
      />
      <ResourceState resource={summary} />
      {sum && (
        <Box sx={{ mb: 3 }}>
          <GridBox columns={4}>
            <Metric
              label={t("Errors in 24 hours")}
              value={number(sum.error_24h)}
              caption={sum.error_24h ? "" : t("All is well")}
            />
            <Metric
              label={t("Warnings in 24 hours")}
              value={number(sum.warning_24h)}
            />
            <Metric
              label={t("Events in 24 hours")}
              value={number(sum.recent_24h)}
            />
            <Metric
              label={t("Records in total")}
              value={number(sum.total_logs)}
              caption={t("Kept for {0} days, actions of people for {1}", [
                sum.retention_days,
                sum.audit_retention_days,
              ])}
            />
          </GridBox>
          {lastError && (
            <Alert
              severity="error"
              sx={{ mt: 2.5 }}
              action={
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    setQuery("");
                    change({ ...empty, period: "", level: "errors" });
                  }}
                >
                  {t("Show errors")}
                </Button>
              }
            >
              {t("Last error: {0}", [date(lastError.timestamp)])} ·{" "}
              {describe(lastError).text}
            </Alert>
          )}
        </Box>
      )}
      <Panel>
        <Stack
          direction="row"
          useFlexGap
          flexWrap="wrap"
          spacing={2}
          alignItems="center"
          sx={{ mb: 2 }}
        >
          {select("period", "Period", periods)}
          {filter.period === "dates" &&
            [
              ["from", "From"],
              ["to", "To"],
            ].map(([key, name]) => (
              <TextField
                key={key}
                size="small"
                type="date"
                label={t(name)}
                value={filter[key]}
                onChange={(e) => change({ [key]: e.target.value })}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            ))}
          {select("level", "Importance", levels)}
          {select("module", "Section", sections, 220)}
          {select("user", "Who", [
            ["", "Anyone"],
            ...(sum?.users || []).map((name) => [name, name, true]),
          ])}
          <TextField
            size="small"
            label={t("Search the whole journal")}
            placeholder={t("Words, a name or an IP address")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            sx={{ flex: "1 1 260px" }}
          />
        </Stack>
        <Stack
          direction="row"
          useFlexGap
          flexWrap="wrap"
          spacing={2}
          alignItems="center"
          justifyContent="space-between"
          sx={{ mb: 1 }}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="body2" color="text.secondary">
              {data ? t("Found: {0}", [number(data.total + fresh.length)]) : ""}
            </Typography>
            {filtered && (
              <Chip
                size="small"
                variant="outlined"
                label={t("Reset filters")}
                onClick={() => {
                  setQuery("");
                  change(empty);
                }}
              />
            )}
          </Stack>
          <Stack
            direction="row"
            useFlexGap
            flexWrap="wrap"
            alignItems="center"
            spacing={1}
          >
            {live && data && (
              <>
                <Chip
                  size="small"
                  variant="outlined"
                  color={lost ? "error" : paused ? "warning" : "success"}
                  label={
                    lost
                      ? t("No connection, trying again")
                      : paused
                        ? t("Paused")
                        : t("Live")
                  }
                />
                <Button
                  size="small"
                  onClick={paused ? proceed : () => setPaused(true)}
                >
                  {paused
                    ? held.length
                      ? t("Show new: {0}", [number(held.length)])
                      : t("Continue output")
                    : t("Pause")}
                </Button>
              </>
            )}
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={filter.technical}
                  onChange={(e) => change({ technical: e.target.checked })}
                />
              }
              label={t("Technical records too")}
              slotProps={{ typography: { variant: "body2" } }}
            />
            <Button
              onClick={() => {
                startOver();
                resource.refresh();
                summary.refresh();
              }}
            >
              {t("Refresh")}
            </Button>
          </Stack>
        </Stack>
        <ResourceState resource={resource} />
        <Notice value={error} />
        {entries.length > 0 ? (
          <Box
            component="ul"
            aria-label={t("Event logs")}
            sx={{ listStyle: "none", m: 0, p: 0 }}
          >
            {entries.map((entry) => (
              <Entry
                key={entry.key}
                entry={entry}
                fresh={newest.has(entry.id)}
              />
            ))}
          </Box>
        ) : (
          data && (
            <Empty
              title="Nothing found"
              text={
                filtered
                  ? "Choose a longer period or reset the filters."
                  : "New events will appear here."
              }
            />
          )
        )}
        {more && rows.length > 0 && (
          <Box sx={{ mt: 2, textAlign: "center" }}>
            <Button variant="outlined" disabled={busy} onClick={loadMore}>
              {busy ? t("Loading…") : t("Show earlier")}
            </Button>
          </Box>
        )}
      </Panel>
    </>
  );
}
