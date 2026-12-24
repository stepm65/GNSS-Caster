import { Brand, ThemeButton, barSx } from "../Shell";
import LockOutlined from "@mui/icons-material/LockOutlined";
import CellTower from "@mui/icons-material/CellTower";
import RouteIcon from "@mui/icons-material/Route";
import BackupOutlined from "@mui/icons-material/BackupOutlined";
import { t } from "../i18n";
import { LanguagePicker } from "../LanguagePicker";
import React, { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import SatelliteAlt from "@mui/icons-material/SatelliteAlt";
import { csrfToken } from "../api";
export default function Login({ boot, mode, toggle }) {
  const twoFactor = location.pathname === "/login/2fa",
    [busy, setBusy] = useState(false);
  return (
    <Box
      sx={(th) => ({
        minHeight: "100vh",
        backgroundImage: `radial-gradient(circle at 78% 35%, ${th.awg.soft}, transparent 42%)`,
      })}
    >
      <Box component="header" sx={barSx}>
        <Box sx={{ flex: 1 }}>
          <Brand />
        </Box>
        <LanguagePicker />
        <ThemeButton mode={mode} toggle={toggle} />
      </Box>
      <Box
        sx={{
          minHeight: "calc(100vh - 64px)",
          maxWidth: 1060,
          mx: "auto",
          px: { xs: 2, sm: 3 },
          py: 4,
          display: "grid",
          alignItems: "center",
          gap: 8,
          gridTemplateColumns: { xs: "1fr", md: "minmax(0,1fr) 440px" },
        }}
      >
        <Box sx={{ display: { xs: "none", md: "block" } }}>
          <Typography variant="overline" color="primary">
            {t("FROM BASE TO ROVER")}
          </Typography>
          <Typography
            sx={{
              fontSize: "3.6rem",
              fontWeight: 700,
              lineHeight: 1.12,
              letterSpacing: "-.045em",
              mt: 1,
            }}
          >
            {t("Precision starts")}
            <br />
            {t("with a connection.")}
          </Typography>
          <Typography
            color="text.secondary"
            sx={{
              mt: 2.5,
              fontSize: "1.05rem",
              lineHeight: 1.7,
              maxWidth: 480,
            }}
          >
            {t(
              "Manage your base stations, correction streams and rover access in one place.",
            )}
          </Typography>
          <Stack spacing={2.2} sx={{ mt: 5 }}>
            {[
              [CellTower, t("Base stations and RTCM corrections")],
              [RouteIcon, t("Rover access and connections")],
              [BackupOutlined, t("Backups and maintenance")],
            ].map(([Icon, text]) => (
              <Stack
                key={text}
                direction="row"
                spacing={1.6}
                alignItems="center"
              >
                <Icon sx={{ fontSize: 20, color: "primary.main" }} />
                <Typography variant="body2">{text}</Typography>
              </Stack>
            ))}
          </Stack>
        </Box>
        <Box
          sx={(th) => ({
            p: { xs: 3, sm: 5 },
            borderRadius: "28px",
            border: `1px solid ${th.awg.line}`,
            bgcolor: "background.paper",
            boxShadow: "0 24px 70px rgba(0,0,0,.22)",
          })}
        >
          <Box
            sx={(th) => ({
              width: 56,
              height: 56,
              mb: 3.5,
              borderRadius: "16px",
              display: "grid",
              placeItems: "center",
              border: `1px solid ${th.awg.edge}`,
              bgcolor: th.awg.soft,
              color: th.awg.ink,
            })}
          >
            <LockOutlined />
          </Box>
          <Typography variant="h4" component="h1" sx={{ fontSize: "1.65rem" }}>
            {twoFactor ? t("Verify it\u2019s you") : t("Welcome back")}
          </Typography>
          <Typography
            color="text.secondary"
            sx={{
              mt: 1,
              mb: 4,
            }}
          >
            {twoFactor
              ? t("Enter an authenticator code or a one-time backup code.")
              : t("Sign in to your station workspace.")}
          </Typography>
          {boot.error && (
            <Alert
              severity="error"
              sx={{
                mb: 3,
              }}
            >
              {t(boot.error)}
            </Alert>
          )}
          {boot.showPasswordNotice && (
            <Alert
              severity="info"
              sx={{
                mb: 3,
              }}
            >
              {t(
                "You will need to update your temporary password after signing in.",
              )}
            </Alert>
          )}
          <Box
            component="form"
            method="post"
            action={twoFactor ? "/login/2fa" : "/login"}
            onSubmit={() => setBusy(true)}
          >
            <input type="hidden" name="csrf_token" value={csrfToken()} />
            <Stack spacing={2.5}>
              {twoFactor ? (
                <TextField
                  autoFocus
                  fullWidth
                  name="code"
                  label={t("Verification or backup code")}
                  autoComplete="one-time-code"
                  required
                  slotProps={{
                    htmlInput: {
                      maxLength: 9,
                    },
                  }}
                />
              ) : (
                <>
                  <TextField
                    autoFocus
                    fullWidth
                    name="username"
                    label={t("Username")}
                    autoComplete="username"
                    required
                  />
                  <TextField
                    fullWidth
                    name="password"
                    label={t("Password")}
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </>
              )}
              <Button
                size="large"
                variant="contained"
                type="submit"
                disabled={busy}
              >
                {busy
                  ? t("Signing in\u2026")
                  : twoFactor
                    ? t("Verify & sign in")
                    : t("Sign in")}
              </Button>
              {twoFactor && (
                <Button href="/login">{t("Back to sign in")}</Button>
              )}
            </Stack>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
