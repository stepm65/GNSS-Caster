import { t, getLanguage, subscribeLanguage } from "./i18n";
import { LanguagePicker } from "./LanguagePicker";
import { FontPicker } from "./FontPicker";
import {
  fontStack,
  getFonts,
  loadSelectedFonts,
  subscribeFonts,
} from "./fonts";
import { buildTheme } from "./theme";
import { Shell } from "./Shell";
import { Dashboard } from "./pages/Dashboard";
import React, {
  useState,
  useMemo,
  useSyncExternalStore,
  lazy,
  Suspense,
} from "react";
import { createRoot } from "react-dom/client";
import { CacheProvider } from "@emotion/react";
import createCache from "@emotion/cache";
import {
  createTheme,
  ThemeProvider,
  CssBaseline,
  Box,
  Button,
  Drawer,
  Divider,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Toolbar,
  Typography,
  Avatar,
  Alert,
} from "@mui/material";
import DashboardOutlined from "@mui/icons-material/DashboardOutlined";
import MapOutlined from "@mui/icons-material/MapOutlined";
import GpsFixed from "@mui/icons-material/GpsFixed";
import CellTower from "@mui/icons-material/CellTower";
import Route from "@mui/icons-material/Route";
import HubOutlined from "@mui/icons-material/HubOutlined";
import Tune from "@mui/icons-material/Tune";
import MonitorHeartOutlined from "@mui/icons-material/MonitorHeartOutlined";
import ReceiptLong from "@mui/icons-material/ReceiptLong";
import BackupOutlined from "@mui/icons-material/BackupOutlined";
import SettingsOutlined from "@mui/icons-material/SettingsOutlined";
import ShieldOutlined from "@mui/icons-material/ShieldOutlined";
import Menu from "@mui/icons-material/Menu";
import DarkModeOutlined from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlined from "@mui/icons-material/LightModeOutlined";
import Logout from "@mui/icons-material/Logout";
import SatelliteAlt from "@mui/icons-material/SatelliteAlt";
import { csrfToken } from "./api";
import { Session } from "./session";
import { Diagnostics, Rovers, Mountpoints, Rtcm } from "./pages/Core";
const Survey = lazy(() => import("./pages/Map"));
const Stakeout = lazy(() => import("./pages/Stakeout"));
const Stations = lazy(() => import("./pages/Stations"));
const System = lazy(() => import("./pages/System"));
const Journal = lazy(() => import("./pages/Journal"));
const Security = lazy(() => import("./pages/Security"));
const Setup = lazy(() => import("./pages/Setup"));
const Login = lazy(() => import("./pages/Login"));
const boot = JSON.parse(
  document.getElementById("gnss-bootstrap")?.textContent || "{}",
);
const navigation = [
  [
    "OPERATIONS",
    [
      ["Overview", "/dashboard", DashboardOutlined],
      ["Survey", "/survey", MapOutlined],
      ["Set out", "/stakeout", GpsFixed],
      ["Base stations", "/base_stations", CellTower],
      ["Rovers", "/rovers", Route],
      ["Mountpoints", "/mountpoints", HubOutlined],
      ["RTCM messages", "/rtcm_settings", Tune],
    ],
  ],
  [
    "MAINTENANCE",
    [
      ["Diagnostics", "/diagnostics", MonitorHeartOutlined],
      ["Logs", "/logs", ReceiptLong],
      ["Backups", "/backups", BackupOutlined],
    ],
  ],
  [
    "MANAGEMENT",
    [
      ["System settings", "/system_configuration", SettingsOutlined],
      ["Account & access", "/user_settings", ShieldOutlined],
    ],
  ],
];
const path = window.location.pathname;
function Content() {
  if (boot.errorPage)
    return (
      <Alert severity="error">
        {boot.error || t("This page is unavailable.")}{" "}
        <Button href="/dashboard">{t("Back to overview")}</Button>
      </Alert>
    );
  if (path === "/dashboard" || path === "/") return <Dashboard />;
  if (path.startsWith("/base_stations")) return <Stations />;
  if (path === "/survey") return <Survey />;
  if (path === "/stakeout") return <Stakeout />;
  if (path === "/setup") return <Setup />;
  if (path === "/diagnostics") return <Diagnostics />;
  if (path === "/rovers") return <Rovers />;
  if (path === "/mountpoints") return <Mountpoints />;
  if (path === "/rtcm_settings") return <Rtcm />;
  if (path === "/logs") return <Journal />;
  if (["/system_configuration", "/backups"].includes(path)) return <System />;
  if (path === "/user_settings") return <Security />;
  return (
    <Alert severity="info">
      {t("Page not found. ")}
      <Button href="/dashboard">{t("Open overview")}</Button>
    </Alert>
  );
}
class ErrorBoundary extends React.Component {
  state = {
    failed: false,
  };
  static getDerivedStateFromError() {
    return {
      failed: true,
    };
  }
  render() {
    return this.state.failed ? (
      <Alert severity="error">
        {t("Unable to display this page.")}{" "}
        <Button onClick={() => location.reload()}>{t("Reload")}</Button>
      </Alert>
    ) : (
      this.props.children
    );
  }
}
loadSelectedFonts();
function App() {
  const language = useSyncExternalStore(subscribeLanguage, getLanguage);
  const fonts = useSyncExternalStore(subscribeFonts, getFonts);
  const [mode, setMode] = useState(() => {
    try {
      return localStorage.getItem("gnss_theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const theme = useMemo(
    () => buildTheme({ mode, fonts, language }),
    [mode, language, fonts],
  );
  const toggle = () =>
    setMode((old) => {
      const next = old === "light" ? "dark" : "light";
      try {
        localStorage.setItem("gnss_theme", next);
      } catch {}
      return next;
    });
  const isLogin = path.startsWith("/login");
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Session.Provider
        value={{
          ...boot,
          canEdit: ["admin", "operator"].includes(boot.role),
          isAdmin: boot.role === "admin",
        }}
      >
        <ErrorBoundary>
          {isLogin ? (
            <Suspense fallback={<LinearProgress aria-label={t("Loading…")} />}>
              <Login boot={boot} mode={mode} toggle={toggle} />
            </Suspense>
          ) : (
            <Shell
              boot={boot}
              navigation={navigation}
              path={path}
              mode={mode}
              toggle={toggle}
            >
              <Box
                component="main"
                id="main"
                tabIndex={-1}
                sx={
                  path === "/survey" && !boot.errorPage
                    ? {
                        // The map takes what the warnings leave.
                        display: "flex",
                        flexDirection: "column",
                        minHeight: "calc(100dvh - 64px)",
                        "& > .MuiAlert-root": { m: 1, flex: "none" },
                      }
                    : { p: { xs: 2, sm: 3, lg: 4 }, maxWidth: 1560, mx: "auto" }
                }
              >
                {boot.preview && (
                  <Alert
                    severity="info"
                    sx={{
                      mb: 3,
                    }}
                  >
                    {t(
                      "Local preview \xB7 Sample data. The live caster is not connected.",
                    )}
                  </Alert>
                )}
                {boot.role === "admin" && !window.isSecureContext && (
                  <Alert severity="warning" sx={{ mb: 3 }}>
                    {t(
                      "This connection is not encrypted: passwords can be read on the network. Turn on HTTPS or open the cabinet through a VPN.",
                    )}{" "}
                    <Button size="small" href="/system_configuration">
                      {t("Certificates")}
                    </Button>
                  </Alert>
                )}
                {boot.mustChangePassword && (
                  <Alert
                    severity="warning"
                    sx={{
                      mb: 3,
                    }}
                  >
                    {t("Change your temporary password.")}{" "}
                    <Button href="/user_settings">
                      {t("Account settings")}
                    </Button>
                  </Alert>
                )}
                {boot.messages?.map(([severity, message], i) => (
                  <Alert
                    key={i}
                    severity={
                      ["error", "warning", "success", "info"].includes(severity)
                        ? severity
                        : "info"
                    }
                    sx={{
                      mb: 2,
                    }}
                  >
                    {t(message)}
                  </Alert>
                ))}
                <Suspense
                  fallback={<LinearProgress aria-label={t("Loading…")} />}
                >
                  <Content />
                </Suspense>
              </Box>
            </Shell>
          )}
        </ErrorBoundary>
      </Session.Provider>
    </ThemeProvider>
  );
}
const cache = createCache({
  key: "gnss",
  nonce: document.querySelector('meta[name="csp-nonce"]')?.content,
});
createRoot(document.getElementById("root")).render(
  <CacheProvider value={cache}>
    <App />
  </CacheProvider>,
);
