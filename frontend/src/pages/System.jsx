import { t, serverMessage } from "../i18n";
import Updates from "./Updates";
import RestoreBackup from "./RestoreBackup";
import BackupRules, { OutsideCopies } from "./BackupRules";
import Certificate from "./Certificate";
import Power from "./Power";
import JournalForward from "./JournalForward";
import React, { useContext, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  LinearProgress,
  Stack,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import BackupOutlined from "@mui/icons-material/BackupOutlined";
import FileUploadOutlined from "@mui/icons-material/FileUploadOutlined";
import { Session } from "../session";
import { api, uploadBackup } from "../api";
import { useAction, useResource, useUnsavedChanges } from "../hooks";
import {
  Confirm,
  DataTable,
  Fields,
  GridBox,
  KeyValues,
  Notice,
  PageTitle,
  Panel,
  ResourceState,
  Status,
  bool,
  bytes,
  date,
  label,
} from "../components";
const field = (key, type = "text", extra = {}) => ({
  key,
  type,
  ...extra,
});
const groups = [
  {
    name: "General",
    fields: [
      field("system_name", "text", {
        required: true,
      }),
      field("bluetooth_name"),
      field("gnss_time_sync", "boolean", {
        label: "Synchronize time from GNSS",
      }),
      field("field_work_active", "boolean", {
        label: "Field work in progress — block maintenance",
      }),
    ],
  },
  {
    name: "Connections",
    fields: [
      field("ntrip_enabled", "boolean", {
        label: "NTRIP server enabled",
      }),
      field("max_connections", "number", {
        label: "Maximum NTRIP connections",
        min: 1,
        max: 1000,
      }),
      field("bluetooth_enabled", "boolean"),
      field("bluetooth_discoverable", "boolean"),
    ],
  },
  {
    name: "Notifications",
    fields: [
      field("telegram_enabled", "boolean"),
      field("telegram_language", "text", {
        label: "Telegram language",
        options: [
          {
            value: "en",
            label: "English",
          },
          {
            value: "ru",
            label: "Русский",
          },
        ],
      }),
      field("telegram_commands_enabled", "boolean"),
      field("telegram_bot_token", "password", {
        label: "Telegram bot token",
      }),
      field("telegram_chat_id", "text", {
        label: "Notification chat ID",
      }),
      field("telegram_admin_id", "text", {
        label: "Administrator chat ID",
      }),
      field("telegram_send_backup", "boolean", {
        label: "Send backup files to Telegram",
        help: "Only encrypted copies are sent. Without encryption the bot only tells that the copy is ready.",
      }),
      field("telegram_points", "boolean", {
        label: "Points and coordinates in the bot",
        help: "The coordinates of points and files with them pass through the servers of Telegram.",
      }),
      field("telegram_crew", "boolean", {
        label: "Field crew in the notification chat",
        help: "Everyone in the notification chat may begin objects, name points and lines and download files. The rest stays with the administrator.",
      }),
      field("telegram_people", "multiline", {
        label: "Who of the crew may press the buttons",
        wide: true,
        help: "One person in a line: the number in Telegram and a name. An empty list means everyone in the chat. Administrators of the group always may.",
      }),
      ...[
        "station_up",
        "station_down",
        "station_error",
        "station_silent",
        "rover_connect",
        "rover_disconnect",
        "backup",
        "service",
      ].map((k) =>
        field(`notify_${k}`, "boolean", {
          label: k
            .replaceAll("_", " ")
            .replace(/\b\w/g, (c) => c.toUpperCase()),
        }),
      ),
      field("notify_security", "boolean", { label: "Password guessing" }),
      field("notify_power", "boolean", { label: "Weak power" }),
      field("notify_wifi", "boolean", { label: "Weak Wi-Fi" }),
      field("notify_point", "boolean", {
        label: "Point recorded",
        help: "Works only with points allowed in the bot. The coordinates go to the notification chat.",
      }),
      field("notify_shift", "boolean", {
        label: "Report of the day",
        help: "Rovers, objects, points and the part of FIX. It comes only after a day when something was measured, and only with points allowed in the bot.",
      }),
      field("telegram_shift_hour", "number", {
        label: "The hour of the report of the day",
        min: 0,
        max: 23,
      }),
      field("notify_journal", "boolean", { label: "Other errors" }),
    ],
  },
  {
    name: "Monitoring",
    fields: [
      field("silence_minutes", "number", {
        label: "Report a silent station after (minutes)",
        min: 2,
        max: 1440,
        help: "Sent to Telegram once, and again when corrections return.",
      }),
      field("heartbeat_url", "text", {
        label: "Outside monitoring address",
        wide: true,
      }),
      field("heartbeat_requires_corrections", "boolean", {
        label: "Call it only while every station sends corrections",
      }),
    ],
  },
  {
    name: "Journal",
    caption: "How long to keep the entries of the event journal.",
    fields: [
      field("log_retention", "number", {
        label: "Keep connections and events for (days)",
        min: 1,
        max: 365,
        help: "Receivers, stations and rovers. The same period applies to log files.",
      }),
      field("audit_retention", "number", {
        label: "Keep actions of people for (days)",
        min: 1,
        max: 3650,
        help: "Sign-ins, changes of settings, backups and certificates.",
      }),
    ],
  },
];
function SettingsForm({ group, settings, onSaved }) {
  const { isAdmin } = useContext(Session),
    action = useAction();
  const [value, setValue] = useState(() =>
    Object.fromEntries(
      group.fields.map((f) => [
        f.key,
        f.type === "boolean"
          ? bool(settings[f.key]?.value)
          : (settings[f.key]?.value ?? ""),
      ]),
    ),
  );
  const [jobs, setJobs] = useState([]);
  useEffect(() => {
    setValue(
      Object.fromEntries(
        group.fields.map((f) => [
          f.key,
          f.type === "boolean"
            ? bool(settings[f.key]?.value)
            : (settings[f.key]?.value ?? ""),
        ]),
      ),
    );
  }, [group, settings]);
  const changed = Object.fromEntries(
    group.fields
      .filter((f) => {
        if (settings[f.key]?.is_secret && !value[f.key]) return false;
        return (
          String(value[f.key] ?? "") !==
          String(
            f.type === "boolean"
              ? bool(settings[f.key]?.value)
              : (settings[f.key]?.value ?? ""),
          )
        );
      })
      .map((f) => [f.key, value[f.key]]),
  );
  useUnsavedChanges(Object.keys(changed).length > 0 && !action.busy);
  return (
    <Panel
      title={group.name}
      caption={t(
        group.caption ||
          "Changes are saved explicitly. Connection settings may require a service restart.",
      )}
    >
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          action.run(
            () =>
              api("/api/system/settings/update", {
                method: "POST",
                body: changed,
              }),
            (result) => {
              setJobs(
                Object.entries(result.applied || {})
                  .filter(([key]) => key.endsWith("_job_id"))
                  .map(([, id]) => id),
              );
              onSaved();
            },
          );
        }}
      >
        <Notice value={action.notice} />
        <Fields
          schema={group.fields.map((f) =>
            settings[f.key]?.is_secret
              ? {
                  ...f,
                  help: `${t(settings[f.key].is_set ? "A value is stored." : "No value is stored.")} ${t("Leave blank to keep it.")} ${t(f.help || "")}`,
                }
              : f,
          )}
          value={value}
          onChange={setValue}
          disabled={!isAdmin || action.busy}
        />
        {isAdmin && value.telegram_crew === true && (
          <SeenPeople
            value={value.telegram_people || ""}
            onAdd={(line) =>
              setValue({
                ...value,
                telegram_people: [value.telegram_people, line]
                  .filter(Boolean)
                  .join("\n"),
              })
            }
          />
        )}
        <Stack
          direction="row"
          spacing={2}
          sx={{
            mt: 3,
          }}
        >
          {isAdmin && (
            <Button
              variant="contained"
              type="submit"
              disabled={action.busy || !Object.keys(changed).length}
            >
              {t(`Save ${group.name.toLowerCase()}`)}
            </Button>
          )}
          {group.name === "Notifications" && isAdmin && (
            <Button
              disabled={action.busy}
              onClick={() =>
                action.run(() =>
                  api("/api/system/notify/test", {
                    method: "POST",
                  }),
                )
              }
            >
              {t("Send test notification")}
            </Button>
          )}
        </Stack>
      </Box>
      {jobs.map((id) => (
        <PrivilegedJob key={id} id={id} />
      ))}
      {group.name === "Notifications" && isAdmin && <NotificationDelivery />}
      {group.name === "Monitoring" && <Heartbeat onChanged={onSaved} />}
    </Panel>
  );
}
/** A person does not know the own number in Telegram, but the bot does. */
function SeenPeople({ value, onAdd }) {
  const resource = useResource("/api/system/notify/people", 15000),
    listed = value.split("\n").map((line) => line.trim().split(/\s+/)[0]),
    people = (resource.data?.items || []).filter((p) => !listed.includes(p.id));
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {people.length
          ? t("Lately pressed the buttons in the chat. Add those who may:")
          : t(
              "To add a person, ask to press any button of the bot in the chat: the name appears here.",
            )}
      </Typography>
      <Stack
        direction="row"
        useFlexGap
        spacing={1}
        sx={{ mt: 1, flexWrap: "wrap" }}
      >
        {people.map((p) => (
          <Button
            key={p.id}
            size="small"
            variant="outlined"
            onClick={() => onAdd(`${p.id} ${p.name}`)}
          >
            {t("Add {0}", [p.name || p.id])}
          </Button>
        ))}
      </Stack>
    </Box>
  );
}
function Heartbeat({ onChanged }) {
  const { isAdmin } = useContext(Session),
    resource = useResource("/api/system/heartbeat", 15000),
    action = useAction();
  const data = resource.data;
  const run = (path, body) =>
    action.run(
      () => api(path, { method: "POST", body }),
      () => {
        resource.refresh();
        onChanged();
      },
    );
  return (
    <Box sx={{ mt: 4 }}>
      <Typography variant="h6" component="h2">
        {t("When the caster itself goes silent")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "Without power or Internet the caster cannot send a message about it. So it calls the outside address every minute, and that service warns you when the calls stop. Any service that watches for missing calls will do, for example Healthchecks or a Push monitor in Uptime Kuma. Allow at least 10 minutes there: updates stop the caster for a while.",
        )}
      </Typography>
      <ResourceState resource={resource} />
      <Notice value={action.notice} />
      {data && !data.configured && (
        <Alert severity="info">
          {t("Not set up: nobody will notice a power or Internet failure.")}
        </Alert>
      )}
      {data?.configured && (
        <Alert
          severity={
            data.held || data.error
              ? "warning"
              : data.last_success
                ? "success"
                : "info"
          }
        >
          {data.held
            ? t("Calls are on hold: a station sends no corrections.")
            : data.error
              ? serverMessage(data.error)
              : data.last_success
                ? t("The last call was accepted: {0}", [
                    date(data.last_success),
                  ])
                : t("Waiting for the first call.")}
        </Alert>
      )}
      {isAdmin && data?.configured && (
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button
            variant="outlined"
            disabled={action.busy}
            onClick={() => run("/api/system/heartbeat")}
          >
            {t("Call now")}
          </Button>
          <Button
            color="error"
            disabled={action.busy}
            onClick={() =>
              run("/api/system/settings/update", { heartbeat_url: "" })
            }
          >
            {t("Turn off")}
          </Button>
        </Stack>
      )}
    </Box>
  );
}
function NotificationDelivery() {
  const resource = useResource("/api/system/notify/status", 10000);
  const data = resource.data;
  const unhealthy =
    data && (!data.available || !data.worker_running || data.worker_error);
  return (
    <Box sx={{ mt: 4 }}>
      <Typography variant="h6" component="h2">
        {t("Event notification delivery")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "Event alerts are saved before sending. Up to 8 attempts within 30 minutes; test messages, bot replies and backup files are sent separately.",
        )}
      </Typography>
      <ResourceState resource={resource} />
      {unhealthy && (
        <Alert severity="error">
          {t(
            "Notification delivery is unavailable. Check the service log and free disk space.",
          )}
        </Alert>
      )}
      {data?.available && (
        <>
          {data.last_error && (
            <Alert severity="warning" sx={{ my: 1 }}>
              {t(data.last_error)}
            </Alert>
          )}
          <KeyValues
            data={{
              [t("Waiting for delivery")]: `${data.pending} / ${data.capacity}`,
              [t("Next attempt in seconds")]: Math.ceil(
                data.next_attempt_seconds || 0,
              ),
              [t("Last successful event delivery")]: data.last_success
                ? date(data.last_success)
                : t("No successful delivery recorded"),
              [t("Delivered events")]: data.counts.delivered,
              [t("Failed events")]: data.counts.failed,
              [t("Expired events")]: data.counts.expired,
              [t("Cancelled after settings change")]: data.counts.cancelled,
              [t("Rejected because queue was full")]: data.counts.overflow,
              [t("Local write failures since service start")]:
                data.write_failures,
            }}
          />
          <Typography variant="body2" color="text.secondary">
            {t(
              "Totals are kept across restarts. A timeout can cause a duplicate; queued does not mean delivered.",
            )}
          </Typography>
        </>
      )}
    </Box>
  );
}
function PrivilegedJob({ id }) {
  const [finished, setFinished] = useState(false),
    resource = useResource(
      `/api/system/privileged_jobs/${encodeURIComponent(id)}`,
      finished ? 0 : 3000,
    );
  useEffect(() => {
    if (
      ["done", "failed", "completed", "error"].includes(
        resource.data?.status,
      ) ||
      resource.error?.status === 200
    )
      setFinished(true);
  }, [resource.data, resource.error]);
  return (
    <Box
      sx={{
        mt: 2,
      }}
    >
      <ResourceState resource={resource} />
      {resource.data && (
        <Alert
          severity={
            resource.data.error ||
            ["error", "failed"].includes(resource.data.status)
              ? "error"
              : finished
                ? "success"
                : "info"
          }
        >
          {resource.data.kind || t("Settings update")}:{" "}
          {resource.data.error || resource.data.message || resource.data.status}
        </Alert>
      )}
    </Box>
  );
}
export default function System() {
  return location.pathname === "/backups" ? <Backups /> : <SystemSettings />;
}
function SystemSettings() {
  const { isAdmin } = useContext(Session),
    settings = useResource("/api/system/settings", 0),
    tls = useResource("/api/system/tls", 0),
    [tab, setTab] = useState(() => {
      const wanted = new URLSearchParams(location.search).get("tab");
      return wanted === "backup"
        ? groups.length
        : wanted === "certificates"
          ? groups.length + 1
          : wanted === "power"
            ? groups.length + 2
            : wanted === "journal"
              ? groups.findIndex((group) => group.name === "Journal")
              : 0;
    });
  return (
    <>
      <PageTitle
        title={t("System settings")}
        eyebrow={t("MANAGEMENT")}
        description={t(
          "Configure this caster, notifications and maintenance policies.",
        )}
      />
      <ResourceState resource={settings} />
      {!isAdmin && (
        <Alert
          severity="info"
          sx={{
            mb: 2,
          }}
        >
          {t("Your account has read-only access to system settings.")}
        </Alert>
      )}
      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{
          mb: 3,
        }}
      >
        {groups.map((g) => (
          <Tab key={g.name} label={t(g.name)} />
        ))}
        <Tab label={t("Backup policy")} />
        <Tab label={t("Certificates")} />
        <Tab label={t("Power")} />
        {isAdmin && <Tab label={t("Updates")} />}
      </Tabs>
      {tab < groups.length && settings.data && (
        <SettingsForm
          key={tab}
          group={groups[tab]}
          settings={settings.data}
          onSaved={settings.refresh}
        />
      )}
      {groups[tab]?.name === "Journal" && (
        <Box sx={{ mt: 3 }}>
          <JournalForward />
        </Box>
      )}
      {tab === groups.length && settings.data && (
        <BackupRules
          settings={settings.data}
          onSaved={settings.refresh}
          Form={SettingsForm}
        />
      )}
      {tab === groups.length + 1 && <Certificate tls={tls} />}
      {tab === groups.length + 2 && <Power />}
      {isAdmin && tab === groups.length + 3 && <Updates />}
    </>
  );
}
function Disk({ title, disk }) {
  return (
    <Panel title={t(title)}>
      {!disk?.path ? (
        <Typography variant="body2" color="text.secondary">
          {t("Not set up")}
        </Typography>
      ) : (
        <>
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
            {disk.path}
          </Typography>
          {disk.exists === false || disk.writable === false ? (
            <Alert severity="warning" sx={{ mt: 1 }}>
              {disk.exists === false
                ? t("The folder is not available")
                : t("The folder cannot be written to")}
            </Alert>
          ) : (
            <>
              <LinearProgress
                variant="determinate"
                aria-label={t("Disk usage")}
                value={
                  disk.total_bytes
                    ? 100 - (100 * disk.free_bytes) / disk.total_bytes
                    : 0
                }
                sx={{ my: 1.5 }}
              />
              <Typography variant="body2" color="text.secondary">
                {t("Free: {0} of {1}", [
                  bytes(disk.free_bytes),
                  bytes(disk.total_bytes),
                ])}
              </Typography>
            </>
          )}
        </>
      )}
    </Panel>
  );
}
function Backups() {
  const { isAdmin, canEdit } = useContext(Session),
    backups = useResource("/api/system/backups?limit=50"),
    storage = useResource("/api/system/backups/storage", 60000),
    action = useAction();
  const remote = useResource(isAdmin ? "/api/system/backups/remote" : null, 0);
  const [confirm, setConfirm] = useState(null),
    [picked, setPicked] = useState([]),
    [transfer, setTransfer] = useState(0),
    [uploading, setUploading] = useState(false),
    [progress, setProgress] = useState(0);
  const [job, setJob] = useState(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem("gnss_maintenance_job") || "null",
      );
    } catch {
      return null;
    }
  });
  const [finished, setFinished] = useState(false);
  const jobResource = useResource(
    job?.unit_name
      ? `/api/system/jobs/${encodeURIComponent(job.unit_name)}`
      : null,
    finished ? 0 : 3000,
  );
  const fileInput = useRef(),
    uploadController = useRef();
  useEffect(() => () => uploadController.current?.abort(), []);
  useEffect(() => {
    if (jobResource.data?.is_finished) {
      setFinished(true);
      backups.refresh();
      storage.refresh();
    }
  }, [jobResource.data?.is_finished]);
  function rememberJob(result) {
    if (result.job?.unit_name) {
      setFinished(false);
      setJob(result.job);
      try {
        sessionStorage.setItem(
          "gnss_maintenance_job",
          JSON.stringify(result.job),
        );
      } catch {}
    }
  }
  function dismissJob() {
    setJob(null);
    try {
      sessionStorage.removeItem("gnss_maintenance_job");
    } catch {}
  }
  const activeJob = !!job && !finished;
  const rows = backups.data?.items || [],
    selected = picked.filter((name) => rows.some((r) => r.filename === name));
  async function upload(file) {
    if (!file) return;
    setUploading(true);
    setProgress(0);
    action.setNotice(null);
    const controller = new AbortController();
    uploadController.current = controller;
    try {
      const result = await uploadBackup(file, setProgress, controller.signal);
      backups.refresh();
      action.setNotice({
        severity: "success",
        text: "Backup uploaded. Review the archive below before restoring.",
      });
      setConfirm({
        type: "restore",
        filename: result.filename,
      });
    } catch (e) {
      action.setNotice({
        severity: "error",
        text: e.message,
      });
    } finally {
      setUploading(false);
      uploadController.current = null;
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  return (
    <>
      <PageTitle
        title={t("Backups & restore")}
        eyebrow={t("MAINTENANCE")}
        description={t(
          "Keep recovery copies and restore a backup from any date.",
        )}
        action={
          canEdit && (
            <Button
              startIcon={<BackupOutlined />}
              variant="contained"
              disabled={action.busy || activeJob || uploading}
              onClick={() =>
                action.run(
                  () =>
                    api("/api/system/backups/create", {
                      method: "POST",
                    }),
                  rememberJob,
                )
              }
            >
              {t("Create backup")}
            </Button>
          )
        }
      />
      <Notice value={action.notice} />
      <ResourceState resource={backups} />
      {job && (
        <Panel
          title={t("Maintenance job")}
          caption={job.filename || job.unit_name}
          sx={{
            mb: 3,
          }}
          action={
            <Button onClick={dismissJob}>
              {finished ? t("Dismiss") : t("Hide job")}
            </Button>
          }
        >
          <ResourceState resource={jobResource} />
          <Alert
            severity={
              jobResource.data?.status === "failed"
                ? "error"
                : jobResource.data?.status === "completed"
                  ? "success"
                  : "info"
            }
          >
            {jobResource.data?.message ||
              t(
                "Waiting for the job status. The server may briefly disconnect during restoration.",
              )}
          </Alert>
          {jobResource.error && (
            <Button onClick={jobResource.refresh}>
              {t("Check job status")}
            </Button>
          )}
        </Panel>
      )}
      {isAdmin && (
        <Panel
          sx={{
            mb: 3,
            borderStyle: "dashed",
            bgcolor: "action.hover",
          }}
        >
          <Stack
            direction={{
              xs: "column",
              sm: "row",
            }}
            alignItems={{
              sm: "center",
            }}
            spacing={3}
          >
            <Box
              sx={{
                flex: 1,
              }}
            >
              <Typography variant="h6">
                {t("Restore a file from your computer")}
              </Typography>
              <Typography
                color="text.secondary"
                variant="body2"
                sx={{
                  mt: 1,
                }}
              >
                {t(
                  "Choose a backup you downloaded from Telegram or saved elsewhere. Supports .tar.gz and encrypted .tar.gz.enc files up to 128 MiB.",
                )}
              </Typography>
            </Box>
            <input
              ref={fileInput}
              type="file"
              accept=".gz,.enc"
              aria-label={t("Choose backup file")}
              hidden
              onChange={(e) => upload(e.target.files?.[0])}
            />
            <Button
              startIcon={<FileUploadOutlined />}
              variant="outlined"
              disabled={uploading || activeJob || action.busy}
              onClick={() => fileInput.current.click()}
            >
              {t("Choose backup file")}
            </Button>
          </Stack>
          {uploading && (
            <Box
              sx={{
                mt: 3,
              }}
            >
              <LinearProgress
                aria-label={t("Uploading backup")}
                variant="determinate"
                value={progress}
              />
              <Stack
                direction="row"
                justifyContent="space-between"
                sx={{
                  mt: 1,
                }}
              >
                <Typography variant="body2">
                  {progress < 100
                    ? t("Uploading \xB7 {0}%", [progress])
                    : t("Upload complete. Checking file\u2026")}
                </Typography>
                <Button
                  size="small"
                  onClick={() => uploadController.current?.abort()}
                >
                  {t("Cancel upload")}
                </Button>
              </Stack>
            </Box>
          )}
        </Panel>
      )}
      <Panel
        title={t("Saved backups")}
        caption={t("{0} archives \xB7 {1}", [
          backups.data?.count ?? 0,
          bytes(backups.data?.total_size_bytes),
        ])}
        action={
          <Stack
            direction="row"
            useFlexGap
            flexWrap="wrap"
            justifyContent="flex-end"
          >
            {selected.length > 0 && (
              <Button
                color="error"
                disabled={activeJob || uploading}
                onClick={() =>
                  setConfirm({ type: "delete", filenames: selected })
                }
              >
                {t("Delete selected ({0})", [selected.length])}
              </Button>
            )}
            <Button onClick={backups.refresh}>{t("Refresh")}</Button>
          </Stack>
        }
      >
        <DataTable
          rows={rows}
          columns={[
            ...(isAdmin
              ? [
                  {
                    key: "select",
                    label: "Select",
                    sx: { width: 48 },
                    render: (r) => (
                      <Checkbox
                        size="small"
                        checked={selected.includes(r.filename)}
                        slotProps={{
                          input: {
                            "aria-label": t("Select {0}", [r.filename]),
                          },
                        }}
                        onChange={(e) =>
                          setPicked(
                            e.target.checked
                              ? [...selected, r.filename]
                              : selected.filter((x) => x !== r.filename),
                          )
                        }
                      />
                    ),
                  },
                ]
              : []),
            {
              key: "filename",
              label: t("Backup archive"),
              sx: { overflowWrap: "anywhere" },
            },
            {
              key: "modified_at",
              label: t("Date"),
              render: (r) => date(r.modified_at),
            },
            {
              key: "size_bytes",
              label: t("Size"),
              render: (r) => bytes(r.size_bytes),
            },
          ]}
          actions={(r) => (
            <>
              <Button
                size="small"
                disabled={action.busy || activeJob}
                onClick={() =>
                  setConfirm({
                    type: "verify",
                    filename: r.filename,
                  })
                }
              >
                {t("Verify")}
              </Button>
              {isAdmin && (
                <>
                  <Button
                    size="small"
                    href={`/api/system/backups/download/${encodeURIComponent(r.filename)}`}
                  >
                    {t("Download")}
                  </Button>
                  <Button
                    size="small"
                    disabled={activeJob || uploading}
                    onClick={() =>
                      setConfirm({
                        type: "restore",
                        filename: r.filename,
                      })
                    }
                  >
                    {t("Restore")}
                  </Button>
                  {remote.data?.config && r.filename.endsWith(".enc") && (
                    <Button
                      size="small"
                      disabled={action.busy}
                      onClick={() =>
                        action.run(async () => {
                          await api("/api/system/backups/remote/upload", {
                            method: "POST",
                            body: { filename: r.filename },
                          });
                          setTransfer((n) => n + 1);
                          return { message: "The transfer has started" };
                        })
                      }
                    >
                      {t("Send outside")}
                    </Button>
                  )}
                  <Button
                    size="small"
                    color="error"
                    disabled={activeJob || uploading}
                    onClick={() =>
                      setConfirm({
                        type: "delete",
                        filenames: [r.filename],
                      })
                    }
                  >
                    {t("Delete")}
                  </Button>
                </>
              )}
            </>
          )}
        />
      </Panel>
      <Box
        sx={{
          mt: 3,
        }}
      >
        <ResourceState resource={storage} />
        {storage.data?.warnings?.map((text, i) => (
          <Alert
            severity="warning"
            key={i}
            sx={{
              mb: 2,
            }}
          >
            {serverMessage(text)}
          </Alert>
        ))}
        {isAdmin && (
          <Box sx={{ mb: 3 }}>
            <OutsideCopies
              key={transfer}
              local={rows.map((r) => r.filename)}
              onFetched={backups.refresh}
            />
          </Box>
        )}
        <GridBox>
          <Disk title="On the caster" disk={storage.data?.local} />
          <Disk title="Second disk" disk={storage.data?.external} />
        </GridBox>
      </Box>
      {confirm?.type === "restore" && (
        <RestoreBackup
          filename={confirm.filename}
          onClose={() => setConfirm(null)}
          onStarted={(result) => {
            rememberJob(result);
            action.setNotice({ severity: "info", text: result.message });
            backups.refresh();
          }}
        />
      )}
      {confirm && confirm.type !== "restore" && (
        <Confirm
          title={t("{0} backup?", [label(confirm.type)])}
          description={
            confirm.type === "delete"
              ? t(
                  confirm.filenames.length > 1
                    ? "This permanently deletes the selected archives."
                    : "This permanently deletes the selected archive.",
                )
              : t(
                  "Checks whether this archive can be read. Restoration performs additional checks before replacing any data.",
                )
          }
          password={
            confirm.type !== "delete" && confirm.filename?.endsWith(".enc")
          }
          onClose={() => setConfirm(null)}
          onConfirm={async (passphrase) => {
            const result = await api(`/api/system/backups/${confirm.type}`, {
              method: "POST",
              body: {
                ...(confirm.filenames
                  ? { filenames: confirm.filenames }
                  : { filename: confirm.filename }),
                ...(passphrase
                  ? {
                      passphrase,
                    }
                  : {}),
              },
              timeout: confirm.type === "verify" ? 260000 : 30000,
            });
            rememberJob(result);
            action.setNotice({
              severity: "info",
              text: result.message,
            });
            backups.refresh();
            return result;
          }}
        >
          <Typography
            sx={{
              mb: 2,
              p: 2,
              bgcolor: "action.hover",
              borderRadius: 2,
              overflowWrap: "anywhere",
              whiteSpace: "pre-wrap",
              maxHeight: 220,
              overflowY: "auto",
            }}
          >
            {(confirm.filenames || [confirm.filename]).join("\n")}
          </Typography>
        </Confirm>
      )}
    </>
  );
}
