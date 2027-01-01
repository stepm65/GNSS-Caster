import React, { useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";
import { t } from "../i18n";
import { api } from "../api";
import { useAction } from "../hooks";
import { Notice } from "../components";

const address = (id) => `/api/rovers/photos/${id}`;

/** Photos that the crew has sent for a point: small ones, a tap opens the whole. */
export function PointPhotos({ name, ids = [], canEdit, onChange }) {
  const [opened, setOpened] = useState(null),
    [sure, setSure] = useState(false),
    action = useAction();
  const at = ids.indexOf(opened);
  const show = (id) => {
    setSure(false);
    setOpened(id);
  };
  if (!ids.length) return null;
  const title = (i) => t("Photo {0} of point {1}", [i + 1, name]);
  return (
    <>
      <Box
        sx={{
          display: "flex",
          gap: 0.75,
          overflowX: "auto",
          mb: 1.25,
          pb: 0.5,
        }}
      >
        {ids.map((id, i) => (
          <ButtonBase
            key={id}
            aria-label={title(i)}
            onClick={() => show(id)}
            sx={{ borderRadius: 1.5, overflow: "hidden", flexShrink: 0 }}
          >
            <Box
              component="img"
              src={address(id)}
              alt=""
              loading="lazy"
              sx={{ width: 72, height: 72, objectFit: "cover" }}
            />
          </ButtonBase>
        ))}
      </Box>
      {at >= 0 && (
        <Dialog
          open
          onClose={() => !action.busy && show(null)}
          maxWidth="lg"
          fullWidth
        >
          <DialogTitle>{title(at)}</DialogTitle>
          <DialogContent dividers sx={{ textAlign: "center" }}>
            <Notice value={action.notice} />
            {sure && (
              <Alert severity="warning" sx={{ mb: 2, textAlign: "left" }}>
                {t(
                  "A copy that was sent to the outside storage stays there, and “Bring photos back” returns it.",
                )}
              </Alert>
            )}
            <Box
              component="img"
              src={address(opened)}
              alt={title(at)}
              sx={{ maxWidth: "100%", maxHeight: "68vh" }}
            />
          </DialogContent>
          <DialogActions>
            {canEdit && (
              <Button
                color="error"
                disabled={action.busy}
                sx={{ mr: "auto" }}
                onClick={() =>
                  sure
                    ? action.run(
                        () =>
                          api(`${address(opened)}/delete`, { method: "POST" }),
                        () => {
                          show(null);
                          onChange();
                        },
                      )
                    : setSure(true)
                }
              >
                {t(sure ? "Yes, delete the photo" : "Delete from the caster")}
              </Button>
            )}
            {ids.length > 1 && (
              <>
                <Button
                  disabled={!at || action.busy}
                  onClick={() => show(ids[at - 1])}
                >
                  {t("Previous")}
                </Button>
                <Button
                  disabled={at === ids.length - 1 || action.busy}
                  onClick={() => show(ids[at + 1])}
                >
                  {t("Next")}
                </Button>
              </>
            )}
            <Button disabled={action.busy} onClick={() => show(null)}>
              {t("Close")}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
