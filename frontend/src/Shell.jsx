import React, { useState } from "react";
import { Box, Drawer, IconButton, Stack, Typography } from "@mui/material";
import SatelliteAlt from "@mui/icons-material/SatelliteAltOutlined";
import ChevronRight from "@mui/icons-material/ChevronRight";
import Menu from "@mui/icons-material/Menu";
import DarkModeOutlined from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlined from "@mui/icons-material/LightModeOutlined";
import Logout from "@mui/icons-material/Logout";
import ShieldOutlined from "@mui/icons-material/ShieldOutlined";
import LocalOfferOutlined from "@mui/icons-material/LocalOfferOutlined";
import { t } from "./i18n";
import { csrfToken } from "./api";
import { useResource } from "./hooks";
import { FontPicker } from "./FontPicker";
import { LanguagePicker } from "./LanguagePicker";

export function Brand() {
  return (
    <Stack
      direction="row"
      spacing={1.25}
      alignItems="center"
      component="a"
      href="/dashboard"
      aria-label="GNSS Caster"
      sx={{ color: "text.primary", textDecoration: "none" }}
    >
      <Box
        sx={(th) => ({
          width: 34,
          height: 34,
          borderRadius: "10px",
          display: "grid",
          placeItems: "center",
          border: `1px solid ${th.awg.edge}`,
          bgcolor: th.awg.soft,
          color: th.awg.ink,
        })}
      >
        <SatelliteAlt sx={{ fontSize: 19 }} />
      </Box>
      <Typography
        sx={{ fontWeight: 700, letterSpacing: "-.025em", whiteSpace: "nowrap" }}
      >
        GNSS{" "}
        <Box component="span" sx={{ color: "primary.main" }}>
          Caster
        </Box>
      </Typography>
    </Stack>
  );
}
const round = (th) => ({
  width: 40,
  height: 40,
  bgcolor: th.awg.panel2,
  border: `1px solid ${th.awg.line}`,
  color: "text.primary",
});
export function ThemeButton({ mode, toggle }) {
  return (
    <IconButton
      sx={round}
      onClick={toggle}
      aria-label={t("Switch to {0} theme", [
        t(mode === "light" ? "dark" : "light"),
      ])}
    >
      {mode === "light" ? (
        <LightModeOutlined fontSize="small" />
      ) : (
        <DarkModeOutlined fontSize="small" />
      )}
    </IconButton>
  );
}
export const barSx = (th) => ({
  height: 64,
  px: { xs: 1.5, md: 3.5 },
  display: "flex",
  alignItems: "center",
  gap: { xs: 0.75, sm: 1.5 },
  position: "sticky",
  top: 0,
  zIndex: 1210,
  bgcolor: th.awg.chrome,
  borderBottom: `1px solid ${th.awg.line}`,
});

const itemSx = (active) => (th) => ({
  display: "flex",
  alignItems: "center",
  gap: 1.5,
  minHeight: 42,
  px: 1.6,
  borderRadius: "10px",
  position: "relative",
  color: active ? th.awg.ink : "text.secondary",
  bgcolor: active ? th.awg.soft : "transparent",
  textDecoration: "none",
  fontSize: ".88rem",
  fontWeight: 580,
  "&:hover": {
    bgcolor: active ? th.awg.soft : th.awg.panel2,
    color: active ? th.awg.ink : "text.primary",
  },
  "&::before": active
    ? {
        content: '""',
        position: "absolute",
        left: -2,
        top: 10,
        bottom: 10,
        width: 3,
        borderRadius: 3,
        bgcolor: th.awg.accent,
      }
    : undefined,
});
function Group({ title, count, children }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        sx={{ px: 1.4, mb: 0.75 }}
      >
        <Typography variant="overline" color="text.secondary">
          {title}
        </Typography>
        {count != null && (
          <Box
            sx={(th) => ({
              px: 1,
              borderRadius: 9,
              fontSize: ".68rem",
              fontWeight: 700,
              bgcolor: th.awg.panel2,
            })}
          >
            {count}
          </Box>
        )}
      </Stack>
      <Stack spacing={0.4}>{children}</Stack>
    </Box>
  );
}
const SIDEBAR_STATIONS = 6;
const rank = (station, path) =>
  path === `/base_stations/${station.id}` ? 0 : station.rtcm === "ok" ? 2 : 1;
