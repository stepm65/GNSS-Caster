import { t, serverMessage } from "../i18n";
import React, { useContext, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import CheckCircleOutlined from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutline from "@mui/icons-material/ErrorOutline";
import RadioButtonUnchecked from "@mui/icons-material/RadioButtonUnchecked";
import Autorenew from "@mui/icons-material/Autorenew";
import { Session } from "../session";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import { certificateHint } from "../journal";
import {
  Confirm,
  Fields,
  Metric,
  GridBox,
  Notice,
  Panel,
  ResourceState,
  date,
} from "../components";

const own = "/etc/gnss-caster/tls/fullchain.pem";
const methods = [
  ["rfc2136", "Own DNS server"],
  ["cloudflare", "Cloudflare"],
  ["http", "Port 80 from the Internet"],
];
const explain = {
  rfc2136:
    "The caster adds a temporary TXT record on your DNS server (BIND, Knot, PowerDNS). Nothing has to be open from the Internet.",
  cloudflare:
    "The caster adds a temporary TXT record through the Cloudflare API. Nothing has to be open from the Internet.",
  http: "Let's Encrypt opens port 80 of this caster from the Internet. The port may be opened only for the time of the request.",
};
const stored = "A value is stored. Leave blank to keep it.";
function schema(method, secrets) {
  const secret = (key) => ({
    required: !secrets.includes(key),
    help: secrets.includes(key) ? stored : undefined,
  });
  return [
    {
      key: "domain",
      label: "Domain name of the cabinet",
      required: true,
      help: "For example caster.example.com. The certificate is valid only for this name.",
    },
    {
      key: "email",
      label: "Email for Let's Encrypt (optional)",
    },
    ...(method === "rfc2136"
      ? [
          { key: "server", label: "DNS server address", required: true },
          { key: "port", label: "Port", type: "number", min: 1, max: 65535 },
          {
            key: "zone",
            label: "DNS zone",
            required: true,
            help: "For example example.com.",
          },
          { key: "key_name", label: "TSIG key name", required: true },
          {
            key: "algorithm",
            label: "TSIG algorithm",
            options: ["hmac-sha256", "hmac-sha512"].map((value) => ({
              value,
              label: value,
              literal: true,
            })),
          },
          {
            key: "key_secret",
            label: "TSIG key secret",
            type: "password",
            ...secret("key_secret"),
          },
        ]
      : []),
    ...(method === "cloudflare"
      ? [
          {
            key: "api_token",
            label: "Cloudflare API token",
            type: "password",
            required: secret("api_token").required,
            help: secrets.includes("api_token")
              ? stored
              : "The token needs the right to edit DNS of this zone only.",
          },
        ]
      : []),
    ...(method !== "http"
      ? [
          {
            key: "alias",
            label: "Another record name (optional)",
            wide: true,
            help: "Only if _acme-challenge of your domain is a CNAME to a record in another zone.",
          },
        ]
      : []),
  ];
}
function bindExample(value) {
  const key = value.key_name || "gnss-caster",
    record =
      value.alias || `_acme-challenge.${value.domain || "caster.example.com"}`;
  return `tsig-keygen -a ${value.algorithm} ${key} > /etc/bind/gnss-caster.key
chown root:bind /etc/bind/gnss-caster.key && chmod 640 /etc/bind/gnss-caster.key

include "/etc/bind/gnss-caster.key";
zone "${value.zone || "example.com"}" {
    …
    update-policy {
        grant ${key} name ${record}. TXT;
    };
};`;
}
function Code({ children }) {
  return (
    <Box
      component="pre"
      tabIndex={0}
      sx={{
        p: 2,
        borderRadius: 2,
        bgcolor: "action.hover",
        fontSize: ".75rem",
        overflow: "auto",
      }}
    >
      {children}
    </Box>
  );
}
function steps(state, method) {
  return [
    ["settings", "Reading the settings"],
    ["account", "Signing in to Let's Encrypt"],
    ["proof", "Preparing the proof that the name is yours"],
    ...(method === "http"
      ? []
      : [["spread", "Waiting until every DNS server shows the record"]]),
    ["check", "Let's Encrypt is checking the name"],
    ["issue", "Receiving the certificate"],
    ...(state.action === "test"
      ? []
      : [["install", "Installing the certificate"]]),
  ];
}
function Progress({ state, method, waiting }) {
  const list = steps(state, method),
    at = list.findIndex(([key]) => key === state.step),
    done = !waiting && state.status === "succeeded",
    failed = !waiting && state.status === "failed";
  return (
    <Box sx={{ mt: 3 }} role="status">
      <Typography variant="h6">
        {state.action === "test" ? t("Trial check") : t("Certificate request")}
        {state.domain && !waiting ? ` · ${state.domain}` : ""}
      </Typography>
      {!done && !failed && (
        <LinearProgress aria-label={t("Certificate request")} sx={{ my: 1 }} />
      )}
      <Stack component="ol" spacing={0.75} sx={{ listStyle: "none", p: 0 }}>
        {list.map(([key, name], i) => {
          const passed = done || (!waiting && i < at),
            here = !waiting && !done && i === at;
          const [Icon, color] = passed
            ? [CheckCircleOutlined, "success.main"]
            : here
              ? failed
                ? [ErrorOutline, "error.main"]
                : [Autorenew, "primary.main"]
              : [RadioButtonUnchecked, "text.disabled"];
          return (
            <Stack
              component="li"
              key={key}
              direction="row"
              spacing={1.25}
              alignItems="center"
            >
              <Icon fontSize="small" sx={{ color }} />
              <Typography
                variant="body2"
                color={passed || here ? "text.primary" : "text.secondary"}
              >
                {t(name)}
              </Typography>
            </Stack>
          );
        })}
      </Stack>
      {(done || failed) && (
        <Alert severity={done ? "success" : "error"}>
          {serverMessage(state.message)}
          {state.finished_at ? ` · ${date(state.finished_at)}` : ""}
          {failed && certificateHint(state.message || "") && (
            <Typography variant="body2" sx={{ mt: 1 }}>
              {t(certificateHint(state.message))}
            </Typography>
          )}
        </Alert>
      )}
    </Box>
  );
}
function Current({ tls }) {
  const data = tls.data;
  if (!data) return null;
  const info = data.certificate_info || {},
    days = info.days_remaining;
  if (!data.https_enabled)
    return (
      <Alert severity="warning">
        {t(
          "HTTPS is off: the cabinet works over plain HTTP. Turn it on with the installer first, then request a certificate here.",
        )}
      </Alert>
    );
  const names = (info.subject_alt_names || []).map((x) =>
    x.replace(/^DNS:/, ""),
  );
  return (
    <>
      <GridBox columns={3}>
        <Metric
          label={t("Certificate type")}
          value={
            data.tls_mode === "letsencrypt"
              ? "Let's Encrypt"
              : data.tls_mode === "selfsigned"
                ? t("Self-signed")
                : t("Your own")
          }
          caption={
            data.tls_mode === "selfsigned"
              ? t("Browsers do not trust it")
              : info.issuer_common_name
          }
        />
        <Metric
          label={t("Days left")}
          value={days ?? "—"}
          caption={
            info.not_after ? t("Valid until {0}", [date(info.not_after)]) : ""
          }
        />
        <Metric
          label={t("Issued for")}
          value={
            <Box
              component="span"
              sx={{ fontSize: "1rem", wordBreak: "break-all" }}
            >
              {names.join(", ") || info.subject_common_name || "—"}
            </Box>
          }
          caption={
            names.length ? "" : t("The name is not listed as browsers require")
          }
        />
      </GridBox>
      {info.error && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {info.error}
        </Alert>
      )}
      {days != null && days < 15 && (
        <Alert severity={days < 0 ? "error" : "warning"} sx={{ mt: 2 }}>
          {days < 0
            ? t("The certificate has expired.")
            : t("The certificate expires in {0} days.", [days])}
        </Alert>
      )}
    </>
  );
}
export default function Certificate({ tls }) {
  const { isAdmin } = useContext(Session),
    action = useAction();
  const [pending, setPending] = useState(0),
    [value, setValue] = useState(null),
    [confirm, setConfirm] = useState(null),
    [poll, setPoll] = useState(0);
  const resource = useResource(
    isAdmin ? "/api/system/certificate" : null,
    poll,
  );
  const data = resource.data,
    state = data?.state || {},
    waiting = pending > 0 && !(state.started_at >= pending),
    running = waiting || state.status === "running";
  useEffect(() => {
    if (data && !value)
      setValue({
        method: "rfc2136",
        port: 53,
        algorithm: "hmac-sha256",
        domain: /[a-z]/i.test(data.opened_as || "") ? data.opened_as : "",
        ...data.config,
      });
  }, [data]);
  useEffect(() => {
    setPoll(running ? 2000 : 0);
    if (!running && state.status === "succeeded") tls.refresh();
  }, [running]);
  const secrets = data?.config?.secrets_set || [];
  const byName = data?.config?.domain && data.opened_as !== data.config.domain;
  function start(kind) {
    return action.run(
      async () => {
        const { secrets_set, ...body } = value;
        return api("/api/system/certificate", {
          method: "POST",
          body: { ...body, action: kind },
          timeout: 60000,
        });
      },
      (result) => {
        setPending(result.requested_at);
        setPoll(2000);
        resource.refresh();
      },
    );
  }
  return (
    <Stack spacing={3}>
      <Panel
        title={t("HTTPS certificate")}
        caption={t("What browsers see when they open the cabinet.")}
      >
        <ResourceState resource={tls} />
        <Current tls={tls} />
        {tls.data?.cert_path === own && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {t(
              "Renewed by itself: checked every night and replaced when fewer than 30 days are left.",
            )}{" "}
            {data?.config?.method === "http" &&
              t(
                "Port 80 must be open from the Internet at that moment. If you open it only for the request, open it again when the caster reminds you.",
              )}
          </Typography>
        )}
        {tls.data?.cert_path === own &&
          data?.config?.method === "http" &&
          tls.data.certificate_info?.days_remaining < 30 && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              {t(
                "Time to renew: open port 80 to the caster and press “Get the certificate”.",
              )}
            </Alert>
          )}
        {isAdmin &&
          tls.data?.tls_mode === "letsencrypt" &&
          tls.data?.cert_path !== own && (
            <Button
              sx={{ mt: 2 }}
              variant="outlined"
              onClick={() =>
                setConfirm({
                  title: "Renew HTTPS certificates?",
                  description: "Runs certificate renewal on the caster.",
                })
              }
            >
              {t("Renew certificates")}
            </Button>
          )}
      </Panel>
      {isAdmin && (
        <Panel
          title={t("New Let's Encrypt certificate")}
          caption={t(
            "Free and trusted by browsers. First choose how to prove that the name is yours.",
          )}
        >
          <ResourceState resource={resource} />
          <Notice value={action.notice} />
          {value && (
            <Box
              component="form"
              onSubmit={(e) => {
                e.preventDefault();
                if (e.nativeEvent.submitter?.value === "test") start("test");
                else setConfirm({ issue: true });
              }}
            >
              <ToggleButtonGroup
                exclusive
                size="small"
                color="primary"
                value={value.method}
                aria-label={t("Way to prove the name")}
                onChange={(_, method) =>
                  method && setValue({ ...value, method })
                }
                sx={{ flexWrap: "wrap" }}
              >
                {methods.map(([key, name]) => (
                  <ToggleButton key={key} value={key}>
                    {t(name)}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mt: 1, mb: 3 }}
              >
                {t(explain[value.method])}
              </Typography>
              <Fields
                schema={schema(value.method, secrets)}
                value={value}
                onChange={setValue}
                disabled={running || action.busy}
              />
              {value.method === "http" && (
                <Box component="ol" sx={{ mt: 2, mb: 0, pl: 3 }}>
                  {[
                    "In public DNS the name must lead to your external address.",
                    "On the router, forward external port 80 to port 80 of the caster. Port 443 is not needed.",
                    "Run the check, then get the certificate. After that the forwarding can be removed.",
                  ].map((line) => (
                    <Typography component="li" variant="body2" key={line}>
                      {t(line)}
                    </Typography>
                  ))}
                </Box>
              )}
              {value.method === "rfc2136" && (
                <Box component="details" sx={{ mt: 2 }}>
                  <Typography component="summary" sx={{ cursor: "pointer" }}>
                    {t("What to add in BIND")}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 1 }}>
                    {t(
                      "Create the key on the DNS server, include the file in named.conf and let this key change only one record:",
                    )}
                  </Typography>
                  <Code>{bindExample(value)}</Code>
                  {value.alias ? (
                    <>
                      <Typography variant="body2" sx={{ mt: 1 }}>
                        {t(
                          "In the zone of the cabinet add one permanent record:",
                        )}
                      </Typography>
                      <Code>{`_acme-challenge.${value.domain || "caster.example.com"}. IN CNAME ${value.alias}.`}</Code>
                    </>
                  ) : (
                    <Typography variant="body2" sx={{ mt: 1 }}>
                      {t(
                        "After this BIND changes the zone by itself: edit it by hand only between rndc freeze and rndc thaw. If you would rather not touch the main zone, keep the temporary record in another one and enter its name in “Another record name”.",
                      )}
                    </Typography>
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
                  name="kind"
                  value="test"
                  variant="outlined"
                  disabled={running || action.busy}
                >
                  {t("Check without issuing")}
                </Button>
                <Button
                  type="submit"
                  name="kind"
                  value="issue"
                  variant="contained"
                  disabled={running || action.busy || !tls.data?.https_enabled}
                >
                  {t("Get the certificate")}
                </Button>
              </Stack>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mt: 1.5 }}
              >
                {t(
                  "Start with the check: it goes through every step with the test service of Let's Encrypt and changes nothing. The number of real requests per week is limited.",
                )}
              </Typography>
            </Box>
          )}
          {(running || state.status) && (
            <Progress
              state={state}
              waiting={waiting}
              method={data?.config?.method || value?.method}
            />
          )}
          {byName && (
            <Alert severity="info" sx={{ mt: 2 }}>
              {t(
                "The cabinet is open as {0}. The browser will trust the certificate only at https://{1} — this name must lead to the caster in your internal DNS.",
                [data.opened_as, data.config.domain],
              )}
            </Alert>
          )}
        </Panel>
      )}
      {confirm && (
        <Confirm
          title={
            confirm.issue ? t("Request a real certificate?") : confirm.title
          }
          description={
            confirm.issue
              ? t(
                  "When it is ready, nginx switches to it by itself. Corrections for the rovers are not interrupted. If anything goes wrong, the current certificate stays.",
                )
              : confirm.description
          }
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            if (confirm.issue) {
              start("issue");
              return {};
            }
            const result = await api("/api/system/tls/renew", {
              method: "POST",
              body: { force: false },
              timeout: 180000,
            });
            action.setNotice({ severity: "info", text: result.message });
            tls.refresh();
            return result;
          }}
        />
      )}
    </Stack>
  );
}
