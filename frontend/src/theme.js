import { createTheme } from "@mui/material";
import { ruRU, enUS } from "@mui/material/locale";
import { fontStack } from "./fonts";

// Graphite surfaces shared with the AWG 3.1 console.
const surfaces = {
  dark: {
    bg: "#101216",
    panel: "#191c20",
    panel2: "#20242a",
    chrome: "#15181c",
    line: "#30353c",
    text: "#eceef1",
    muted: "#b4bac3",
    outline: "#7c838d",
    ok: "#71d9ad",
    info: "#8fb4ff",
    crit: "#ffb4ab",
    warn: "#f8b444",
  },
  light: {
    bg: "#eef0f3",
    panel: "#ffffff",
    panel2: "#f6f7f9",
    chrome: "#ffffff",
    line: "#d6dae0",
    text: "#1b1f24",
    muted: "#535b66",
    outline: "#7a828d",
    ok: "#0b6b48",
    info: "#2f5fb3",
    crit: "#a3302a",
    warn: "#7a5200",
  },
};
const amber = {
  main: "#f8b444",
  hover: "#ffca75",
  on: "#281800",
  inkLight: "#785303",
  rgb: "248,180,68",
};

export function buildTheme({ mode, fonts, language }) {
  const s = surfaces[mode];
  const a = amber;
  const ink = mode === "dark" ? a.main : a.inkLight;
  const soft = `rgba(${a.rgb},${mode === "dark" ? 0.12 : 0.16})`;
  const edge = `rgba(${a.rgb},.38)`;
  const status = (color) => ({
    borderColor: `color-mix(in srgb, ${color} 32%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
    color,
  });
  return createTheme(
    {
      awg: { ...s, ink, soft, edge, accent: a.main },
      palette: {
        mode,
        primary: { main: ink, contrastText: mode === "dark" ? a.on : "#fff" },
        background: { default: s.bg, paper: s.panel },
        text: { primary: s.text, secondary: s.muted },
        divider: s.line,
        success: { main: s.ok },
        warning: { main: s.warn },
        error: { main: s.crit },
        info: { main: s.info },
      },
      typography: {
        fontFamily: fontStack("ui", fonts.ui),
        fontFamilyMono: fontStack("mono", fonts.mono),
        h3: { fontWeight: 700, fontSize: "2rem", letterSpacing: "-.03em" },
        h4: { fontWeight: 650, fontSize: "2.05rem", letterSpacing: "-.025em" },
        h5: { fontWeight: 650, fontSize: "1.2rem", letterSpacing: "-.015em" },
        h6: { fontWeight: 650, fontSize: "1.1rem", letterSpacing: "-.015em" },
        overline: {
          fontSize: ".68rem",
          fontWeight: 700,
          letterSpacing: ".14em",
        },
        button: { textTransform: "none", fontWeight: 610 },
      },
      shape: { borderRadius: 12 },
      components: {
        MuiCssBaseline: {
          styleOverrides: {
            // Native controls (date picker, scrollbars) follow the theme.
            html: { colorScheme: mode },
            // Printing an access card must leave the cabinet out of the page.
            "@media print": {
              "body:has(.print-me) > *:not(.print-me)": {
                display: "none !important",
              },
              ".print-me .MuiDialog-container, .print-me .MuiPaper-root": {
                display: "block !important",
                height: "auto !important",
                maxHeight: "none !important",
                boxShadow: "none !important",
                backgroundColor: "#fff !important",
              },
              ".print-me *": { color: "#000 !important" },
              ".print-me .MuiBackdrop-root, .print-me .no-print.no-print": {
                display: "none !important",
              },
            },
            "pre, code, kbd, samp, .gnss-mono.gnss-mono": {
              fontFamily: fontStack("mono", fonts.mono),
              fontVariantLigatures: "none",
            },
            ":where(a,button,input,summary):focus-visible": {
              outline: `3px solid ${ink}`,
              outlineOffset: 2,
            },
          },
        },
        MuiButton: {
          defaultProps: { disableElevation: true },
          styleOverrides: {
            root: { borderRadius: 999, minHeight: 40, padding: "8px 18px" },
            sizeSmall: {
              minHeight: 34,
              padding: "5px 14px",
              fontSize: ".8rem",
            },
            text: { color: ink },
            contained: {
              "&.MuiButton-containedPrimary:not(.Mui-disabled)": {
                backgroundColor: a.main,
                color: a.on,
                "&:hover": { backgroundColor: a.hover },
              },
            },
            outlined: {
              "&.MuiButton-outlinedPrimary": {
                backgroundColor: s.panel2,
                borderColor: s.line,
                color: s.text,
                "&:hover": { borderColor: s.outline },
                "&.Mui-disabled": { opacity: 0.45 },
              },
            },
          },
        },
        MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
        MuiDialog: {
          styleOverrides: {
            paper: { borderRadius: 20, border: `1px solid ${s.line}` },
          },
        },
        MuiTextField: { defaultProps: { size: "small" } },
        MuiOutlinedInput: {
          styleOverrides: {
            root: {
              borderRadius: 9,
              backgroundColor: s.panel2,
              minHeight: 44,
              "& .MuiOutlinedInput-notchedOutline": { borderColor: s.outline },
            },
          },
        },
        MuiTableContainer: {
          styleOverrides: {
            root: { border: `1px solid ${s.line}`, borderRadius: 14 },
          },
        },
        MuiTableHead: {
          styleOverrides: { root: { backgroundColor: s.panel2 } },
        },
        MuiTableRow: {
          styleOverrides: { root: { "&:last-child td": { borderBottom: 0 } } },
        },
        MuiTableCell: {
          styleOverrides: {
            head: {
              fontSize: ".75rem",
              color: s.muted,
              fontWeight: 600,
              whiteSpace: "nowrap",
            },
            root: {
              padding: "14px 16px",
              fontFamily: "inherit",
              borderColor: s.line,
            },
          },
        },
        MuiChip: {
          styleOverrides: {
            root: {
              borderRadius: 999,
              fontSize: ".74rem",
              fontWeight: 650,
              height: 28,
              "&.MuiChip-colorSuccess": status(s.ok),
              "&.MuiChip-colorWarning": status(s.warn),
              "&.MuiChip-colorError": status(s.crit),
            },
          },
        },
        MuiTabs: {
          styleOverrides: {
            root: {
              backgroundColor: s.panel2,
              borderRadius: 12,
              padding: 4,
              width: "fit-content",
              maxWidth: "100%",
              minHeight: 44,
              borderBottom: 0,
            },
            indicator: { display: "none" },
          },
        },
        MuiTab: {
          styleOverrides: {
            root: {
              minHeight: 36,
              padding: "6px 15px",
              borderRadius: 9,
              fontWeight: 600,
              "&.Mui-selected": { backgroundColor: s.panel, color: ink },
            },
          },
        },
        MuiAlert: {
          styleOverrides: {
            root: { borderRadius: 14, border: `1px solid ${s.line}` },
          },
        },
        MuiLinearProgress: {
          styleOverrides: { bar: { backgroundColor: a.main } },
        },
        MuiDialogActions: { styleOverrides: { root: { padding: 20 } } },
      },
    },
    language === "ru" ? ruRU : enUS,
  );
}
