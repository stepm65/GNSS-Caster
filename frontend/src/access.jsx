import { t } from "./i18n";
import React, { useContext, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { Session } from "./session";
import { api } from "./api";
import { useAction, useResource } from "./hooks";
import { Notice, ResourceState } from "./components";
import { accessText, strongPassword } from "./password";

// The address by which rovers reach this caster from the Internet. The cabinet
// itself is normally opened by another, internal address, so it must be asked.
export function PublicAddress({ address, onSaved, onCancel }) {
  const { isAdmin } = useContext(Session),
    action = useAction();
  const [host, setHost] = useState(address.host || ""),
    [port, setPort] = useState(address.port || 2101);
  return (
    <Box
      component="form"
      onSubmit={(e) => {
        e.preventDefault();
        const value = { host: host.trim(), port: Number(port) };
        action.run(async () => {
          // An operator cannot change system settings, only fill in this card.
          if (isAdmin)
            await api("/api/system/settings/update", {
              method: "POST",
              body: { caster_host: value.host, caster_port: value.port },
            });
          onSaved(value);
        });
      }}
    >
      <Notice value={action.notice} />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "The address rovers use from the Internet: the domain name or public IP address of your router. It usually differs from the address of this cabinet.",
        )}
      </Typography>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
        <TextField
          fullWidth
          required
          label={t("Public address")}
          placeholder="gnss.example.com"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          slotProps={{
            htmlInput: { pattern: "[A-Za-z0-9][A-Za-z0-9.\\-]*" },
          }}
        />
        <TextField
          required
          type="number"
          label={t("Public port")}
          value={port}
          onChange={(e) => setPort(e.target.value)}
          sx={{ minWidth: 140 }}
          slotProps={{ htmlInput: { min: 1, max: 65535 } }}
        />
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <Button type="submit" variant="contained" disabled={action.busy}>
          {isAdmin ? t("Save address") : t("Use this address")}
        </Button>
        {onCancel && <Button onClick={onCancel}>{t("Cancel")}</Button>}
      </Stack>
    </Box>
  );
}

function Line({ name, value }) {
  return (
    <Stack
      direction="row"
      justifyContent="space-between"
      alignItems="baseline"
      spacing={2}
      sx={{ py: 1, borderBottom: 1, borderColor: "divider" }}
    >
      <Typography variant="body2" color="text.secondary">
        {name}
      </Typography>
      <Typography
        className="gnss-mono"
        sx={{
          fontWeight: 600,
          overflowWrap: "anywhere",
          textAlign: "right",
        }}
      >
        {value}
      </Typography>
    </Stack>
  );
}

function Details({ details }) {
  const [qr, setQr] = useState({}),
    [copied, setCopied] = useState(""),
    field = useRef(null);
  const text = accessText(details);
  useEffect(() => {
    const controller = new AbortController();
    setQr({});
    setCopied("");
    api("/api/qr", {
      method: "POST",
      body: { text },
      signal: controller.signal,
    })
      .then((r) => setQr({ image: r.image }))
      .catch((error) => {
        if (!controller.signal.aborted) setQr({ error: error.message });
      });
    return () => controller.abort();
  }, [text]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(t("Copied"));
    } catch {
      // Without HTTPS the browser has no clipboard API; the old way still works.
      field.current?.select();
      setCopied(
        document.execCommand("copy")
          ? t("Copied")
          : t("Select the text and copy it manually."),
      );
    }
  };
  return (
    <>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={3}
        alignItems={{ xs: "center", sm: "flex-start" }}
      >
        <Box
          sx={{
            width: 220,
            minHeight: 220,
            flexShrink: 0,
            bgcolor: "#fff",
            borderRadius: 2,
            display: "grid",
            placeItems: "center",
          }}
        >
          {qr.image ? (
            <Box
              component="img"
              src={qr.image}
              alt={t("QR code with the access details")}
              sx={{ width: 1, imageRendering: "pixelated", borderRadius: 2 }}
            />
          ) : (
            <Typography variant="body2" sx={{ color: "#333", p: 2 }}>
              {qr.error || t("Loading…")}
            </Typography>
          )}
        </Box>
        <Box sx={{ flex: 1, width: 1 }}>
          <Line name={t("Address")} value={details.host} />
          <Line name={t("Port")} value={details.port} />
          <Line name={t("Mountpoint")} value={details.mountpoint} />
          <Line name={t("Username")} value={details.username} />
          <Line name={t("Password")} value={details.password} />
        </Box>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t(
          "Point a phone camera at the code: it shows these details as text, ready to copy into the rover application.",
        )}
      </Typography>
      <Stack
        className="no-print"
        direction="row"
        spacing={1}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
        sx={{ mt: 2 }}
      >
        <Button variant="outlined" onClick={copy}>
          {t("Copy")}
        </Button>
        <Button variant="outlined" onClick={() => window.print()}>
          {t("Print")}
        </Button>
        <Typography variant="body2" role="status">
          {copied}
        </Typography>
      </Stack>
      <Box
        component="textarea"
        ref={field}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        value={text}
        className="no-print"
        sx={{ position: "absolute", left: -9999, width: 1, height: 1 }}
      />
    </>
  );
}

