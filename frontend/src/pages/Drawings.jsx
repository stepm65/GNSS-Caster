import React, { useRef, useState } from "react";
import {
  Alert,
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
import { t } from "../i18n";
import { api } from "../api";
import { useAction, useResource } from "../hooks";
import { flatten, pack, readDrawing, reasonOf } from "../drawing";
import { DataTable, Notice, date, number } from "../components";
import { far } from "./Field";

const REASONS = {
  version:
    "{0}: this version of DWG is not read. Save the plan in AutoCAD as DWG 2013 or 2018, or as DXF.",
  large: "{0}: the plan is too large. Leave only the part that is needed.",
};
const later = () => new Promise((done) => setTimeout(done, 30));

/** Old plans of AutoCAD: load, choose their zone and delete. */
export function DrawingsForm({ data, canEdit, onClose, onChange, onSystem }) {
  const action = useAction(),
    input = useRef(null),
    systems = useResource("/api/rovers/coordinates", 0);
  const [stage, setStage] = useState("");
  const plans = data?.drawings || [];
  const load = (files) =>
    action.run(async () => {
      let lines = 0,
        left = 0;
      try {
        for (const file of files) {
          setStage(t("Reading {0}…", [file.name]));
          await later(); // the words must appear before the work begins
          let plan;
          try {
            const bytes = new Uint8Array(await file.arrayBuffer()),
              model = readDrawing(bytes);
            plan = model && flatten(model);
            left += (plan?.away || 0) + (model?.lost || 0);
          } catch (error) {
            const reason = REASONS[reasonOf(error)];
            if (reason) throw new Error(t(reason, [file.name]));
          }
          if (!plan?.paths.length && !plan?.texts.length)
            throw new Error(
              t(
                "{0}: no lines found. A drawing in DWG or DXF is needed, with lines in the model space.",
                [file.name],
              ),
            );
          const { parts, ...head } = pack(plan);
          let id;
          for (const [i, part] of parts.entries()) {
            setStage(
              t("Saving {0}: {1} %", [
                file.name,
                Math.round((100 * i) / parts.length),
              ]),
            );
            const answer = await api("/api/rovers/drawings", {
              method: "POST",
              body: {
                ...(id ? { drawing: id } : { name: file.name, ...head }),
                ...part,
                last: i === parts.length - 1,
              },
            });
            id = answer.id;
          }
          lines += plan.paths.length + plan.texts.length;
          onChange(id);
        }
      } finally {
        setStage("");
      }
      return {
        message: [
          t("Lines and texts loaded: {0}.", [number(lines)]),
          left
            ? t("Left out, far from the plan or damaged: {0}.", [number(left)])
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      };
    });
  const post = (id, what, body = {}) =>
    action.run(
      () => api(`/api/rovers/drawings/${id}/${what}`, { method: "POST", body }),
      () => onChange(),
    );
  const away = plans.filter((plan) => plan.away > 30000);
  const zones = (systems.data?.systems || []).filter(
    (s) => !["wgs84", "custom", data?.system].includes(s.id),
  );
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="md"
      fullWidth
    >
      <DialogTitle>{t("Old plans")}</DialogTitle>
      <DialogContent dividers>
        <Notice value={action.notice} />
        {data && !data.flat && (
          <Alert
            severity="warning"
            sx={{ mb: 2 }}
            action={
              <Button size="small" color="inherit" onClick={onSystem}>
                {t("Coordinate system")}
              </Button>
            }
          >
            {t(
              "Choose the coordinate system of your plans first: without it a plan cannot be put on the map.",
            )}
          </Alert>
        )}
        {away.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t(
              "{0}: the plan is {1} away from the base. Choose its coordinate system in the table. A plan with its own zero cannot be put on the map.",
              [away.map((p) => p.name).join(", "), far(away[0].away)],
            )}
          </Alert>
        )}
        <Typography sx={{ mb: 1 }}>
          {t(
            "Load a plan in DWG or DXF, and it lies under the points of the survey: what was drawn before and what is measured now are seen together.",
          )}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            "The plan is read in this browser, only its lines and texts go to the caster. The zone is found by the base. A file with the same name replaces the former one. Plans are not in the backups.",
          )}
        </Typography>
        {canEdit && (
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
            <Button
              variant="contained"
              disabled={action.busy || !data?.flat}
              onClick={() => input.current.click()}
            >
              {t("Load files")}
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept=".dwg,.dxf"
              aria-label={t("Load files")}
              onChange={(e) => {
                const files = [...e.target.files];
                e.target.value = "";
                if (files.length) load(files);
              }}
            />
            <Typography variant="body2" role="status">
              {stage}
            </Typography>
          </Stack>
        )}
        {action.busy && <LinearProgress sx={{ mb: 2 }} aria-label={stage} />}
        <DataTable
          rows={plans}
          empty="No plans yet"
          columns={[
            { key: "name", label: "Plan" },
            {
              key: "system",
              label: "System",
              render: (p) =>
                canEdit ? (
                  <TextField
                    select
                    size="small"
                    value={p.system}
                    disabled={action.busy}
                    slotProps={{
                      select: {
                        SelectDisplayProps: {
                          "aria-label": t("System of {0}", [p.name]),
                          "aria-labelledby": undefined,
                        },
                      },
                    }}
                    onChange={(e) =>
                      post(p.id, "system", { system: e.target.value })
                    }
                    sx={{ minWidth: 190 }}
                  >
                    <MenuItem value="">
                      {t("As in the survey: {0}", [data.title])}
                    </MenuItem>
                    {p.system && !zones.some((s) => s.id === p.system) && (
                      <MenuItem value={p.system}>{p.title}</MenuItem>
                    )}
                    {zones.map((s) => (
                      <MenuItem key={s.id} value={s.id}>
                        {s.name}
                      </MenuItem>
                    ))}
                  </TextField>
                ) : (
                  p.title
                ),
            },
            {
              key: "away",
              label: "To the base",
              render: (p) =>
                p.away == null ? "—" : p.away ? far(p.away) : t("here"),
            },
            { key: "loaded", label: "Loaded", render: (p) => date(p.loaded) },
          ]}
          actions={
            canEdit
              ? (p) => (
                  <Button
                    size="small"
                    color="error"
                    disabled={action.busy}
                    aria-label={t("Delete {0}", [p.name])}
                    onClick={() => post(p.id, "delete")}
                  >
                    {t("Delete")}
                  </Button>
                )
              : undefined
          }
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={action.busy}>
          {t("Close")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
