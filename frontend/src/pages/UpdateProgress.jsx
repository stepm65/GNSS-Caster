import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";
import CheckCircle from "@mui/icons-material/CheckCircle";
import ErrorOutline from "@mui/icons-material/ErrorOutline";
import RadioButtonUnchecked from "@mui/icons-material/RadioButtonUnchecked";
import Autorenew from "@mui/icons-material/Autorenew";
import { api } from "../api";
import { t } from "../i18n";

export const busyStates = ["queued", "checking", "downloading", "installing"];

const stages = () => [
  ["checking", t("Checking the release and free space")],
  ["downloading", t("Downloading")],
  ["verifying", t("Checking the signature")],
  ["snapshot", t("Stopping the caster and saving a copy for rollback")],
  ["dependencies", t("Checking program libraries")],
  ["configuration", t("Installing new files")],
  ["migration", t("Checking the database")],
  ["health", t("Starting the caster and checking that it works")],
];

const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.max(0, Math.floor(seconds % 60))).padStart(2, "0")}`;

// During the installation the cabinet itself is stopped, so the stages come
// from a small file that the web server hands out on its own.
export function useLiveJob(job) {
  const [live, setLive] = useState(null);
  const id = job?.progress_id,
    busy = busyStates.includes(job?.status);
  useEffect(() => {
    if (!id || !busy) return;
    let active = true,
      timer;
    const load = async () => {
      try {
        const response = await fetch(`/update-progress/${id}.json`, {
          cache: "no-store",
          credentials: "omit",
          signal: AbortSignal.timeout(5000),
        });
        const data = response.ok ? await response.json() : null;
        if (active && data?.started_at) setLive({ ...data, id });
        if (data && !busyStates.includes(data.status)) return;
      } catch {
        // The web server restarts as well; the next attempt will tell.
      }
      if (active) timer = setTimeout(load, 1500);
    };
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, busy]);
  // The answer of the cabinet is final; until then the file is fresher.
  return busy && live?.id === id ? { ...job, ...live } : job;
}

function Row({ icon, name, note, time, muted }) {
  return (
    <Stack
      component="li"
      direction="row"
      spacing={1.5}
      sx={{ py: 1, opacity: muted ? 0.6 : 1 }}
    >
      <Box sx={{ display: "flex", pt: 0.1 }}>{icon}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: note ? 650 : 500 }}>{name}</Typography>
        {note && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ overflowWrap: "anywhere" }}
          >
            {note}
          </Typography>
        )}
      </Box>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ fontVariantNumeric: "tabular-nums" }}
      >
        {time}
      </Typography>
    </Stack>
  );
}

function Log() {
  const [lines, setLines] = useState(null),
    [error, setError] = useState("");
  return (
    <Box sx={{ mt: 1.5 }}>
      <Button
        size="small"
        onClick={() => {
          if (lines) return setLines(null);
          setError("");
          api("/api/system/updates/log")
            .then((r) => setLines(r.lines))
            .catch((e) => setError(e.message));
        }}
      >
        {lines ? t("Hide the log") : t("Show the log")}
      </Button>
      {error && <Alert severity="warning">{error}</Alert>}
      {lines && (
        <Box
          component="pre"
          tabIndex={0}
          role="region"
          aria-label={t("Update log")}
          sx={{
            maxHeight: 320,
            overflow: "auto",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            fontSize: ".78rem",
            p: 1.5,
            m: 0,
            mt: 1,
            border: 1,
            borderColor: "divider",
            borderRadius: 2,
          }}
        >
          {lines.length ? lines.join("\n") : t("The log is empty.")}
        </Box>
      )}
    </Box>
  );
}

export function UpdateProgress({ job, offline }) {
  const active = busyStates.includes(job.status),
    seen = useRef(false),
    [, tick] = useState(0);
  if (active) seen.current = true;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
  // The open page belongs to the old version: its files are already replaced.
  const reload = job.status === "succeeded" && seen.current && !offline;
  useEffect(() => {
    if (!reload) return;
    const timer = setTimeout(() => location.reload(), 4000);
    return () => clearTimeout(timer);
  }, [reload]);

  // The clocks of the caster and of this computer may differ.
  const received = useRef({});
  if (received.current.at !== job.updated_at)
    received.current = { at: job.updated_at, here: Date.now() / 1000 };
  const now =
    active && job.updated_at
      ? job.updated_at + Date.now() / 1000 - received.current.here
      : job.finished_at || job.updated_at || job.started_at;
  const done = new Map((job.steps || []).map((s) => [s.name, s]));
  const failed = ["failed", "interrupted", "rolled_back"].includes(job.status);
  const list = stages();
  if (done.has("rollback"))
    list.push(["rollback", t("Restoring the previous version")]);
  const finished = list.filter(([key]) => done.get(key)?.finished_at).length;
  const lastBefore = [...(job.steps || [])]
    .reverse()
    .find((s) => s.name !== "rollback")?.name;
  return (
    <Box
      sx={{ border: 1, borderColor: "divider", borderRadius: 3, p: 2.5 }}
      role="region"
      aria-label={t("Update progress")}
    >
      <Stack direction="row" justifyContent="space-between" spacing={2}>
        <Typography variant="h6" component="h2">
          {active
            ? t("Updating to {0}", [job.tag])
            : t("Last update: {0}", [job.tag])}
        </Typography>
        <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>
          {clock(now - job.started_at)}
        </Typography>
      </Stack>
      {active && (
        <>
          <LinearProgress
            variant="determinate"
            value={(100 * finished) / list.length}
            aria-label={t("Update progress")}
            sx={{ my: 1.5, height: 6, borderRadius: 3 }}
          />
          <Typography variant="body2" color="text.secondary">
            {offline
              ? t(
                  "The cabinet is stopped for the installation. This is normal: do not reload the page or switch the device off.",
                )
              : t("Do not switch the device off.")}
          </Typography>
        </>
      )}
      <Box component="ul" sx={{ listStyle: "none", p: 0, my: 1.5 }}>
        {list.map(([key, name]) => {
          const step = done.get(key),
            running = active && step && !step.finished_at,
            broken = failed && key === lastBefore;
          return (
            <Row
              key={key}
              muted={!step}
              name={name}
              note={
                running
                  ? job.detail || t("Working…")
                  : broken
                    ? t("The update stopped here")
                    : ""
              }
              time={
                step
                  ? clock(
                      Math.max(0, (step.finished_at || now) - step.started_at),
                    )
                  : ""
              }
              icon={
                running ? (
                  <Autorenew
                    color="primary"
                    sx={{
                      "@media (prefers-reduced-motion: no-preference)": {
                        animation: "gnss-turn 1.4s linear infinite",
                      },
                      "@keyframes gnss-turn": {
                        to: { transform: "rotate(360deg)" },
                      },
                    }}
                  />
                ) : broken ? (
                  <ErrorOutline color="error" />
                ) : step ? (
                  <CheckCircle color="success" />
                ) : (
                  <RadioButtonUnchecked color="disabled" />
                )
              }
            />
          );
        })}
      </Box>
      {!active && (
        <Alert severity={job.status === "succeeded" ? "success" : "warning"}>
          {t(job.message)}
          {reload && ` ${t("The page will reload by itself.")}`}
        </Alert>
      )}
      {!offline && <Log />}
    </Box>
  );
}
