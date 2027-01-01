import React from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import CheckCircle from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutline from "@mui/icons-material/ErrorOutlineOutlined";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import WarningAmber from "@mui/icons-material/WarningAmberOutlined";
import { getLocale, t } from "../i18n";
import { useResource } from "../hooks";
import { ResourceState } from "../components";

const verdicts = {
  bad: ["error", "Too early to leave"],
  warn: ["warning", "Look at this before you leave"],
  ok: ["success", "Everything is ready"],
};
const marks = {
  bad: [ErrorOutline, "error.main", "Prevents work"],
  warn: [WarningAmber, "warning.main", "Needs a look"],
  ok: [CheckCircle, "success.main", "In order"],
  note: [InfoOutlined, "text.secondary", "For information"],
};
// Where a line of the list is put right.
const pages = {
  station: "/diagnostics",
  rover: "/rovers",
  record: "/rovers",
  plane: "/survey",
  lists: "/stakeout",
  telegram: "/system_configuration",
  power: "/system_configuration?tab=power",
  backup: "/backups",
};

/** One look at everything before a crew leaves. */
export default function Before({ onClose }) {
  const resource = useResource("/api/rovers/before", 10000),
    data = resource.data,
    language = getLocale().startsWith("ru") ? "ru" : "en";
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t("Before you leave")}</DialogTitle>
      <DialogContent dividers>
        <ResourceState
          resource={{ ...resource, loading: !data && resource.loading }}
        />
        {data && !resource.error && (
          <>
            <Alert severity={verdicts[data.state][0]} sx={{ mb: 2 }}>
              <Typography fontWeight={650}>
                {t(verdicts[data.state][1])}
              </Typography>
            </Alert>
            <Stack
              component="ul"
              spacing={1.25}
              sx={{ m: 0, p: 0, listStyle: "none" }}
            >
              {data.items.map((item, i) => {
                const [Icon, color, label] = marks[item.state];
                return (
                  <Stack
                    component="li"
                    key={i}
                    direction="row"
                    spacing={1.25}
                    alignItems="flex-start"
                  >
                    <Icon titleAccess={t(label)} sx={{ color, mt: "1px" }} />
                    <Box sx={{ flex: 1, overflowWrap: "anywhere" }}>
                      {item[language]}
                    </Box>
                    {["bad", "warn"].includes(item.state) &&
                      pages[item.what] && (
                        <Button
                          size="small"
                          href={pages[item.what]}
                          sx={{ py: 0 }}
                          aria-label={`${t("Open")}: ${item[language]}`}
                        >
                          {t("Open")}
                        </Button>
                      )}
                  </Stack>
                );
              })}
            </Stack>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={resource.refresh}>{t("Check again")}</Button>
        <Button variant="contained" onClick={onClose}>
          {t("Close")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
