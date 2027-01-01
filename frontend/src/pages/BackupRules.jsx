import { t, serverMessage } from "../i18n";
import React, { useContext, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { Session } from "../session";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import {
  Confirm,
  DataTable,
  Fields,
  Notice,
  Panel,
  ResourceState,
  bool,
  bytes,
  date,
} from "../components";

const REMOTE = "/api/system/backups/remote";
const intervals = [
  [3600, "Every hour"],
  [21600, "Every 6 hours"],
  [43200, "Every 12 hours"],
  [86400, "Every night"],
  [259200, "Every 3 days"],
  [604800, "Once a week"],
];
function groups(settings) {
  const current = Number(settings.backup_interval?.value || 86400);
  const options = intervals.map(([value, label]) => ({
    value: String(value),
    label,
  }));
  if (!intervals.some(([value]) => value === current))
    options.push({
      value: String(current),
      label: t("Every {0} seconds", [current]),
      literal: true,
    });
  return [
    {
      name: "Schedule and storage time",
      caption:
        "Daily copies are made at 02:00. The oldest copies are deleted after a new one is ready.",
      fields: [
        { key: "auto_backup", type: "boolean", label: "Automatic backups" },
        { key: "backup_interval", label: "How often", options },
        {
          key: "data_retention",
          type: "number",
          label: "Keep copies for (days)",
          min: 1,
          max: 3650,
        },
        {
          key: "backup_max_copies",
          type: "number",
          label: "Keep no more than (copies)",
          min: 0,
          max: 1000,
          help: "0 — no limit. Files you uploaded yourself are not counted.",
        },
        {
          key: "backup_rover_points",
          type: "boolean",
          label: "Points, tracks, lists to set out and old plans in the copies",
          wide: true,
          help: "Without encryption, the copy for Telegram gets them only if points are allowed in the bot.",
        },
      ],
    },
    {
      name: "Encryption",
      caption:
        "A copy contains passwords and settings, so protect everything that leaves the caster.",
      fields: [
        {
          key: "backup_encryption_enabled",
          type: "boolean",
          label: "Encrypt copies",
          wide: true,
        },
        {
          key: "backup_encryption_passphrase",
          type: "password",
          label: "Encryption passphrase",
          wide: true,
          help: "At least 12 characters. Keep this separately so you can restore old backups.",
        },
      ],
    },
    {
      name: "Second disk",
      caption:
        "A USB drive or a network folder that is already mounted on the caster.",
      fields: [
        {
          key: "backup_external_path",
          label: "Folder on the caster",
          wide: true,
          help: "For example /media/backup. Leave blank to turn the second copy off.",
        },
      ],
    },
  ];
}
const kinds = [
  ["s3", "S3"],
  ["sftp", "SFTP"],
  ["webdav", "WebDAV"],
];
const kindHint = {
  s3: "Any S3-compatible storage: MinIO, Yandex Object Storage, Selectel, Backblaze, AWS.",
  sftp: "Your own server over SSH. The caster signs in with its own key, no password is stored.",
  webdav: "Nextcloud, a NAS, Yandex Disk and other services with WebDAV.",
};
const defaults = {
  s3: { region: "us-east-1" },
  sftp: { port: 22, path: "/" },
  webdav: {},
};
function schema(kind, secrets) {
  const secret = (key, label, type = "password") => ({
    key,
    label,
    type,
    required: !secrets.includes(key),
    help: secrets.includes(key)
      ? "A value is stored. Leave blank to keep it."
      : undefined,
  });
  const keep = {
    key: "keep",
    type: "number",
    label: "Copies to keep there",
    min: 1,
    max: 365,
    help: "Only copies sent by this caster are deleted.",
  };
  const folder = {
    key: "prefix",
    label: "Folder (optional)",
    help: "For example station-1/",
  };
  if (kind === "s3")
    return [
      {
        key: "endpoint",
        label: "Address",
        required: true,
        help: "For example https://storage.yandexcloud.net",
      },
      { key: "region", label: "Region" },
      { key: "bucket", label: "Bucket", required: true },
      folder,
      secret("access_key", "Access key", "text"),
      secret("secret_key", "Secret key"),
      keep,
    ];
  if (kind === "sftp")
    return [
      { key: "host", label: "Server", required: true },
      { key: "port", label: "Port", type: "number", min: 1, max: 65535 },
      { key: "user", label: "User", required: true },
      {
        key: "path",
        label: "Folder on the server",
        required: true,
        help: "The folder must already exist.",
      },
      keep,
    ];
  return [
    {
      key: "url",
      label: "Address",
      required: true,
      wide: true,
      help: "For example https://cloud.example.com/remote.php/dav/files/user",
    },
    folder,
    { key: "user", label: "User", required: true },
    secret("password", "Password or app password"),
    keep,
  ];
}
function Outside() {
  const { isAdmin } = useContext(Session),
    resource = useResource(isAdmin ? REMOTE : null, 0),
    action = useAction();
  const [value, setValue] = useState(null),
    [key, setKey] = useState(""),
    [off, setOff] = useState(false);
  const data = resource.data,
    config = data?.config;
  useEffect(() => {
    if (!data) return;
    setKey(data.public_key || "");
    setValue({ keep: 30, ...defaults.s3, type: "s3", ...config });
  }, [data]);
  const secrets =
    config && config.type === value?.type ? config.secrets_set : [];
  const plain = /^http:\/\//i.test(value?.endpoint || value?.url || "");
  if (!isAdmin) return null;
  return (
    <Panel
      title={t("Outside storage")}
      caption={t(
        "Each new copy is also sent away from the caster: it survives a failed card and a lost device.",
      )}
    >
      <ResourceState resource={resource} />
      <Notice value={action.notice} />
      {data && !data.encryption_ready && (
        <Alert severity={config ? "error" : "info"} sx={{ mb: 2 }}>
          {config
            ? t(
                "Encryption is off, so new copies are not sent. Turn encryption on above.",
              )
            : t(
                "First turn on encryption and set a passphrase above: only encrypted copies leave the caster.",
              )}
        </Alert>
      )}
      {config && data.encryption_ready && (
        <Alert severity={data.state.error ? "error" : "success"} sx={{ mb: 2 }}>
          <Box sx={{ overflowWrap: "anywhere" }}>
            {t("Copies are sent to {0}", [config.target])}
          </Box>
          {data.state.error
            ? `${t("The last copy was not sent:")} ${serverMessage(data.state.error)}`
            : data.state.success_at
              ? t("Last sent: {0}", [date(data.state.success_at)])
              : t(
                  "Nothing has been sent yet: the next copy will be the first.",
                )}
        </Alert>
      )}
      {value && (
        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            const { target, secrets_set, public_key, ...body } = value;
            action.run(
              () => api(REMOTE, { method: "POST", body, timeout: 180000 }),
              resource.refresh,
            );
          }}
        >
          <ToggleButtonGroup
            exclusive
            size="small"
            color="primary"
            value={value.type}
            aria-label={t("Storage type")}
            onChange={(_, type) =>
              type &&
              setValue({
                keep: value.keep,
                ...defaults[type],
                type,
                ...(config?.type === type ? config : {}),
              })
            }
          >
            {kinds.map(([kind, name]) => (
              <ToggleButton key={kind} value={kind}>
                {name}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mt: 1, mb: 3 }}
          >
            {t(kindHint[value.type])}
          </Typography>
          <Fields
            schema={schema(value.type, secrets)}
            value={value}
            onChange={setValue}
            disabled={action.busy || !data.encryption_ready}
          />
          {plain && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              {t(
                "The address starts with http://: the password travels unprotected. Use it only inside your own network.",
              )}
            </Alert>
          )}
          {value.type === "sftp" && (
            <Box sx={{ mt: 2 }}>
              {key ? (
                <>
                  <Typography variant="body2">
                    {t(
                      "Add this key on the server to the file ~/.ssh/authorized_keys of the user, then test the connection:",
                    )}
                  </Typography>
                  <Box
                    component="pre"
                    tabIndex={0}
                    sx={{
                      p: 2,
                      mb: 0,
                      borderRadius: 2,
                      bgcolor: "action.hover",
                      fontSize: ".75rem",
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {key}
                  </Box>
                </>
              ) : (
                <Button
                  variant="outlined"
                  disabled={action.busy || !data.encryption_ready}
                  onClick={() =>
                    action.run(
                      () => api(`${REMOTE}/key`, { method: "POST", body: {} }),
                      (result) => setKey(result.public_key),
                    )
                  }
                >
                  {t("Create the caster's key")}
                </Button>
              )}
            </Box>
          )}
          <Stack
            direction="row"
            useFlexGap
            flexWrap="wrap"
            spacing={2}
            sx={{ mt: 3 }}
          >
            <Button
              type="submit"
              variant="contained"
              disabled={
                action.busy ||
                !data.encryption_ready ||
                (value.type === "sftp" && !key)
              }
            >
              {action.busy
                ? t("Checking…")
                : config
                  ? t("Test and save")
                  : t("Test and turn on")}
            </Button>
            {config && (
              <Button
                color="error"
                disabled={action.busy}
                onClick={() => setOff(true)}
              >
                {t("Turn off")}
              </Button>
            )}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            {t(
              "The test writes a small file to the storage, reads the list and removes it. Settings are saved only if this works.",
            )}
          </Typography>
        </Box>
      )}
      {off && (
        <Confirm
          title="Turn outside storage off?"
          description="New copies will stay only on the caster. Copies already sent are not deleted."
          onClose={() => setOff(false)}
          onConfirm={async () => {
            const result = await api(`${REMOTE}/off`, {
              method: "POST",
              body: {},
            });
            resource.refresh();
            action.setNotice({ severity: "info", text: result.message });
            return result;
          }}
        />
      )}
    </Panel>
  );
}
// Copies in the storage, on the backups page.
export function OutsideCopies({ local, onFetched }) {
  const [poll, setPoll] = useState(0),
    resource = useResource(REMOTE, poll),
    configured = !!resource.data?.config,
    files = useResource(configured ? `${REMOTE}/files` : null, 0),
    action = useAction(),
    [older, setOlder] = useState("");
  const task = resource.data?.task || {},
    running = task.status === "running";
  useEffect(() => {
    setPoll(running ? 2000 : 0);
    if (task.status === "succeeded" || task.status === "failed") {
      files.refresh();
      onFetched();
    }
  }, [task.status, task.finished_at]);
  if (!configured)
    return (
      <Panel title={t("Outside storage")}>
        <ResourceState resource={resource} />
        {resource.data && (
          <Typography variant="body2" color="text.secondary">
            {t(
              "Not set up. S3, SFTP and WebDAV are in System settings → Backup policy.",
            )}
          </Typography>
        )}
      </Panel>
    );
  return (
    <Panel
      title={t("Outside storage")}
      caption={resource.data.config.target}
      action={<Button onClick={files.refresh}>{t("Refresh")}</Button>}
    >
      <ResourceState resource={files} />
      <Notice value={action.notice} />
      {task.action && (
        <Alert
          severity={
            running ? "info" : task.status === "failed" ? "error" : "success"
          }
          sx={{ mb: 2 }}
        >
          {task.action === "photos_send"
            ? t("Sending photos of points")
            : task.action === "photos_return"
              ? `${t("Bringing photos back")} ${task.filename}`
              : task.action === "fetch"
                ? t("Bringing back {0}", [task.filename])
                : t("Sending {0}", [task.filename])}
          {" — "}
          {running
            ? t("in progress")
            : task.status === "failed"
              ? serverMessage(task.message)
              : t("done")}
          {running && (
            <LinearProgress sx={{ mt: 1 }} aria-label={t("in progress")} />
          )}
        </Alert>
      )}
      <DataTable
        rows={files.data?.items || []}
        empty="No copies there yet"
        columns={[
          { key: "filename", label: t("Backup archive") },
          {
            key: "size_bytes",
            label: t("Size"),
            render: (r) => bytes(r.size_bytes),
          },
        ]}
        actions={(r) =>
          local.includes(r.filename) ? (
            <Typography variant="body2" color="text.secondary">
              {t("Also on the caster")}
            </Typography>
          ) : (
            <Button
              size="small"
              disabled={running || action.busy}
              onClick={() =>
                action.run(async () => {
                  await api(`${REMOTE}/fetch`, {
                    method: "POST",
                    body: { filename: r.filename },
                  });
                  resource.refresh();
                  return { message: "The transfer has started" };
                })
              }
            >
              {t("Bring back to the caster")}
            </Button>
          )
        }
      />
      <Typography variant="h6" component="h3" sx={{ mt: 3, mb: 0.5 }}>
        {t("Photos of points")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t(
          "Photos are not in the backups. New ones go to this storage by themselves, encrypted, within half an hour. To return them to a new caster, restore the backup first.",
        )}
      </Typography>
      <Typography sx={{ my: 1.5 }}>
        {t("On the caster: {0}, not sent yet: {1}", [
          resource.data.photos?.total || 0,
          resource.data.photos?.waiting || 0,
        ])}
      </Typography>
      {resource.data.photos?.error && !running && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          {serverMessage(resource.data.photos.error)}
        </Alert>
      )}
      {resource.data.photos?.result && !running && (
        <PhotosResult result={resource.data.photos.result} />
      )}
      <TextField
        size="small"
        type="password"
        label={t("Old passphrase, if it was changed")}
        helperText={t(
          "Needed only to bring back photos sent before the change",
        )}
        value={older}
        onChange={(e) => setOlder(e.target.value)}
        slotProps={{ htmlInput: { autoComplete: "off" } }}
        sx={{ display: "block", mb: 1.5 }}
      />
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1.5}>
        {[
          ["send", "Send new photos", !resource.data.photos?.waiting],
          ["return", "Bring photos back to the caster", false],
        ].map(([name, label, idle]) => (
          <Button
            key={name}
            variant="outlined"
            size="small"
            disabled={idle || running || action.busy}
            onClick={() =>
              action.run(async () => {
                await api(`${REMOTE}/photos`, {
                  method: "POST",
                  body:
                    name === "return" && older
                      ? { action: name, passphrase: older }
                      : { action: name },
                });
                resource.refresh();
                return { message: "The transfer has started" };
              })
            }
          >
            {t(label)}
          </Button>
        ))}
      </Stack>
    </Panel>
  );
}
/** What the last return of photos has brought. */
function PhotosResult({ result }) {
  const bad = result.closed.length + result.damaged.length + result.lost;
  return (
    <Alert severity={bad ? "warning" : "success"} sx={{ mb: 1.5 }}>
      {t("Photos brought back: {0}, were here already: {1}.", [
        result.added,
        result.kept,
      ])}
      {result.lost > 0 && (
        <div>
          {t(
            "Photos without a point on this caster: {0}. Restore the backup with the points.",
            [result.lost],
          )}
        </div>
      )}
      {result.closed.length > 0 && (
        <div>
          {t(
            "Files that did not open: {0}. They have another passphrase: type the old one and repeat.",
            [result.closed.length],
          )}
        </div>
      )}
      {result.damaged.length > 0 && (
        <div>{t("Damaged files: {0}", [result.damaged.join(", ")])}</div>
      )}
    </Alert>
  );
}
export default function BackupRules({ settings, onSaved, Form }) {
  const list = groups(settings);
  const encrypted = bool(settings.backup_encryption_enabled?.value);
  return (
    <Stack spacing={3}>
      {list.slice(0, 2).map((group) => (
        <Form
          key={group.name}
          group={group}
          settings={settings}
          onSaved={onSaved}
        />
      ))}
      <Outside key={encrypted ? "on" : "off"} />
      <Form group={list[2]} settings={settings} onSaved={onSaved} />
    </Stack>
  );
}
