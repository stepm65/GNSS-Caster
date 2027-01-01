import React, { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";
import { t } from "../i18n";
import { api } from "../api";
import { useAction } from "../hooks";
import { KeyValues, Notice, number } from "../components";
import { metres } from "./Field";
import { title } from "./Survey";

const cubic = (value) => t("{0} m³", [metres(value, 1)]);

/** How much earth lies between the surface of an object and a level, the ground around or another object. */
export function VolumeForm({ item, others, lines, onClose }) {
  const closed = lines.filter((line) => line.closed),
    key = (line) => `w${line.ids[0]}-${line.ids.at(-1)}`;
  const action = useAction(),
    [by, setBy] = useState(closed.length ? "edge" : "level"),
    [edge, setEdge] = useState(closed.length ? key(closed[0]) : ""),
    [level, setLevel] = useState(""),
    [other, setOther] = useState(""),
    [found, setFound] = useState(null);
  const change = (act) => (e) => {
    act(e.target.value);
    setFound(null);
  };
  const ready = by === "edge" ? edge : by === "level" ? level.trim() : other;
  const ask = new URLSearchParams({
    survey: item.id,
    by,
    ...(edge && { edge }),
    ...(by === "level" && { level }),
    ...(by === "other" && { other }),
  });
  const names =
    by === "other"
      ? ["Filled since the other object", "Dug out since the other object"]
      : by === "edge"
        ? ["Heap above the edge", "Pit below the edge"]
        : ["Above the level", "Below the level"];
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle>{t("Volume: {0}", [title(item)])}</DialogTitle>
      <DialogContent dividers>
        <Notice value={action.notice} />
        <TextField
          select
          fullWidth
          label={t("Compare with")}
          value={by}
          onChange={change(setBy)}
          sx={{ mb: 2 }}
        >
          <MenuItem value="edge" disabled={!closed.length}>
            {t("The ground along the edge: a heap or a pit")}
          </MenuItem>
          <MenuItem value="level">{t("A level")}</MenuItem>
          <MenuItem value="other" disabled={!others.length}>
            {t("Another object: before and after")}
          </MenuItem>
        </TextField>
        {by === "level" && (
          <TextField
            fullWidth
            label={t("Height of the level, m")}
            value={level}
            onChange={change(setLevel)}
            slotProps={{ htmlInput: { inputMode: "decimal", maxLength: 12 } }}
            sx={{ mb: 2 }}
          />
        )}
        {by === "other" && (
          <TextField
            select
            fullWidth
            label={t("The object measured before")}
            value={other}
            onChange={change(setOther)}
            sx={{ mb: 2 }}
          >
            {others.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {title(s)}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField
          select
          fullWidth
          label={t("Edge: a closed line of the object")}
          value={edge}
          onChange={change(setEdge)}
          slotProps={{
            select: { displayEmpty: true },
            inputLabel: { shrink: true },
          }}
          sx={{ mb: 2 }}
        >
          {by !== "edge" && (
            <MenuItem value="">
              {t("Without an edge: all points of the object")}
            </MenuItem>
          )}
          {closed.map((line) => (
            <MenuItem key={key(line)} value={key(line)}>
              {line.code || t("Without a line")}
            </MenuItem>
          ))}
        </TextField>
        {!closed.length && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t(
              "To limit the count, draw a closed line around the heap or the pit on the map.",
            )}
          </Typography>
        )}
        {found && (
          <>
            <KeyValues
              data={{
                [t(names[0])]: cubic(found.above),
                [t(names[1])]: cubic(found.below),
                [t("Difference")]: cubic(found.above - found.below),
                [t("Area of the count")]: t("{0} m²", [metres(found.area, 1)]),
                [t("Points")]: number(found.points),
              }}
            />
            <Alert severity="info" sx={{ mt: 2 }}>
              {t(
                "An error of 2 cm in all heights changes the volume by {0}. Between points the ground is taken as even; the farthest neighbours are {1} m apart.",
                [cubic(found.area * 0.02), metres(found.rare, 1)],
              )}
            </Alert>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={action.busy}>
          {t("Close")}
        </Button>
        <Button
          variant="contained"
          disabled={action.busy || !ready}
          onClick={() =>
            action.run(
              () => api(`/api/rovers/volume?${ask}`, { timeout: 120000 }),
              setFound,
            )
          }
        >
          {t("Count")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