function StationLinks({ path }) {
  const health = useResource("/api/diagnostics", 15000);
  const rows = health.data?.stations || [];
  if (!rows.length) return null;
  // A long list would push the menu off the screen: the open station and those
  // that need attention come first, the rest are one click away.
  const shown = [...rows]
    .sort((a, b) => rank(a, path) - rank(b, path))
    .slice(0, SIDEBAR_STATIONS);
  return (
    <Group title={t("Base stations")} count={rows.length}>
      {shown.map((s) => {
        const active = path === `/base_stations/${s.id}`;
        const tone = health.error
          ? "text.disabled"
          : s.rtcm === "ok"
            ? "success.main"
            : "warning.main";
        return (
          <Box
            key={s.id}
            component="a"
            href={`/base_stations/${s.id}`}
            sx={[itemSx(active), { py: 1 }]}
          >
            <Box
              sx={{
                width: 8,
                height: 8,
                borderRadius: 9,
                bgcolor: tone,
                flex: "none",
              }}
            />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography
                className="gnss-mono"
                noWrap
                sx={{
                  fontSize: ".8rem",
                  fontWeight: 650,
                  color: "text.primary",
                }}
              >
                {s.name}
              </Typography>
              <Typography sx={{ fontSize: ".72rem", color: "text.secondary" }}>
                {health.error
                  ? t("Unavailable")
                  : s.rtcm === "ok"
                    ? t("Streaming")
                    : t("Waiting")}
              </Typography>
            </Box>
            <ChevronRight sx={{ fontSize: 18 }} />
          </Box>
        );
      })}
      {rows.length > shown.length && (
        <Box component="a" href="/base_stations" sx={itemSx(false)}>
          {t("All stations ({0})", [rows.length])}
        </Box>
      )}
    </Group>
  );
}
export function Shell({ boot, navigation, path, mode, toggle, children }) {
  const [open, setOpen] = useState(false);
  const nav = (
    <Box
      sx={(th) => ({
        minHeight: "100%",
        display: "flex",
        flexDirection: "column",
        p: 1.75,
        pt: 2.5,
        bgcolor: th.awg.chrome,
      })}
    >
      {navigation.map(([group, items], index) => (
        <React.Fragment key={group}>
          <Group title={t(group)}>
            {items.map(([name, href, Icon]) => {
              const active =
                path === href || (path === "/" && href === "/dashboard");
              return (
                <Box
                  key={href}
                  component="a"
                  href={href}
                  aria-current={active ? "page" : undefined}
                  sx={itemSx(active)}
                >
                  <Icon sx={{ fontSize: 20 }} />
                  {t(name)}
                </Box>
              );
            })}
          </Group>
          {index === 0 && <StationLinks path={path} />}
        </React.Fragment>
      ))}
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        sx={(th) => ({
          mt: "auto",
          pt: 2,
          px: 1.4,
          borderTop: `1px solid ${th.awg.line}`,
          color: "text.secondary",
        })}
      >
        <LocalOfferOutlined sx={{ fontSize: 16 }} />
        <Typography className="gnss-mono" sx={{ fontSize: ".78rem" }}>
          v{boot.version || "dev"}
        </Typography>
      </Stack>
    </Box>
  );
  return (
    <Box sx={{ minHeight: "100vh" }}>
      <Box
        component="a"
        href="#main"
        sx={{
          position: "absolute",
          top: -100,
          zIndex: 1500,
          "&:focus": { top: 8, left: 8, p: 2, bgcolor: "background.paper" },
        }}
      >
        {t("Skip to content")}
      </Box>
      <Box component="header" sx={barSx}>
        <IconButton
          aria-label={t("Open navigation")}
          onClick={() => setOpen(true)}
          sx={{ display: { md: "none" } }}
        >
          <Menu />
        </IconButton>
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            "& p": { display: { xs: "none", sm: "block" } },
          }}
        >
          <Brand />
        </Box>
        <LanguagePicker />
        <ThemeButton mode={mode} toggle={toggle} />
        <Box sx={(th) => ({ "& .MuiIconButton-root": round(th) })}>
          <FontPicker />
        </Box>
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          component="a"
          href="/user_settings"
          sx={(th) => ({
            display: { xs: "none", sm: "flex" },
            height: 40,
            px: 1.75,
            borderRadius: 99,
            border: `1px solid ${th.awg.line}`,
            bgcolor: th.awg.panel,
            color: "text.primary",
            textDecoration: "none",
          })}
        >
          <ShieldOutlined sx={{ fontSize: 18, color: "primary.main" }} />
          <Box>
            <Typography
              sx={{ fontSize: ".84rem", fontWeight: 650, lineHeight: 1.15 }}
            >
              {boot.username || "GNSS"}
            </Typography>
            <Typography
              sx={{
                fontSize: ".7rem",
                color: "text.secondary",
                lineHeight: 1.15,
              }}
            >
              {t(
                boot.role === "admin"
                  ? "Administrator"
                  : boot.role || "Read only",
              )}
            </Typography>
          </Box>
        </Stack>
        <Box component="form" method="post" action="/logout">
          <input type="hidden" name="csrf_token" value={csrfToken()} />
          <IconButton aria-label={t("Sign out")} type="submit">
            <Logout fontSize="small" />
          </IconButton>
        </Box>
      </Box>
      <Box sx={{ display: "flex" }}>
        <Box
          component="nav"
          aria-label={t("Main navigation")}
          sx={(th) => ({
            display: { xs: "none", md: "block" },
            width: 248,
            flex: "none",
            position: "sticky",
            top: 64,
            height: "calc(100vh - 64px)",
            overflowY: "auto",
            borderRight: `1px solid ${th.awg.line}`,
            bgcolor: th.awg.chrome,
          })}
        >
          {nav}
        </Box>
        <Drawer
          open={open}
          onClose={() => setOpen(false)}
          sx={{ zIndex: 1300, "& .MuiDrawer-paper": { width: 270 } }}
        >
          {nav}
        </Drawer>
        <Box sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
      </Box>
    </Box>
  );
}
