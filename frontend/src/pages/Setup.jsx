import { t, serverMessage } from "../i18n";
import React, { useContext, useState } from "react";
import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Step,
  StepButton,
  StepContent,
  Stepper,
  TextField,
  Typography,
} from "@mui/material";
import { Session } from "../session";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import { Fields, Notice, PageTitle, Panel, ResourceState } from "../components";
import { AccessCard } from "../access";
import { mountpointName, strongPassword } from "../password";
import {
  Scanner,
  StationEditor,
  positionFields,
  stationDefaults,
  stationPayload,
} from "./Stations";

const wizardFields = ["position_mode", "manual_lat", "manual_lon", "manual_alt"]
  .concat(["survey_duration_sec", "position_accuracy"])
  .map((key) => positionFields.find((f) => f.key === key))
  .map((f) => ({
    ...f,
    required: f.key.startsWith("manual_"),
    when: f.key.startsWith("manual_")
      ? (v) => v.position_mode === "manual"
      : f.key === "position_mode"
        ? undefined
        : (v) => v.position_mode === "auto",
  }));

function Next({ disabled, onClick, children }) {
  return (
    <Button
      variant="contained"
      disabled={disabled}
      onClick={onClick}
      sx={{ mt: 2 }}
    >
      {children || t("Continue")}
    </Button>
  );
}

function Receiver({ stations, selected, onSelect, refresh, next }) {
  const [scanning, setScanning] = useState(false),
    [editor, setEditor] = useState(null);
  return (
    <>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "The receiver on a known point that produces corrections. Turn it on and connect it by Bluetooth or USB.",
        )}
      </Typography>
      {stations.length > 0 && (
        <RadioGroup
          aria-label={t("Base station")}
          value={selected?.id ?? ""}
          onChange={(e) => onSelect(Number(e.target.value))}
        >
          {stations.map((s) => (
            <FormControlLabel
              key={s.id}
              value={s.id}
              control={<Radio />}
              label={s.name}
            />
          ))}
        </RadioGroup>
      )}
      <Stack
        direction="row"
        spacing={1}
        flexWrap="wrap"
        useFlexGap
        sx={{ my: 2 }}
      >
        <Button variant="outlined" onClick={() => setScanning(true)}>
          {t("Find by Bluetooth")}
        </Button>
        <Button
          variant="outlined"
          onClick={() =>
            setEditor({ ...stationDefaults, connection_type: "serial" })
          }
        >
          {t("Connected by USB")}
        </Button>
        <Button onClick={() => setEditor(stationDefaults)}>
          {t("Enter manually")}
        </Button>
      </Stack>
      {scanning && <Scanner onAdd={setEditor} onUpdated={refresh} />}
      <Next disabled={!selected} onClick={next} />
      {editor && (
        <StationEditor
          station={editor}
          onClose={() => setEditor(null)}
          onSaved={(result) => {
            if (result?.id) onSelect(result.id);
            refresh();
          }}
        />
      )}
    </>
  );
}