// Everything needed to set up one rover. The caster keeps only a hash of the
// password, so it can be shown right after it was set and never again.
function AccessDetails({ rover }) {
  const { canEdit } = useContext(Session),
    saved = useResource("/api/ntrip/address", 0),
    mounts = useResource("/api/mountpoints", 0),
    action = useAction();
  const [override, setOverride] = useState(null),
    [editing, setEditing] = useState(false),
    [chosen, setChosen] = useState(""),
    [password, setPassword] = useState(rover.password || "");
  const address = override || saved.data;
  const names = (mounts.data || [])
    .filter((m) => m.is_active)
    .map((m) => m.name)
    .filter((n) => !rover.mountpoints?.length || rover.mountpoints.includes(n));
  const mountpoint = names.includes(chosen) ? chosen : names[0];
  if (saved.error) return <ResourceState resource={saved} />;
  if (mounts.error) return <ResourceState resource={mounts} />;
  if (!address || !mounts.data)
    return <LinearProgress aria-label={t("Loading…")} />;
  if (!address.host || editing)
    return (
      <PublicAddress
        address={address}
        onCancel={editing ? () => setEditing(false) : undefined}
        onSaved={(value) => {
          setOverride(value);
          setEditing(false);
        }}
      />
    );
  if (!mountpoint)
    return (
      <Alert severity="warning">
        {t("This rover has no enabled mountpoint to connect to.")}
      </Alert>
    );
  return (
    <>
      {!password && <Notice value={action.notice} />}
      {names.length > 1 && (
        <TextField
          className="no-print"
          select
          fullWidth
          label={t("Mountpoint")}
          value={mountpoint}
          onChange={(e) => setChosen(e.target.value)}
          sx={{ mb: 3 }}
        >
          {names.map((n) => (
            <MenuItem key={n} value={n}>
              {n}
            </MenuItem>
          ))}
        </TextField>
      )}
      {password ? (
        <>
          <Alert severity="warning" className="no-print" sx={{ mb: 3 }}>
            {t(
              "Save or print this card now: the password is not stored and will not be shown again.",
            )}
          </Alert>
          <Details
            details={{
              host: address.host,
              port: address.port,
              mountpoint,
              username: rover.username,
              password,
            }}
          />
        </>
      ) : (
        <>
          <Line name={t("Address")} value={address.host} />
          <Line name={t("Port")} value={address.port} />
          <Line name={t("Mountpoint")} value={mountpoint} />
          <Line name={t("Username")} value={rover.username} />
          <Alert severity="info" sx={{ mt: 3 }}>
            {t(
              "The caster does not keep the password itself, so the QR code needs a new one. After that the rover must be set up again: it will not reconnect with the old password.",
            )}
          </Alert>
          {canEdit && (
            <Button
              sx={{ mt: 2 }}
              variant="contained"
              disabled={action.busy}
              onClick={() => {
                const next = strongPassword();
                action.run(
                  () =>
                    api(`/api/rovers/${rover.id}/update`, {
                      method: "PUT",
                      body: { password: next },
                    }),
                  () => setPassword(next),
                );
              }}
            >
              {t("Set a new password and show the QR code")}
            </Button>
          )}
        </>
      )}
      {canEdit && (
        <Button
          className="no-print"
          size="small"
          sx={{ mt: 2 }}
          onClick={() => setEditing(true)}
        >
          {t("Change public address")}
        </Button>
      )}
    </>
  );
}

export function AccessCard({ rover, onClose }) {
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      className="print-me"
      // A stray click outside must not lose a password shown only once.
      onClose={(_, reason) => reason !== "backdropClick" && onClose()}
    >
      <DialogTitle>{t("Access for {0}", [rover.username])}</DialogTitle>
      <DialogContent dividers>
        <AccessDetails rover={rover} />
      </DialogContent>
      <DialogActions className="no-print">
        <Button variant="contained" onClick={onClose}>
          {t("Done")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
