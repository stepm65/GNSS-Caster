import React, { useContext, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
  Notice,
  Panel,
  ResourceState,
  bytes,
  date,
  number,
} from "../components";

/** What goes into the heading of the file. */
function FileForm({ item, onClose }) {
  const [value, setValue] = useState({
    marker: item.about.marker.replace(/[^ -~]/g, "").trim() || "BASE",
    antenna: item.about.antenna || "",
    height: String(item.about.height || 0),
  });
  const field = (key, label, help, max) => (
    <TextField
      fullWidth
      label={t(label)}
      helperText={help && t(help)}
      value={value[key]}
      onChange={(e) => setValue({ ...value, [key]: e.target.value })}
      slotProps={{ htmlInput: { maxLength: max } }}
      sx={{ mb: 2 }}
    />
  );
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t("File RINEX")}</DialogTitle>
      <DialogContent dividers>
        {field("marker", "Name of the point (Latin letters)", "", 40)}
        {field(
          "antenna",
          "Antenna by the IGS list",
          "For example: HXCCGX601A HXCS. Empty if it is not known: the height will be less exact.",
          20,
        )}
        {field(
          "height",
          "Height of the antenna above the point, m",
          "Up to the bottom of the antenna. With 0 the coordinates will be those of the bottom of the antenna itself.",
          8,
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button
          variant="contained"
          href={`/api/observations/${item.name}/file?${new URLSearchParams(value)}`}
          onClick={() => setTimeout(onClose, 500)}
        >
          {t("Download")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Recordings of a base station for post-processing. */
export default function Observations({ id }) {
  const { canEdit } = useContext(Session),
    resource = useResource(`/api/base_stations/${id}/observations`, 10000),
    action = useAction(),
    [interval, setInterval] = useState(30),
    [hours, setHours] = useState(6),
    [file, setFile] = useState(null),
    [gone, setGone] = useState(null);
  const data = resource.data,
    live = data?.items.find((item) => !item.ended);
  const send = (body) =>
    action.run(
      () =>
        api(`/api/base_stations/${id}/observations`, { method: "POST", body }),
      resource.refresh,
    );
  const pick = (label, value, act, items, text) => (
    <TextField
      select
      size="small"
      label={t(label)}
      value={value}
      onChange={(e) => act(Number(e.target.value))}
      sx={{ minWidth: 150 }}
    >
      {items.map((item) => (
        <MenuItem key={item} value={item}>
          {t(text, [number(item)])}
        </MenuItem>
      ))}
    </TextField>
  );
  return (
    <Panel title={t("Recording for post-processing (RINEX)")}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "The caster keeps the measurements of the receiver. A PPP service or a program finds exact coordinates of the base from this file. Corrections go on as usual.",
        )}
      </Typography>
      <ResourceState
        resource={{ ...resource, loading: !data && resource.loading }}
      />
      <Notice value={action.notice} />
      {live && (
        <Alert
          severity={
            !live.epochs && data.now - live.started > 60 ? "warning" : "info"
          }
          sx={{ mb: 2 }}
          action={
            canEdit && (
              <Button
                color="inherit"
                size="small"
                disabled={action.busy}
                onClick={() => send({ stop: true })}
              >
                {t("Finish")}
              </Button>
            )
          }
        >
          {!live.epochs && data.now - live.started > 60
            ? t(
                "The receiver sends no measurements. Turn on messages MSM4 or MSM7 (1074, 1084, 1094, 1124 or 1077, 1087, 1097, 1127).",
              )
            : t("Recording until {0}. Moments recorded: {1}.", [
                date(live.until),
                number(live.epochs),
              ])}
        </Alert>
      )}
      {data && !live && canEdit && (
        <Stack
          direction="row"
          useFlexGap
          flexWrap="wrap"
          spacing={1.5}
          sx={{ mb: 2 }}
        >
          {pick(
            "One moment every",
            interval,
            setInterval,
            data.intervals,
            "{0} s",
          )}
          {pick("How long", hours, setHours, data.hours, "{0} h")}
          <Button
            variant="contained"
            disabled={action.busy}
            onClick={() => send({ interval, hours })}
          >
            {t("Begin recording")}
          </Button>
        </Stack>
      )}
      <DataTable
        rows={(data?.items || []).map((item) => ({ id: item.name, ...item }))}
        empty="No recordings yet"
        columns={[
          { key: "started", label: "Begun", render: (r) => date(r.started) },
          {
            key: "length",
            label: "Recorded",
            render: (r) =>
              r.epochs
                ? t("{0} h {1} min", [
                    Math.floor((r.last - r.first) / 3600000),
                    Math.floor((r.last - r.first) / 60000) % 60,
                  ])
                : "—",
          },
          {
            key: "interval",
            label: "One moment every",
            render: (r) => t("{0} s", [r.interval]),
          },
          { key: "size", label: "Size", render: (r) => bytes(r.size) },
          {
            key: "why",
            label: "State",
            render: (r) =>
              !r.ended
                ? t("in progress")
                : r.why === "space"
                  ? t("Stopped: no room left")
                  : t("done"),
          },
        ]}
        actions={(r) => (
          <>
            <Button
              size="small"
              disabled={!r.epochs}
              onClick={() => setFile(r)}
            >
              {t("File RINEX")}
            </Button>
            {canEdit && r.ended > 0 && (
              <Button size="small" color="error" onClick={() => setGone(r)}>
                {t("Delete")}
              </Button>
            )}
          </>
        )}
      />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t(
          "For PPP take 30 s and at least 2 hours, better 6 to 24. Results come in ITRF or WGS84 of the day of measuring, not in the local system. Recordings are not in backups.",
        )}
      </Typography>
      {file && <FileForm item={file} onClose={() => setFile(null)} />}
      {gone && (
        <Confirm
          title={t("Delete the recording?")}
          description="It cannot be brought back."
          onClose={() => setGone(null)}
          onConfirm={async () => {
            const answer = await api(`/api/observations/${gone.name}/delete`, {
              method: "POST",
            });
            resource.refresh();
            return answer;
          }}
        />
      )}
    </Panel>
  );
}