function Coordinates({ station, refresh, next }) {
  const action = useAction(),
    [value, setValue] = useState({ ...stationDefaults, ...station }),
    [saved, setSaved] = useState(false);
  const zero =
    value.position_mode === "manual" &&
    !Number(value.manual_lat) &&
    !Number(value.manual_lon);
  return (
    <Box
      component="form"
      onSubmit={(e) => {
        e.preventDefault();
        action.run(async () => {
          await api(`/api/base_stations/${station.id}/update`, {
            method: "PUT",
            body: stationPayload(value),
          });
          setSaved(true);
          refresh();
          return api(`/api/base_stations/${station.id}/apply_config`, {
            method: "POST",
            timeout: 90000,
          });
        }, next);
      }}
    >
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "Known position: enter the exact coordinates of the antenna point — rover results will be in the same system. Survey in: the receiver averages its own position; rovers agree with each other, but everything may be shifted by a metre or more.",
        )}
      </Typography>
      <Fields
        schema={wizardFields}
        value={value}
        onChange={setValue}
        disabled={action.busy}
      />
      {zero && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {t("Enter the latitude and longitude of the antenna point.")}
        </Alert>
      )}
      <Alert severity="info" sx={{ mt: 2 }}>
        {t(
          "Sending the settings restarts corrections from this receiver for a short time.",
        )}
      </Alert>
      <Box sx={{ mt: 2 }}>
        <Notice value={action.notice} />
      </Box>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button
          type="submit"
          variant="contained"
          disabled={action.busy || zero}
        >
          {action.busy ? t("Working…") : t("Save and send to the receiver")}
        </Button>
        <Button disabled={action.busy} onClick={next}>
          {saved ? t("Continue") : t("Skip: already configured")}
        </Button>
      </Stack>
      {saved && !action.busy && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t(
            "The coordinates are saved in the caster. You can send them to the receiver later from the station page.",
          )}
        </Typography>
      )}
    </Box>
  );
}

function Stream({ station, mounts, refresh, next }) {
  const action = useAction(),
    [name, setName] = useState(mountpointName(station.name));
  const own = mounts.filter((m) => m.base_id === station.id && m.is_active);
  return (
    <>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "The name of the correction stream. The rover chooses it when it connects.",
        )}
      </Typography>
      {own.length > 0 ? (
        <>
          <Alert severity="success">
            {t("Already published: {0}", [own.map((m) => m.name).join(", ")])}
          </Alert>
          <Next onClick={next} />
        </>
      ) : (
        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            action.run(
              () =>
                api("/api/mountpoints/create", {
                  method: "POST",
                  body: { name: name.trim(), base_id: station.id },
                }),
              () => {
                refresh();
                next();
              },
            );
          }}
        >
          <Notice value={action.notice} />
          <TextField
            required
            label={t("Mountpoint")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            helperText={t("Letters, numbers, underscores and dashes.")}
            slotProps={{ htmlInput: { maxLength: 64 } }}
            sx={{ display: "block", maxWidth: 400 }}
            fullWidth
          />
          <Button
            type="submit"
            variant="contained"
            disabled={action.busy}
            sx={{ mt: 2 }}
          >
            {t("Create mountpoint")}
          </Button>
        </Box>
      )}
    </>
  );
}

function RoverAccess({ station, mounts, rovers, refresh, next }) {
  const action = useAction(),
    [name, setName] = useState(""),
    [created, setCreated] = useState(null);
  const own = mounts.filter((m) => m.base_id === station.id && m.is_active);
  if (created) return <AccessCard rover={created} onClose={next} />;
  return (
    <Box
      component="form"
      onSubmit={(e) => {
        e.preventDefault();
        const rover = {
          username: name.trim(),
          password: strongPassword(),
          mountpoints: own.map((m) => m.name),
        };
        action.run(
          () => api("/api/rovers/create", { method: "POST", body: rover }),
          (result) => {
            setCreated({ ...rover, id: result.id });
            refresh();
          },
        );
      }}
    >
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {t(
          "Each field receiver gets its own login. The password is created automatically and shown together with a QR code.",
        )}
      </Typography>
      {rovers.length > 0 && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {t("Already added: {0}", [
            rovers
              .slice(0, 5)
              .map((r) => r.username)
              .join(", ") + (rovers.length > 5 ? "…" : ""),
          ])}
        </Alert>
      )}
      <Notice value={action.notice} />
      <TextField
        required
        fullWidth
        label={t("Rover name")}
        placeholder="rover1"
        value={name}
        onChange={(e) => setName(e.target.value)}
        helperText={t(
          "Latin letters, digits, dots, dashes. From 3 characters.",
        )}
        slotProps={{ htmlInput: { minLength: 3, maxLength: 32 } }}
        sx={{ display: "block", maxWidth: 400 }}
      />
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <Button
          type="submit"
          variant="contained"
          disabled={action.busy || !own.length}
        >
          {t("Create access")}
        </Button>
        {rovers.length > 0 && <Button onClick={next}>{t("Continue")}</Button>}
      </Stack>
    </Box>
  );
}

