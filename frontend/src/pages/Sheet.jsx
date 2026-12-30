import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { serverMessage, t } from "../i18n";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import { Notice, number } from "../components";

const OWN = "own";
const LABELS = [
  ["heights", "Heights"],
  ["names", "Names of points"],
  ["both", "Names and heights"],
  ["none", "Nothing"],
];
const INTERVALS = [0, 0.1, 0.25, 0.5, 1, 2, 5];

/** A plan of the survey on a sheet: scale, paper, contours and the stamp. */
export function SheetForm({ query, object, canEdit, onClose }) {
  const saved = useResource("/api/rovers/sheet", 0),
    action = useAction();
  const [value, setValue] = useState(null),
    [own, setOwn] = useState(false);
  useEffect(() => {
    if (!saved.data || value) return;
    setValue({ ...saved.data.settings, object });
    setOwn(!saved.data.scales.includes(saved.data.settings.scale));
  }, [saved.data]);

  const set = (key) => (event) =>
    setValue({ ...value, [key]: event.target.value });
  const field = (key, label, more = {}) => (
    <TextField
      size="small"
      label={t(label)}
      value={value[key]}
      onChange={set(key)}
      {...more}
    />
  );
  const take = (format) =>
    action.run(async () => {
      const settings = { ...value, scale: Number(value.scale) };
      const response = await fetch(
        `/api/rovers/sheet/file?${query}&format=${format}&settings=${encodeURIComponent(JSON.stringify(settings))}`,
        { credentials: "same-origin", cache: "no-store" },
      );
      if (
        !/pdf|dxf/.test(response.headers.get("content-type") || "") ||
        !response.ok
      ) {
        const answer = await response.json().catch(() => ({}));
        throw new Error(serverMessage(answer.error || "Request failed"));
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download =
        /filename=([\w.-]+)/.exec(
          response.headers.get("content-disposition") || "",
        )?.[1] || `plan.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      if (canEdit)
        await api("/api/rovers/sheet", { method: "POST", body: settings });
      const lost = Number(response.headers.get("x-labels-skipped") || 0);
      return {
        message: lost
          ? t(
              "The file is ready. Labels without room: {0}. A larger scale shows more.",
              [number(lost)],
            )
          : t("The file is ready"),
      };
    });
  const row = {
    display: "grid",
    gap: 1.5,
    gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4, minmax(0, 1fr))" },
    mb: 2,
  };
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="md"
      fullWidth
    >
      <DialogTitle>{t("Topographic plan")}</DialogTitle>
      <DialogContent dividers>
        <Notice value={action.notice} />
        {!value ? (
          <Typography>{saved.error || t("Loading…")}</Typography>
        ) : (
          <>
            <Box sx={row}>
              <TextField
                select
                size="small"
                label={t("Scale")}
                value={own ? OWN : value.scale}
                onChange={(event) => {
                  setOwn(event.target.value === OWN);
                  if (event.target.value !== OWN) set("scale")(event);
                }}
              >
                {saved.data.scales.map((scale) => (
                  <MenuItem key={scale} value={scale}>
                    1:{scale}
                  </MenuItem>
                ))}
                <MenuItem value={OWN}>{t("Another one")}</MenuItem>
              </TextField>
              {own &&
                field("scale", "Scale 1:", {
                  type: "number",
                  slotProps: { htmlInput: { min: 50, max: 50000 } },
                })}
              <TextField
                select
                size="small"
                label={t("Paper")}
                value={value.format}
                onChange={set("format")}
              >
                <MenuItem value="auto">{t("Suitable")}</MenuItem>
                {saved.data.formats.map((name) => (
                  <MenuItem key={name} value={name}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label={t("Labels at points")}
                value={value.labels}
                onChange={set("labels")}
              >
                {LABELS.map(([key, name]) => (
                  <MenuItem key={key} value={key}>
                    {t(name)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label={t("Contours every")}
                disabled={!value.contours}
                value={INTERVALS.includes(value.interval) ? value.interval : 0}
                onChange={set("interval")}
              >
                {INTERVALS.map((step) => (
                  <MenuItem key={step} value={step}>
                    {step ? t("{0} m", [number(step)]) : t("By the scale")}
                  </MenuItem>
                ))}
              </TextField>
            </Box>
            <FormControlLabel
              sx={{ mb: 1 }}
              control={
                <Switch
                  checked={value.contours}
                  onChange={(event) =>
                    setValue({ ...value, contours: event.target.checked })
                  }
                />
              }
              label={t("Draw contours")}
            />
            {value.contours && (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {t(
                  "Contours are found from the heights of all points of the object. Points on roofs, walls and pipes spoil them: check the relief before giving the plan away.",
                )}
              </Typography>
            )}
            <Typography variant="h6" component="h3" sx={{ mb: 1.5 }}>
              {t("Stamp")}
            </Typography>
            <Box sx={{ ...row, gridTemplateColumns: { sm: "1fr 1fr" } }}>
              {field("object", "Object")}
              {field("title", "Name of the drawing")}
              {field("company", "Company")}
              {field("cipher", "Number of the document")}
              {field("heights", "System of heights", {
                placeholder: "Балтийская 1977 г.",
                helperText: t("Leave empty if it is not known."),
              })}
              {field("date", "Date")}
            </Box>
            <Box sx={{ ...row, gridTemplateColumns: "repeat(3, 1fr)" }}>
              {field("stage", "Stage")}
              {field("sheet", "Sheet")}
              {field("sheets", "Sheets")}
            </Box>
            <Box sx={{ ...row, gridTemplateColumns: { sm: "1fr 1fr" } }}>
              {value.roles.map(([role, name], i) => {
                const change = (at) => (event) =>
                  setValue({
                    ...value,
                    roles: value.roles.map((item, n) =>
                      n === i
                        ? item.map((v, k) =>
                            k === at ? event.target.value : v,
                          )
                        : item,
                    ),
                  });
                return (
                  <Box key={i} sx={{ display: "flex", gap: 1 }}>
                    <TextField
                      size="small"
                      label={t("Position {0}", [i + 1])}
                      value={role}
                      onChange={change(0)}
                      sx={{ width: 130 }}
                    />
                    <TextField
                      size="small"
                      label={t("Surname {0}", [i + 1])}
                      value={name}
                      onChange={change(1)}
                      sx={{ flex: 1 }}
                    />
                  </Box>
                );
              })}
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={action.busy}>
          {t("Close")}
        </Button>
        <Button
          variant="outlined"
          disabled={!value || action.busy}
          onClick={() => take("dxf")}
        >
          {t("Download {0}", ["DXF"])}
        </Button>
        <Button
          variant="contained"
          disabled={!value || action.busy}
          onClick={() => take("pdf")}
        >
          {t("Download {0}", ["PDF"])}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
