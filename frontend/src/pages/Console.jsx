import { t, getLocale, serverMessage } from "../i18n";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { api } from "../api";
import { Confirm, DataTable, Panel } from "../components";
import {
  append,
  counts,
  frameName,
  matcher,
  parseFrame,
  parseLine,
  visible,
} from "../console";
const modes = [
  ["raw", "Everything (RAW)"],
  ["nmea", "NMEA"],
  ["replies", "Receiver replies"],
  ["rtcm", "RTCM corrections"],
];
const hints = {
  raw: "Text exactly as the receiver sends it.",
  nmea: "Only complete NMEA sentences, without the binary data between them.",
  replies: "Answers to commands and other messages of the receiver.",
  rtcm: "Correction messages of the receiver with a correct checksum.",
};
const time = (at) =>
  new Date(at).toLocaleTimeString(getLocale(), { hour12: false });

export default function Console({ id, canEdit }) {
  const [running, setRunning] = useState(false),
    [items, setItems] = useState([]),
    [paused, setPaused] = useState(null),
    [mode, setMode] = useState("raw"),
    [types, setTypes] = useState([]),
    [query, setQuery] = useState(""),
    [times, setTimes] = useState(false),
    [command, setCommand] = useState(""),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState(null),
    [results, setResults] = useState(null);
  const output = useRef(),
    follow = useRef(true);
  useEffect(() => {
    if (!running) return;
    setError(null);
    const source = new EventSource(`/api/base_stations/${id}/stream`);
    const at = (e) => Number(e.lastEventId) || Date.now();
    source.onmessage = (e) =>
      setItems((old) => append(old, parseLine(e.data, at(e))));
    source.addEventListener("rtcm", (e) =>
      setItems((old) => append(old, parseFrame(e.data, at(e)))),
    );
    source.onerror = (e) => {
      setError(
        e.data ||
          "Receiver stream disconnected. Start the console again when the connection is restored.",
      );
      source.close();
      setRunning(false);
    };
    return () => source.close();
  }, [running, id]);
  const shown = paused || items,
    filter = matcher(query);
  const show = (item) => {
    const text =
      item.kind === "rtcm"
        ? `${item.type}  ${t(frameName(Number(item.type)))}  ${t("{0} bytes", [item.size])}`
        : mode === "nmea"
          ? item.clean
          : item.text;
    return times ? `${time(item.at)}  ${text}` : text;
  };
  const found = useMemo(() => counts(shown, mode), [shown, mode]),
    lines = visible(shown, mode, types, filter.test, show).map(show);
  useEffect(() => {
    if (output.current && follow.current)
      output.current.scrollTop = output.current.scrollHeight;
  }, [items, mode, types, query, times]);
  function download() {
    const url = URL.createObjectURL(
      new Blob([lines.join("\n")], {
        type: "text/plain",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `receiver-${id}-${mode}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Panel
      title={t("Receiver console")}
      caption={t(
        "Live receiver output. The console reads a shared buffer without consuming rover corrections.",
      )}
      action={
        <Stack
          direction="row"
          useFlexGap
          flexWrap="wrap"
          justifyContent="flex-end"
        >
          <Button
            variant={running ? "outlined" : "contained"}
            onClick={() => {
              setPaused(null);
              setRunning(!running);
            }}
          >
            {running ? t("Stop") : t("Start")}
          </Button>
          <Button
            disabled={!running}
            onClick={() => setPaused(paused ? null : items)}
          >
            {paused ? t("Continue output") : t("Pause")}
          </Button>
          <Button
            onClick={() => {
              setItems([]);
              setPaused(null);
            }}
          >
            {t("Clear")}
          </Button>
          <Button disabled={!lines.length} onClick={download}>
            {t("Download")}
          </Button>
        </Stack>
      }
    >
      {error && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {serverMessage(error)}
        </Alert>
      )}
      <Stack spacing={1.5} sx={{ mb: 2 }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          color="primary"
          value={mode}
          aria-label={t("What to show")}
          onChange={(_, value) => {
            if (!value) return;
            setMode(value);
            setTypes([]);
          }}
          sx={{ flexWrap: "wrap" }}
        >
          {modes.map(([value, name]) => (
            <ToggleButton key={value} value={value}>
              {t(name)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary">
          {t(hints[mode])}
        </Typography>
        {found.length > 0 && (
          <Stack
            direction="row"
            useFlexGap
            flexWrap="wrap"
            spacing={1}
            role="group"
            aria-label={t("Message types")}
          >
            {found.map(([type, count]) => {
              const on = types.includes(type);
              return (
                <Chip
                  key={type}
                  size="small"
                  label={`${type} · ${count}`}
                  color={on ? "primary" : "default"}
                  variant={on ? "filled" : "outlined"}
                  aria-pressed={on}
                  onClick={() =>
                    setTypes(
                      on ? types.filter((x) => x !== type) : [...types, type],
                    )
                  }
                />
              );
            })}
          </Stack>
        )}
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          alignItems={{ sm: "flex-start" }}
        >
          <TextField
            size="small"
            sx={{ flex: 1 }}
            label={t("Only lines containing")}
            placeholder="GNGGA"
            value={query}
            error={filter.error}
            helperText={
              filter.error
                ? t("This regular expression has a mistake.")
                : t(
                    "Plain text, or a regular expression between slashes: {0}",
                    ["/GGA|RMC/"],
                  )
            }
            onChange={(e) => setQuery(e.target.value)}
          />
          <FormControlLabel
            control={
              <Switch
                checked={times}
                onChange={(e) => setTimes(e.target.checked)}
              />
            }
            label={t("Show the time")}
          />
        </Stack>
      </Stack>
      <Box
        ref={output}
        component="pre"
        tabIndex={0}
        role="region"
        aria-label={t("Receiver output")}
        onScroll={(e) => {
          // Stop following when a person scrolls up to read.
          const box = e.currentTarget;
          follow.current =
            box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        }}
        sx={{
          height: 360,
          overflow: "auto",
          bgcolor: "#0b0d10",
          color: "#d7dbe0",
          p: 2,
          m: 0,
          borderRadius: 2,
          fontSize: ".75rem",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {lines.length
          ? lines.join("\n")
          : shown.length
            ? t("Nothing matches yet. {0} lines are hidden by the filter.", [
                shown.length,
              ])
            : t("Start the console to view receiver output.")}
      </Box>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ mt: 1, mb: canEdit ? 2 : 0 }}
      >
        {t("Shown: {0} of {1}", [lines.length, shown.length])}
        {paused
          ? ` · ${t("Paused, new lines: {0}", [Math.max(0, items.length - paused.length)])}`
          : ""}
      </Typography>
      {canEdit && (
        <Stack direction="row" spacing={1.5}>
          <TextField
            label={t("Receiver command")}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            fullWidth
          />
          <Button
            disabled={!command.trim()}
            variant="outlined"
            onClick={() => setConfirm(true)}
          >
            {t("Send")}
          </Button>
        </Stack>
      )}
      {confirm && (
        <Confirm
          title={t("Send receiver command?")}
          description={command}
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            const r = await api(`/api/base_stations/${id}/command_test`, {
              method: "POST",
              body: {
                phase: "manual",
                commands: command.split("\n").filter(Boolean),
              },
              timeout: 60000,
            });
            setResults(r);
            setCommand("");
            return r;
          }}
        />
      )}
      {results && (
        <>
          <Alert severity="info" sx={{ mt: 2 }}>
            {results.message}
          </Alert>
          <DataTable
            rows={results.results || []}
            columns={[
              { key: "command" },
              { key: "status" },
              { key: "response" },
            ]}
          />
        </>
      )}
    </Panel>
  );
}