function Check({ station }) {
  const ready = useResource("/api/system/readiness", 10000),
    ntrip = useResource("/api/ntrip/status", 10000);
  const row = ready.data?.stations?.find((s) => s.id === station.id),
    online = ntrip.data?.connections || [];
  return (
    <>
      <ResourceState resource={ready} />
      <ResourceState resource={ntrip} />
      {row && (
        <Alert severity={row.ready ? "success" : "warning"} sx={{ mb: 2 }}>
          {row.ready
            ? t("The station is ready: corrections are being produced.")
            : `${station.name}: ${(row.issues || []).map(serverMessage).join(" · ")}`}
        </Alert>
      )}
      {ntrip.data && (
        <Alert severity={online.length ? "success" : "info"} sx={{ mb: 2 }}>
          {online.length
            ? t("Rovers online: {0}", [online.map((c) => c.rover).join(", ")])
            : t(
                "Waiting for a rover. Enter the access details in it and start the NTRIP connection.",
              )}
        </Alert>
      )}
      <Typography color="text.secondary">
        {t(
          "Check the rover over mobile Internet, not over the same Wi-Fi: only then do you know that the port is open on the router. This page updates by itself.",
        )}
      </Typography>
      <Next onClick={() => (location.href = "/dashboard")}>
        {t("Open overview")}
      </Next>
    </>
  );
}

export default function Setup() {
  const { canEdit } = useContext(Session),
    stations = useResource("/api/base_stations", 0),
    mounts = useResource("/api/mountpoints", 0),
    rovers = useResource("/api/rovers", 0);
  const [step, setStep] = useState(0),
    [chosen, setChosen] = useState(null);
  const list = stations.data || [],
    station = list.find((s) => s.id === chosen) || list[0],
    next = () => setStep((s) => s + 1);
  const shared = { station, mounts: mounts.data || [], next };
  const steps = [
    [
      t("Receiver"),
      <Receiver
        stations={list}
        selected={station}
        onSelect={setChosen}
        refresh={stations.refresh}
        next={next}
      />,
    ],
    [
      t("Coordinates"),
      station && (
        <Coordinates
          key={station.id}
          station={station}
          refresh={stations.refresh}
          next={next}
        />
      ),
    ],
    [
      t("Mountpoint"),
      station && (
        <Stream key={station.id} {...shared} refresh={mounts.refresh} />
      ),
    ],
    [
      t("Rover"),
      station && (
        <RoverAccess
          key={station.id}
          {...shared}
          rovers={rovers.data || []}
          refresh={rovers.refresh}
        />
      ),
    ],
    [t("Check"), station && <Check station={station} />],
  ];
  return (
    <>
      <PageTitle
        title={t("Setup wizard")}
        description={t(
          "From the receiver to the first corrections in the field.",
        )}
      />
      {[stations, mounts, rovers].map((r, i) => (
        <ResourceState key={i} resource={r} />
      ))}
      {!canEdit ? (
        <Alert severity="info">
          {t("Only an operator or administrator can change the configuration.")}
        </Alert>
      ) : (
        stations.data &&
        mounts.data &&
        rovers.data && (
          <Panel sx={{ maxWidth: 900 }}>
            <Stepper nonLinear activeStep={step} orientation="vertical">
              {steps.map(([name, content], i) => (
                <Step key={name} completed={i < step}>
                  <StepButton
                    disabled={i > 0 && !station}
                    onClick={() => setStep(i)}
                  >
                    {name}
                  </StepButton>
                  <StepContent>{content}</StepContent>
                </Step>
              ))}
            </Stepper>
          </Panel>
        )
      )}
    </>
  );
}
