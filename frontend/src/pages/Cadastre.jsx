import React, { useRef, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";
import { getLocale, t } from "../i18n";
import { api } from "../api";
import { useAction } from "../hooks";
import { decode, portions, readPlans, unpack } from "../cadastre";
import { DataTable, Notice, number } from "../components";
import { far } from "./Field";

const kinds = {
  land: "Parcel {0}",
  building: "Building {0}",
  zone: "Zone {0}",
  quarter: "Quarter {0}",
};
export const borderName = (item) => t(kinds[item.kind], [item.number || "—"]);

/** Files of Rosreestr: load, look at their dates and delete. */
export function CadastreForm({ data, canEdit, onClose, onChange, onSystem }) {
  const action = useAction(),
    input = useRef(null);
  const [stage, setStage] = useState("");
  const plans = data?.plans || [];
  const load = (files) =>
    action.run(async () => {
      const done = [];
      let without = 0;
      try {
        for (const file of files) {
          setStage(t("Reading {0}…", [file.name]));
          let found = [];
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            for (const xml of await unpack(bytes))
              found.push(...readPlans(decode(xml)));
          } catch {
            found = [];
          }
          if (!found.length)
            throw new Error(
              t(
                "{0}: no boundaries found. An XML file of a cadastral plan or an extract is needed, or the ZIP it came in. PDF and HTML do not fit.",
                [file.name],
              ),
            );
          for (const { items, without: empty, ...plan } of found) {
            const parts = portions(items);
            let id;
            for (const [i, part] of parts.entries()) {
              setStage(
                t("Saving {0}: {1} %", [
                  plan.name,
                  Math.round((100 * i) / parts.length),
                ]),
              );
              const answer = await api("/api/rovers/cadastre", {
                method: "POST",
                body: {
                  ...plan,
                  plan: id,
                  items: part,
                  last: i === parts.length - 1,
                },
              });
              id = answer.id;
            }
            done.push(items.length);
            without += empty;
          }
        }
      } finally {
        setStage("");
        if (done.length) onChange();
      }
      return {
        message: [
          t("Boundaries loaded: {0}.", [
            number(done.reduce((a, b) => a + b, 0)),
          ]),
          without
            ? t("Without coordinates in Rosreestr: {0}.", [number(without)])
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      };
    });
  const away = plans.filter((plan) => plan.away > 100000);
  return (
    <Dialog
      open
      onClose={() => !action.busy && onClose()}
      maxWidth="md"
      fullWidth
    >
      <DialogTitle>{t("Rosreestr boundaries")}</DialogTitle>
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
              "Choose the regional coordinate system (MSK) first: boundaries are published in it.",
            )}
          </Alert>
        )}
        {away.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t(
              "{0}: the boundaries are {1} away from the base. Check the coordinate system and the number of the zone.",
              [away.map((p) => p.name).join(", "), far(away[0].away)],
            )}
          </Alert>
        )}
        <Typography sx={{ mb: 1 }}>
          {t(
            "Rosreestr gives the exact boundaries of a quarter as a file. Order “Cadastral plan of the territory” on Gosuslugi by the number of the quarter and load here the ZIP or XML that comes.",
          )}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            "The file is read in this browser. Only boundaries, numbers, areas, uses and addresses go to the caster, never the names of owners. A newer file of the same quarter replaces the old one. The boundaries are not in the backups.",
          )}
        </Typography>
        {canEdit && (
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
            <Button
              variant="contained"
              disabled={action.busy}
              onClick={() => input.current.click()}
            >
              {t("Load files")}
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept=".xml,.zip"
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
          empty="No files yet"
          columns={[
            { key: "name", label: "Quarter or object" },
            {
              key: "formed",
              label: "Data as of",
              render: (p) =>
                p.formed
                  ? new Date(`${p.formed}T12:00`).toLocaleDateString(
                      getLocale(),
                    )
                  : "—",
            },
            {
              key: "objects",
              label: "Boundaries",
              render: (p) => number(p.objects),
            },
            { key: "system", label: "System", render: (p) => p.system || "—" },
          ]}
          actions={
            canEdit
              ? (p) => (
                  <Button
                    size="small"
                    color="error"
                    disabled={action.busy}
                    aria-label={t("Delete {0}", [p.name])}
                    onClick={() =>
                      action.run(
                        () =>
                          api(`/api/rovers/cadastre/${p.id}/delete`, {
                            method: "POST",
                            body: {},
                          }),
                        onChange,
                      )
                    }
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
