import { t, serverMessage } from "../i18n";
import React, { useContext, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { Session } from "../session";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import {
  Confirm,
  Fields,
  Notice,
  Panel,
  ResourceState,
  date,
  number,
} from "../components";

const FORWARD = "/api/logs/forward";
const protocols = [
  ["udp", "UDP", 514],
  ["tcp", "TCP", 514],
  ["tls", "TLS", 6514],
];
const hints = {
  udp: "Understood by every server, but entries may be lost on the way and are not encrypted.",
  tcp: "Entries arrive in order; while the server is away they wait on the caster. Not encrypted: for your own network or VPN.",
  tls: "The same as TCP, but encrypted. The certificate of the server is checked.",
};
const blank = { protocol: "tcp", host: "", port: 514, level: "all", ca: "" };
const schema = (protocol) => [
  {
    key: "host",
    label: "Server",
    required: true,
    help: "A name or an address of rsyslog, Graylog, Wazuh or another syslog server.",
  },
  { key: "port", label: "Port", type: "number", min: 1, max: 65535 },
  {
    key: "level",
    label: "What to send",
    options: [
      { value: "all", label: "Everything" },
      { value: "problems", label: "Warnings and errors" },
      { value: "errors", label: "Only errors" },
    ],
  },
  ...(protocol === "tls"
    ? [
        {
          key: "ca",
          label: "Certificate of your own authority (optional)",
          type: "multiline",
          wide: true,
          help: "PEM text. Needed only if the certificate of the server is issued by your own authority.",
        },
      ]
    : []),
];
export default function JournalForward() {
  const { isAdmin } = useContext(Session),
    resource = useResource(isAdmin ? FORWARD : null, 10000),
    action = useAction();
  const [value, setValue] = useState(null),
    [off, setOff] = useState(false);
  const config = resource.data?.config,
    state = resource.data?.state || {};
  useEffect(() => {
    if (resource.data && !value) setValue({ ...blank, ...config });
  }, [resource.data]);
  if (!isAdmin) return null;
  return (
    <Panel
      title={t("Copy on a syslog server")}
      caption={t(
        "Every new entry is also sent to your log server: it can be found there even if the caster is lost.",
      )}
    >
      <ResourceState resource={resource} />
      <Notice value={action.notice} />
      {config && (
        <Alert severity={state.error ? "error" : "success"} sx={{ mb: 2 }}>
          {t("Entries are sent to {0}", [
            `${config.host}:${config.port} (${config.protocol.toUpperCase()})`,
          ])}
          <br />
          {state.error
            ? `${serverMessage(state.error)}. ${t("Waiting: {0}", [number(state.waiting)])}`
            : state.sent_at
              ? t("Last sent: {0}", [date(state.sent_at)])
              : t("The next entry will be the first.")}
        </Alert>
      )}
      {value && (
        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            action.run(
              () =>
                api(FORWARD, { method: "POST", body: value, timeout: 60000 }),
              resource.refresh,
            );
          }}
        >
          <ToggleButtonGroup
            exclusive
            size="small"
            color="primary"
            value={value.protocol}
            aria-label={t("Protocol")}
            onChange={(_, protocol) =>
              protocol &&
              setValue({
                ...value,
                protocol,
                port: protocols.some(([, , port]) => port === value.port)
                  ? protocols.find(([key]) => key === protocol)[2]
                  : value.port,
              })
            }
          >
            {protocols.map(([key, name]) => (
              <ToggleButton key={key} value={key}>
                {name}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mt: 1, mb: 3 }}
          >
            {t(hints[value.protocol])}
          </Typography>
          <Fields
            schema={schema(value.protocol)}
            value={value}
            onChange={setValue}
            disabled={action.busy}
          />
          <Stack
            direction="row"
            useFlexGap
            flexWrap="wrap"
            spacing={2}
            sx={{ mt: 3 }}
          >
            <Button type="submit" variant="contained" disabled={action.busy}>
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
              "Only new entries are sent. Passwords and keys never get into the journal.",
            )}
          </Typography>
        </Box>
      )}
      {off && (
        <Confirm
          title="Stop sending the journal?"
          description="Entries already sent stay on the server. The journal on the caster is not affected."
          onClose={() => setOff(false)}
          onConfirm={async () => {
            const result = await api(FORWARD, {
              method: "POST",
              body: { off: true },
            });
            setValue(blank);
            resource.refresh();
            action.setNotice({ severity: "info", text: result.message });
            return result;
          }}
        />
      )}
    </Panel>
  );
}
