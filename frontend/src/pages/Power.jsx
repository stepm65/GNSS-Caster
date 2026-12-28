import React, { useContext, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import CheckCircleOutline from "@mui/icons-material/CheckCircleOutline";
import WarningAmber from "@mui/icons-material/WarningAmber";
import Autorenew from "@mui/icons-material/Autorenew";
import RestartAlt from "@mui/icons-material/RestartAlt";
import PowerSettingsNew from "@mui/icons-material/PowerSettingsNew";
import { api } from "../api";
import { Session } from "../session";
import { getLocale, t } from "../i18n";
import { useResource } from "../hooks";
import { Confirm, Panel, ResourceState, date, number } from "../components";
import { duration } from "./RoverHistory";
import { axisTop, dropBars } from "./drops";

const when = (ts, days) =>
  new Date(ts * 1000).toLocaleString(
    getLocale(),
    days === 1
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short" },
  );

function Drops({ bars, days }) {
  const [hover, setHover] = useState(null),
    box = useRef(null);
  const top = axisTop(bars),
    bar = bars[hover];
  const says = (item) =>
    !item.seen && !item.drops
      ? t("No data: the caster was not running")
      : item.drops
        ? t("Drops: {0}, {1} in total", [
            number(item.drops),
            duration(Math.max(1, item.low)),
          ])
        : t("No drops");
  const point = (event) => {
    const area = box.current.getBoundingClientRect();
    const place = ((event.clientX - area.left) / area.width) * bars.length;
    setHover(Math.min(bars.length - 1, Math.max(0, Math.floor(place))));
  };
  const at = hover == null ? 0 : ((hover + 0.5) / bars.length) * 100;
  const marks = bars.length > 24 ? 5 : bars.length > 7 ? 4 : 1;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {days === 1
          ? t("Voltage drops by the hour")
          : t("Voltage drops by the day")}
      </Typography>
      <Box sx={{ display: "flex", gap: 1 }}>
        <Stack
          justifyContent="space-between"
          aria-hidden="true"
          sx={{ height: 170, my: "-9px", textAlign: "right", minWidth: 20 }}
        >
          {[top, top / 2, 0].map((value) => (
            <Typography key={value} variant="caption" color="text.secondary">
              {number(value)}
            </Typography>
          ))}
        </Stack>
        <Box
          ref={box}
          role="slider"
          tabIndex={0}
          aria-label={t("Voltage drops")}
          aria-valuemin={0}
          aria-valuemax={bars.length - 1}
          aria-valuenow={hover ?? bars.length - 1}
          aria-valuetext={`${when((bar || bars.at(-1)).ts, days)}: ${says(bar || bars.at(-1))}`}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!move) return;
            e.preventDefault();
            setHover(
              Math.min(
                bars.length - 1,
                Math.max(0, (hover ?? bars.length) + move),
              ),
            );
          }}
          sx={{
            position: "relative",
            flex: 1,
            height: 152,
            touchAction: "pan-y",
          }}
        >
          {[0, 50, 100].map((place) => (
            <Box
              key={place}
              sx={{
                position: "absolute",
                left: 0,
                right: 0,
                top: `${place}%`,
                borderTop: 1,
                borderColor: "divider",
              }}
            />
          ))}
          <Box sx={{ position: "absolute", inset: 0, display: "flex" }}>
            {bars.map((item, i) => (
              <Box
                key={item.ts}
                sx={{
                  flex: 1,
                  display: "flex",
                  alignItems: "flex-end",
                  justifyContent: "center",
                  bgcolor: i === hover ? "action.hover" : undefined,
                }}
              >
                <Box
                  data-drops={item.drops}
                  sx={{
                    width: "calc(100% - 2px)",
                    maxWidth: 22,
                    height: item.drops
                      ? `max(4px, ${(item.drops / top) * 100}%)`
                      : item.seen
                        ? "2px"
                        : 0,
                    bgcolor: item.drops ? "warning.main" : "text.disabled",
                    borderRadius: item.drops ? "4px 4px 0 0" : 0,
                  }}
                />
              </Box>
            ))}
          </Box>
          {bar && (
            <Box
              sx={{
                position: "absolute",
                top: 6,
                ...(at > 55
                  ? { right: `calc(${100 - at}% + 14px)` }
                  : { left: `calc(${at}% + 14px)` }),
                px: 1.25,
                py: 0.5,
                border: 1,
                borderColor: "divider",
                borderRadius: 1.5,
                bgcolor: "background.default",
                pointerEvents: "none",
                maxWidth: 220,
              }}
            >
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {says(bar)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {when(bar.ts, days)}
              </Typography>
            </Box>
          )}
        </Box>
      </Box>
      <Box sx={{ display: "flex", ml: "28px", mt: 1 }} aria-hidden="true">
        {bars.map((item, i) => (
          <Box
            key={item.ts}
            sx={{
              flex: 1,
              minWidth: 0,
              display: "flex",
              justifyContent: "center",
            }}
          >
            {i % marks === 0 && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ whiteSpace: "nowrap" }}
              >
                {when(item.ts, days)}
              </Typography>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function Supply({ power, days, setDays }) {
  const bars = dropBars(power.hours, days, power.now);
  const total = bars.reduce((sum, bar) => sum + bar.drops, 0),
    last = Math.max(...bars.map((bar) => bar.last)),
    watched = bars.some((bar) => bar.seen);
  const state = !power.supported
    ? ["text.secondary", t("No data from the sensor now")]
    : power.low
      ? ["error.main", t("The voltage is too low right now")]
      : power.weak
        ? [
            "warning.main",
            power.reason === "low"
              ? t("The power is weak: the voltage stays low")
              : t("The power is weak: the voltage keeps dropping"),
          ]
        : ["success.main", t("The voltage is fine now")];
  const Icon =
    !power.supported || power.low || power.weak
      ? WarningAmber
      : CheckCircleOutline;
  return (
    <Panel
      title={t("Power supply")}
      action={
        <ToggleButtonGroup
          exclusive
          size="small"
          value={days}
          onChange={(_, value) => value && setDays(value)}
          aria-label={t("Period")}
        >
          {[
            [1, t("Day")],
            [7, t("{0} d", [7])],
            [30, t("{0} d", [30])],
          ].map(([value, name]) => (
            <ToggleButton key={value} value={value} sx={{ px: 1.5 }}>
              {name}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      }
    >
      <Stack direction="row" spacing={1} alignItems="center">
        <Icon sx={{ color: state[0] }} />
        <Typography sx={{ fontSize: "1.1rem", fontWeight: 650 }}>
          {state[1]}
        </Typography>
      </Stack>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ mt: 0.5, mb: 2.5 }}
      >
        {total
          ? t("Drops in this period: {0}, the last one {1}", [
              number(total),
              date(last),
            ])
          : watched
            ? t("There were no drops in this period")
            : t(
                "The history has just started, the first hour is being counted",
              )}
      </Typography>
      <Drops bars={bars} days={days} />
      {(total > 0 || power.weak || power.low) && (
        <Alert severity="warning" sx={{ mt: 2.5 }}>
          {t(
            "If the drops repeat, use the original power supply and a short thick cable. Otherwise receivers may disconnect and the memory card may be damaged.",
          )}
        </Alert>
      )}
      <Typography
        variant="caption"
        color="text.secondary"
        component="p"
        sx={{ mt: 2 }}
      >
        {t(
          "A drop is a voltage below about 4.63 V. The computer reports only the drop itself, not the volts.",
        )}
      </Typography>
    </Panel>
  );
}

const actions = () => [
  {
    id: "restart",
    icon: Autorenew,
    name: t("Restart the service"),
    note: t("The quickest way. Start with it if something is stuck."),
    button: t("Restart"),
    title: t("Restart the service?"),
    waiting: t(
      "The service is restarting. This page will tell when it is ready.",
    ),
    minutes: 3,
  },
  {
    id: "reboot",
    icon: RestartAlt,
    name: t("Reboot the computer"),
    note: t("If restarting the service did not help."),
    button: t("Reboot"),
    title: t("Reboot the computer?"),
    word: t("reboot"),
    waiting: t(
      "The computer is rebooting. This page will tell when it is ready.",
    ),
    minutes: 10,
  },
  {
    id: "shutdown",
    icon: PowerSettingsNew,
    danger: true,
    name: t("Switch the computer off"),
    note: t("It can be switched on again only on site."),
    button: t("Shutdown"),
    title: t("Switch the computer off?"),
    word: t("switch off"),
    warning: t("You will not be able to switch it on remotely."),
    waiting: t(
      "The computer is switching off. Unplug it only when the green light has stopped blinking.",
    ),
  },
];

// Another process answering means that the restart is over; an answer of the
// old one in the first seconds means nothing.
// The old process still answering after half a minute means that the guard has
// refused at the last moment: a rover came or field work began.
function useReturn(waiting, process, onBack, onRefused) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!waiting) return;
    let active = true,
      timer;
    const start = Date.now(),
      limit = start + (waiting.minutes || Infinity) * 60000;
    const look = async () => {
      try {
        const answer = await api("/api/system/power", { background: true });
        if (!active) return;
        if (answer.process !== process) return onBack();
        if (Date.now() - start > 30000) return onRefused();
      } catch {
        // The caster is away, as it should be.
      }
      if (!active) return;
      if (Date.now() > limit) setLate(true);
      timer = setTimeout(look, 2000);
    };
    timer = setTimeout(look, 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [waiting]);
  return late;
}

function Actions({ power, refresh }) {
  const { isAdmin } = useContext(Session);
  const [asked, setAsked] = useState(null),
    [started, setStarted] = useState(null),
    [result, setResult] = useState("");
  const list = actions();
  const waiting = list.find((item) => item.id === started?.id);
  const late = useReturn(
    started,
    started?.process,
    () => {
      setStarted(null);
      setResult("back");
      refresh();
    },
    () => {
      setStarted(null);
      setResult("refused");
      refresh();
    },
  );
  const blocked =
    power?.blocked === "field"
      ? t(
          "Field work is on, so these actions are closed. Finish field work first.",
        )
      : power?.blocked === "rovers"
        ? t(
            "Rovers connected now: {0}. While they receive corrections, these actions are closed. Disconnect the rovers first.",
            [number(power.rovers)],
          )
        : "";
  if (!isAdmin)
    return (
      <Panel title={t("Restart and shutdown")} sx={{ mt: 3 }}>
        <Alert severity="info">{t("Administrator access required.")}</Alert>
      </Panel>
    );
  const question = list.find((item) => item.id === asked);
  return (
    <Panel
      title={t("Restart and shutdown")}
      caption={
        power && !blocked ? t("No rovers are connected now.") : undefined
      }
      sx={{ mt: 3 }}
    >
      <Box aria-live="polite">
        {waiting && (
          <Alert severity={late ? "warning" : "info"} sx={{ mb: 2 }}>
            {late
              ? t(
                  "The caster does not answer for too long. Check its power and network.",
                )
              : waiting.waiting}
            {waiting.minutes && !late && <LinearProgress sx={{ mt: 1.5 }} />}
          </Alert>
        )}
        {result === "back" && !waiting && (
          <Alert
            severity="success"
            sx={{ mb: 2 }}
            action={
              <Button size="small" color="inherit" href="/dashboard">
                {t("Overview")}
              </Button>
            }
          >
            {t(
              "The caster is working again. Check on the overview that the stations send corrections.",
            )}
          </Alert>
        )}
        {result === "refused" && !waiting && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t(
              "Nothing was restarted: a rover connected or field work began at the last moment.",
            )}
          </Alert>
        )}
        {blocked && !waiting && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {blocked}
          </Alert>
        )}
      </Box>
      {list.map((item) => (
        <Stack
          key={item.id}
          direction={{ xs: "column", sm: "row" }}
          alignItems={{ xs: "stretch", sm: "center" }}
          spacing={2}
          sx={{ py: 2, borderTop: 1, borderColor: "divider" }}
        >
          <Stack
            direction="row"
            spacing={2}
            alignItems="center"
            sx={{ flex: 1 }}
          >
            <item.icon
              sx={{ color: item.danger ? "error.main" : "text.secondary" }}
            />
            <Box>
              <Typography sx={{ fontWeight: 650 }}>{item.name}</Typography>
              <Typography variant="body2" color="text.secondary">
                {item.note}
              </Typography>
            </Box>
          </Stack>
          <Button
            variant="outlined"
            color={item.danger ? "error" : "inherit"}
            disabled={Boolean(waiting || blocked || !power)}
            onClick={() => setAsked(item.id)}
            sx={{
              minWidth: 160,
              ...(!item.danger && { borderColor: "text.disabled" }),
            }}
          >
            {item.button}
          </Button>
        </Stack>
      ))}
      {question && (
        <Confirm
          title={question.title}
          word={question.word}
          description={[
            t("No rovers are connected now."),
            question.warning,
            t("Make sure field work has finished."),
          ]
            .filter(Boolean)
            .join(" ")}
          onClose={() => setAsked(null)}
          onConfirm={async () => {
            // The mark of the process that is about to go away.
            const { process } = await api("/api/system/power");
            const answer = await api(`/api/system/power/${question.id}`, {
              method: "POST",
              body: { confirm: question.id },
              timeout: 60000,
            });
            setResult("");
            setStarted({ id: question.id, minutes: question.minutes, process });
            return answer;
          }}
        />
      )}
    </Panel>
  );
}

export default function Power() {
  const [days, setDays] = useState(1);
  const resource = useResource(`/api/system/power?days=${days}`, 30000);
  const power = resource.data;
  return (
    <>
      <ResourceState resource={resource} />
      {power && (power.supported || power.hours.length > 0) && (
        <Supply power={power} days={days} setDays={setDays} />
      )}
      {power && !power.supported && !power.hours.length && (
        <Panel title={t("Power supply")}>
          <Alert severity="info">
            {t(
              "This computer does not report voltage drops, so there is no history. On a Raspberry Pi this may depend on the system image.",
            )}
          </Alert>
        </Panel>
      )}
      <Actions power={power} refresh={resource.refresh} />
    </>
  );
}
