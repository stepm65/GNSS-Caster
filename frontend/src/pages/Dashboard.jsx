import React, { useContext, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import CellTower from "@mui/icons-material/CellTower";
import Refresh from "@mui/icons-material/Refresh";
import ChevronRight from "@mui/icons-material/ChevronRight";
import { t, getLocale, serverMessage } from "../i18n";
import { Session } from "../session";
import { useResource } from "../hooks";
import Before from "./Before";
import {
  DataTable,
  Empty,
  PageTitle,
  Panel,
  ResourceState,
  Status,
  number,
} from "../components";

const line = (th) => `1px solid ${th.awg.line}`;
function Section({ title, note, action, children }) {
  return (
    <Box component="section" sx={{ mb: 3.5 }}>
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ mb: 1.75 }}
      >
        <Stack direction="row" spacing={1.5} alignItems="baseline">
          <Typography variant="h5" component="h2">
            {title}
          </Typography>
          {note && (
            <Typography variant="body2" color="text.secondary">
              {note}
            </Typography>
          )}
        </Stack>
        {action}
      </Stack>
      {children}
    </Box>
  );
}
function Cells({ items, large }) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: `repeat(${items.length}, minmax(0,1fr))`,
      }}
    >
      {items.map(([name, value, tone], i) => (
        <Box
          key={name}
          sx={(th) => ({
            pl: i ? { xs: 1.25, sm: 2 } : 0,
            pr: 1,
            borderLeft: i ? line(th) : 0,
          })}
        >
          <Stack direction="row" spacing={0.9} alignItems="center">
            {tone && (
              <Box
                sx={{
                  width: 7,
                  height: 7,
                  borderRadius: 9,
                  bgcolor: tone,
                  flex: "none",
                }}
              />
            )}
            <Typography sx={{ fontSize: ".76rem", color: "text.secondary" }}>
              {name}
            </Typography>
          </Stack>
          <Typography
            sx={{
              mt: 0.4,
              fontWeight: 680,
              letterSpacing: "-.02em",
              fontVariantNumeric: "tabular-nums",
              fontSize: large ? { xs: "1.1rem", sm: "1.4rem" } : ".92rem",
            }}
          >
            {value}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
function StationCard({ station, live, error }) {
  const info = live?.telemetry || {};
  const ok = !error && station.rtcm === "ok";
  const rule = <Box sx={(th) => ({ borderTop: line(th), my: 2 })} />;
  return (
    <Panel>
      <Stack direction="row" spacing={1.75} alignItems="center">
        <Box
          sx={(th) => ({
            width: 44,
            height: 44,
            flex: "none",
            borderRadius: "12px",
            display: "grid",
            placeItems: "center",
            border: `1px solid ${th.awg.edge}`,
            bgcolor: th.awg.soft,
            color: th.awg.ink,
          })}
        >
          <CellTower />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            className="gnss-mono"
            component="h3"
            sx={{
              fontSize: { xs: ".95rem", sm: "1.12rem" },
              fontWeight: 700,
              overflowWrap: "anywhere",
            }}
          >
            {station.name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[
              live?.receiver_model,
              live?.connection_type === "bluetooth"
                ? "Bluetooth"
                : live?.connection_type,
            ]
              .filter(Boolean)
              .join(" · ") || "—"}
          </Typography>
        </Box>
        <Status
          value={error ? "unknown" : station.rtcm}
          text={ok ? t("Streaming") : undefined}
        />
      </Stack>
      {!ok && !error && station.message && (
        <Typography variant="body2" color="warning.main" sx={{ mt: 1.5 }}>
          {serverMessage(station.message)}
        </Typography>
      )}
      {rule}
      <Cells
        large
        items={[
          [
            t("RTCM age"),
            station.last_frame_age_seconds == null || error
              ? "—"
              : t("{0} s", [number(station.last_frame_age_seconds)]),
            ok ? "success.main" : "warning.main",
          ],
          [
            t("Satellites"),
            info.satellites_used == null
              ? "—"
              : `${info.satellites_used} / ${info.satellites_visible ?? "—"}`,
            "info.main",
          ],
          [t("Rovers"), number(live?.rover_clients)],
        ]}
      />
      {rule}
      <Cells
        items={[
          [t("Frames received"), number(station.frames_parsed)],
          [
            t("Damaged corrections"),
            station.loss_percent == null
              ? "—"
              : `${number(station.loss_percent)} %`,
            station.loss_percent >= 5 ? "error.main" : undefined,
          ],
          [
            t("Corrections, 24 h"),
            station.availability_24h == null
              ? "—"
              : `${number(station.availability_24h)} %`,
          ],
        ]}
      />
      {rule}
      <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap">
        <Button
          size="small"
          variant="contained"
          href={`/base_stations/${station.id}`}
        >
          {t("Manage")}
        </Button>
        <Button size="small" variant="outlined" href="/diagnostics">
          {t("Diagnostics")}
        </Button>
        <Button size="small" variant="outlined" href="/rtcm_settings">
          {t("RTCM messages")}
        </Button>
      </Stack>
    </Panel>
  );
}
function Tile({ name, value, unit, caption, tone, level, warn = level > 90 }) {
  return (
    <Box
      sx={(th) => ({
        position: "relative",
        overflow: "hidden",
        minHeight: 148,
        p: 2.25,
        borderRadius: "16px",
        border: line(th),
        bgcolor: "background.paper",
      })}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography
          sx={{ fontSize: ".78rem", fontWeight: 650, color: "text.secondary" }}
        >
          {name}
        </Typography>
        <Box
          sx={{
            width: 8,
            height: 8,
            borderRadius: 9,
            bgcolor:
              value == null
                ? "text.disabled"
                : warn
                  ? "error.main"
                  : "success.main",
          }}
        />
      </Stack>
      <Typography
        sx={{
          mt: 0.75,
          fontSize: "1.95rem",
          fontWeight: 700,
          letterSpacing: "-.04em",
          lineHeight: 1.2,
        }}
      >
        {value == null
          ? "—"
          : `${Number(value).toLocaleString(getLocale(), { maximumFractionDigits: 1 })}${unit}`}
      </Typography>
      <Typography sx={{ fontSize: ".76rem", color: "text.secondary" }}>
        {caption}
      </Typography>
      {level != null && (
        <Box
          role="img"
          aria-label={`${name}: ${Math.round(level)}%`}
          sx={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: `${Math.max(3, Math.min(100, level) * 0.42)}px`,
            borderTop: "3px solid",
            borderColor: tone,
            "&::after": {
              content: '""',
              position: "absolute",
              inset: 0,
              bgcolor: tone,
              opacity: 0.14,
            },
          }}
        />
      )}
    </Box>
  );
}
// The same limits as in the warning about a weak link.
function WifiTile({ wifi }) {
  const signal = wifi.signal_dbm,
    weak = signal <= -75;
  const quality = weak ? t("Weak") : signal < -70 ? t("Fair") : t("Good");
  return (
    <Tile
      name={t("Wi-Fi signal")}
      value={signal}
      unit=" dBm"
      // -50 dBm and better is a full scale, -100 is nothing.
      level={Math.min(100, Math.max(0, 2 * (signal + 100)))}
      warn={weak}
      caption={[quality, wifi.ssid].filter(Boolean).join(" · ")}
      tone={weak ? "error.main" : "info.main"}
    />
  );
}
function uptime(seconds) {
  if (seconds == null) return "—";
  const days = Math.floor(seconds / 86400),
    hours = Math.floor((seconds % 86400) / 3600),
    minutes = Math.floor((seconds % 3600) / 60);
  return days
    ? t("{0}d {1}h", [days, hours])
    : t("{0}h {1}m", [hours, minutes]);
}
// Beyond this many stations cards are replaced by one compact table.
const CARD_LIMIT = 4;
function StationTable({ stations, live, error }) {
  const rows = [...stations].sort(
    (a, b) => (a.rtcm === "ok") - (b.rtcm === "ok"),
  );
  return (
    <Panel sx={{ gridColumn: "1 / -1" }}>
      <DataTable
        rows={rows}
        columns={[
          {
            key: "name",
            label: t("Station"),
            render: (s) => (
              <Button href={`/base_stations/${s.id}`} sx={{ px: 0 }}>
                {s.name}
              </Button>
            ),
          },
          {
            key: "rtcm",
            label: t("Corrections"),
            render: (s) => (
              <Status
                value={error ? "unknown" : s.rtcm}
                text={!error && s.rtcm === "ok" ? t("Streaming") : undefined}
              />
            ),
          },
          {
            key: "age",
            label: t("RTCM age"),
            render: (s) =>
              s.last_frame_age_seconds == null || error
                ? "—"
                : t("{0} s", [number(s.last_frame_age_seconds)]),
          },
          {
            key: "availability_24h",
            label: t("Corrections, 24 h"),
            render: (s) =>
              s.availability_24h == null
                ? "—"
                : `${number(s.availability_24h)} %`,
          },
          {
            key: "satellites",
            label: t("Satellites"),
            render: (s) => live[s.id]?.telemetry?.satellites_used ?? "—",
          },
          {
            key: "rovers",
            label: t("Rovers"),
            render: (s) => number(live[s.id]?.rover_clients),
          },
        ]}
      />
    </Panel>
  );
}
function ReadyBanner({ resource }) {
  const data = resource.data;
  if (!data || resource.error) return <ResourceState resource={resource} />;
  const stations = data.stations || [],
    waiting = stations.filter((s) => !s.ready);
  if (!stations.length) return null;
  return (
    <Alert
      severity={waiting.length ? "warning" : "success"}
      sx={{ mb: 2.5 }}
      action={
        <Button size="small" href="/diagnostics">
          {t("Diagnostics")}
        </Button>
      }
    >
      <Typography fontWeight={650}>
        {waiting.length
          ? t("Ready for field work: {0} of {1} stations", [
              stations.length - waiting.length,
              stations.length,
            ])
          : t("Ready for field work")}
      </Typography>
      {waiting.slice(0, 5).map((s) => (
        <Typography key={s.id} variant="body2">
          {s.name}: {(s.issues || []).map(serverMessage).join(" · ")}
        </Typography>
      ))}
      {waiting.length > 5 && (
        <Typography variant="body2">
          {t("And {0} more", [waiting.length - 5])}
        </Typography>
      )}
    </Alert>
  );
}
function HostBanner({ health }) {
  const { power, wifi } = health || {};
  if (!power?.weak && !wifi?.weak) return null;
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2.5 }}
      action={
        power?.weak && (
          <Button
            size="small"
            color="inherit"
            href="/system_configuration?tab=power"
          >
            {t("Details")}
          </Button>
        )
      }
    >
      {power?.weak && (
        <Typography variant="body2">
          {t(
            "Weak power: the voltage keeps dropping. Receivers may disconnect and the memory card may be damaged. Use the original power supply and a short thick cable.",
          )}
        </Typography>
      )}
      {wifi?.weak && (
        <Typography variant="body2">
          {t(
            "Weak Wi-Fi: {0} dBm. Corrections may come with breaks. Move the caster closer to the router or connect it with a cable.",
            [wifi.signal],
          )}
        </Typography>
      )}
    </Alert>
  );
}
function SetupBanner({ counts }) {
  const { canEdit } = useContext(Session);
  if (!canEdit || !counts) return null;
  const missing = [
    [counts.base_stations, t("a receiver")],
    [counts.mountpoints, t("a mountpoint")],
    [counts.rovers, t("a rover")],
  ]
    .filter(([count]) => count === 0)
    .map(([, name]) => name);
  if (!missing.length) return null;
  return (
    <Alert
      severity="info"
      sx={{ mb: 2.5 }}
      action={
        <Button size="small" href="/setup">
          {t("Open the wizard")}
        </Button>
      }
    >
      <Typography fontWeight={650}>{t("Setup is not finished")}</Typography>
      <Typography variant="body2">
        {t("Still missing: {0}", [missing.join(", ")])}
      </Typography>
    </Alert>
  );
}
export function Dashboard() {
  const health = useResource("/api/diagnostics", 15000),
    system = useResource("/api/status"),
    bt = useResource("/api/bluetooth/status", 15000),
    ntrip = useResource("/api/ntrip/status", 15000),
    ready = useResource("/api/system/readiness", 30000);
  const [before, setBefore] = useState(false);
  const stations = health.data?.stations || [],
    res = system.data?.resources || {},
    db = system.data?.database || {};
  const live = Object.fromEntries(
    (bt.data?.stations || []).map((s) => [s.id, s]),
  );
  const good = stations.filter((s) => s.rtcm === "ok").length;
  const all = [health, system, bt, ntrip, ready];
  return (
    <>
      <PageTitle
        eyebrow="GNSS CASTER"
        title={t("Overview")}
        description={t(
          "Your base stations and field connections, at a glance.",
        )}
        action={
          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
            <Button variant="contained" onClick={() => setBefore(true)}>
              {t("Before you leave")}
            </Button>
            <Button
              variant="outlined"
              startIcon={<Refresh />}
              onClick={() => all.forEach((r) => r.refresh())}
            >
              {t("Refresh")}
            </Button>
          </Stack>
        }
      />
      {before && <Before onClose={() => setBefore(false)} />}
      <ResourceState resource={health} />
      <ResourceState resource={system} />
      <ResourceState resource={ntrip} />
      <SetupBanner counts={system.data?.database} />
      <HostBanner health={res.health} />
      <ReadyBanner resource={ready} />
      <Box
        sx={(th) => ({
          display: "grid",
          gridTemplateColumns: { xs: "1fr 1fr", lg: "repeat(4,1fr)" },
          border: line(th),
          borderRadius: "14px",
          bgcolor: "background.paper",
          px: 1,
          py: 1.5,
          mb: 3.5,
          rowGap: 1.5,
        })}
      >
        {[
          [
            t("Fresh corrections"),
            health.error ? t("Unknown") : `${good} / ${stations.length}`,
          ],
          [
            t("Rovers online"),
            ntrip.error ? "—" : number(ntrip.data?.connections?.length),
          ],
          [t("Mountpoints"), number(db.mountpoints)],
          [t("Uptime"), uptime(system.data?.uptime_seconds)],
        ].map(([name, value], i) => (
          <Stack
            key={name}
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            spacing={1}
            sx={(th) => ({
              px: 1.75,
              borderLeft: { xs: i % 2 ? line(th) : 0, lg: i ? line(th) : 0 },
            })}
          >
            <Typography sx={{ fontSize: ".78rem", color: "text.secondary" }}>
              {name}
            </Typography>
            <Typography
              sx={{ fontWeight: 680, fontSize: ".95rem", whiteSpace: "nowrap" }}
            >
              {value}
            </Typography>
          </Stack>
        ))}
      </Box>
      <Section
        title={t("Base stations")}
        action={
          <Button href="/base_stations" size="small" endIcon={<ChevronRight />}>
            {t("Manage stations")}
          </Button>
        }
      >
        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "minmax(0,1fr)",
              lg: "repeat(2, minmax(0,1fr))",
            },
          }}
        >
          {stations.length > CARD_LIMIT ? (
            <StationTable
              stations={stations}
              live={live}
              error={health.error}
            />
          ) : (
            stations.map((s) => (
              <StationCard
                key={s.id}
                station={s}
                live={live[s.id]}
                error={health.error}
              />
            ))
          )}
          {!stations.length && health.data && !health.error && (
            <Panel>
              <Empty title={t("No base stations configured")} />
            </Panel>
          )}
          <Panel
            title={t("Field connections")}
            caption={t("Rovers currently receiving corrections")}
            action={
              <Status
                value={
                  ntrip.error
                    ? "unknown"
                    : ntrip.data?.running
                      ? "running"
                      : "stopped"
                }
                text={
                  ntrip.error
                    ? t("Unavailable")
                    : ntrip.data?.running
                      ? t("NTRIP online")
                      : t("NTRIP offline")
                }
              />
            }
          >
            <DataTable
              rows={ntrip.data?.connections || []}
              empty={t("No rovers connected")}
              columns={[
                { key: "rover", label: t("Rover") },
                {
                  key: "mountpoint",
                  render: (r) => (
                    <span className="gnss-mono">{r.mountpoint}</span>
                  ),
                },
                {
                  key: "duration",
                  label: t("Session"),
                  render: (r) =>
                    t("{0} min", [Math.floor((r.duration || 0) / 60)]),
                },
              ]}
            />
          </Panel>
        </Box>
      </Section>
      <Section title={t("Host resources")} note={system.data?.system?.hostname}>
        <Box
          sx={{
            display: "grid",
            gap: 1.75,
            gridTemplateColumns: {
              xs: "1fr 1fr",
              lg: `repeat(${res.wifi ? 5 : 4},1fr)`,
            },
          }}
        >
          <Tile
            name={t("CPU")}
            value={res.cpu_percent}
            level={res.cpu_percent}
            unit="%"
            caption={t("Current load")}
            tone="info.main"
          />
          <Tile
            name={t("Memory")}
            value={res.memory_percent}
            level={res.memory_percent}
            unit="%"
            caption={t("In use")}
            tone="primary.main"
          />
          <Tile
            name={t("Storage")}
            value={res.disk_percent}
            level={res.disk_percent}
            unit="%"
            caption={t("In use")}
            tone="success.main"
          />
          <Tile
            name={t("CPU temperature")}
            value={res.cpu_temp_c}
            unit=" °C"
            caption={t("Caster computer")}
          />
          {res.wifi && <WifiTile wifi={res.wifi} />}
        </Box>
      </Section>
      <Typography variant="caption" color="text.secondary">
        {health.updatedAt
          ? t("Updated {0}", [health.updatedAt.toLocaleTimeString(getLocale())])
          : t("Waiting for station data")}
      </Typography>
    </>
  );
}
