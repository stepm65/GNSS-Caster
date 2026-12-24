import { t } from "../i18n";
import React, { useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField } from "@mui/material";
import { useResource } from "../hooks";
import {
  DataTable,
  GridBox,
  Metric,
  Panel,
  ResourceState,
  Status,
  bytes,
  date,
  number,
} from "../components";

export function duration(seconds) {
  const minutes = Math.floor((seconds || 0) / 60);
  if (minutes < 1) return t("less than a minute");
  const hours = Math.floor(minutes / 60);
  return hours
    ? t("{0} h {1} min", [hours, minutes % 60])
    : t("{0} min", [minutes]);
}
const ended = (reason) =>
  ({
    rover: t("The rover disconnected"),
    lost: t("Connection lost"),
    slow: t("Connection too slow"),
    caster: t("The caster stopped or restarted"),
  })[reason] || "—";

export function RoverHistory({ rovers = [] }) {
  const [days, setDays] = useState(7),
    [rover, setRover] = useState("");
  const query = `days=${days}${rover ? `&rover_id=${rover}` : ""}`;
  const resource = useResource(`/api/rovers/sessions?${query}`);
  const rows = resource.data?.sessions || [],
    sum = (key) => rows.reduce((total, r) => total + (r[key] || 0), 0);
  return (
    <>
      <ResourceState resource={resource} />
      {resource.data?.truncated && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t(
            "Only the latest 1000 sessions are shown. Export the table to get all of them.",
          )}
        </Alert>
      )}
      <GridBox>
        <Metric label={t("Sessions")} value={number(rows.length)} />
        <Metric label={t("Time on line")} value={duration(sum("seconds"))} />
        <Metric label={t("Breaks")} value={number(sum("breaks"))} />
        <Metric label={t("Corrections sent")} value={bytes(sum("bytes"))} />
      </GridBox>
      <Panel sx={{ mt: 3 }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          sx={{ mb: 2 }}
        >
          <TextField
            select
            label={t("Period")}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            sx={{ minWidth: 150 }}
          >
            {[1, 7, 30, 90, 365].map((d) => (
              <MenuItem key={d} value={d}>
                {t("{0} d", [d])}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label={t("Rover")}
            value={rover}
            onChange={(e) => setRover(e.target.value)}
            sx={{ minWidth: 200, flex: 1, maxWidth: 350 }}
          >
            <MenuItem value="">{t("All rovers")}</MenuItem>
            {rovers.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.username}
              </MenuItem>
            ))}
          </TextField>
          <Button href={`/api/rovers/sessions/export?${query}`}>
            {t("Export CSV")}
          </Button>
        </Stack>
        <DataTable
          rows={rows}
          empty={t("No rover sessions in this period.")}
          columns={[
            { key: "rover", label: t("Rover") },
            {
              key: "station",
              label: t("Base station"),
              render: (r) => r.station || "—",
            },
            { key: "mountpoint", label: t("Mountpoint") },
            {
              key: "started",
              label: t("Session start"),
              render: (r) => date(r.started),
            },
            {
              key: "ended",
              label: t("Session end"),
              render: (r) =>
                r.open ? <Status value="connected" /> : date(r.ended),
            },
            {
              key: "seconds",
              label: t("Worked"),
              render: (r) => duration(r.seconds),
            },
            {
              key: "breaks",
              label: t("Breaks"),
              render: (r) =>
                r.breaks
                  ? t("{0}, total {1}", [r.breaks, duration(r.pause)])
                  : "0",
            },
            {
              key: "bytes",
              label: t("Sent"),
              // Counted when a connection ends, so a live one has no figure yet.
              render: (r) => (r.open && !r.bytes ? "—" : bytes(r.bytes)),
            },
            {
              key: "reason",
              label: t("Why it ended"),
              render: (r) => (r.open ? "—" : ended(r.reason)),
            },
          ]}
        />
      </Panel>
    </>
  );
}
