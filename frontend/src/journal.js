import { t } from "./i18n.js";

// The journal stores short English records. Here each of them gets a sentence
// for a person, and where it helps, advice and a page to open.
// `like` finds the same records on the server when a person searches by the
// words shown on the page. Pure functions: no React.
const backups = { href: "/backups", text: "Backups & restore" };
const certificates = {
  href: "/system_configuration?tab=certificates",
  text: "Certificates",
};
const outside = {
  href: "/system_configuration?tab=backup",
  text: "Backup policy",
};
const powerTab = {
  text: "Power",
  href: "/system_configuration?tab=power",
};
const forwarding = {
  href: "/system_configuration?tab=journal",
  text: "Journal",
};
const accounts = { href: "/user_settings", text: "Account & access" };
const diagnostics = { href: "/diagnostics", text: "Diagnostics" };

function receiverHint(error) {
  const text = error.toLowerCase();
  if (/host is down|not found|no route/.test(text))
    return "The receiver does not answer. Check that it is switched on and within Bluetooth range.";
  if (/timed out|timeout/.test(text))
    return "The receiver stopped answering. It may be too far away or its battery may be low.";
  if (/busy|in progress|refused/.test(text))
    return "The receiver is busy: another device may be connected to it. Disconnect it there.";
  if (/no such file|could not open port|input\/output/.test(text))
    return "The cable or USB adapter is not visible. Check the connection and the port in the station settings.";
  if (/uart|characteristic/.test(text))
    return "The connection works, but this receiver does not offer a data channel. Check the connection type.";
  return "If it repeats, look at the connection recovery on the diagnostics page.";
}

const EVENTS = [
  [
    /^Base station (.+) is unavailable: (.*?)(?: \(repeated (\d+) times\))?$/,
    "Receiver {0} is unavailable",
    "Base station % is unavailable:%",
    (m) => ({
      count: 1 + Number(m[3] || 0),
      reason: m[2],
      hint: receiverHint(m[2]),
      link: diagnostics,
    }),
  ],
  [
    /^Base station (.+) has sent no corrections for (\d+) min$/,
    "Station {0} has sent no corrections for {1} min",
    "Base station % has sent no corrections%",
    () => ({
      hint: "Rovers cannot work from this station. Check the power of the receiver, the antenna and the output of RTCM messages.",
      link: diagnostics,
    }),
  ],
  [
    /^Base station (.+) sends corrections again after (\d+) min$/,
    "Station {0} sends corrections again, the break lasted {1} min",
    "Base station % sends corrections again%",
  ],
  [
    /^Connected to base station (.+) \((.+)\)$/,
    "Receiver {0} connected",
    "Connected to base station %",
  ],
  [
    /^Lost connection to base station (.+)$/,
    "Connection to receiver {0} was lost",
    "Lost connection to base station %",
    () => ({
      hint: "The caster reconnects by itself. Frequent breaks usually mean a weak signal or poor power.",
      link: diagnostics,
    }),
  ],
  [
    /^Rover (.+) connected to (\S*) from (\S+)$/,
    "Rover {0} connected to {1}",
    "Rover % connected to %",
  ],
  [
    /^Rover (.+) disconnected from (\S*)$/,
    "Rover {0} disconnected from {1}",
    "Rover % disconnected from %",
  ],
  [
    /^The power supply is too weak: the voltage (?:keeps dropping|stays low)$/,
    "Weak power: the voltage keeps dropping",
    "The power supply is too weak%",
    () => ({
      hint: "Receivers may disconnect and the memory card may be damaged. Use the original power supply and a short thick cable.",
      link: powerTab,
    }),
  ],
  [
    /^The power supply is stable again$/,
    "The power is stable again",
    "The power supply is stable again%",
  ],
  [
    /^The Wi-Fi signal is weak: (-?\d+) dBm$/,
    "Weak Wi-Fi: {0} dBm",
    "The Wi-Fi signal is weak%",
    () => ({
      hint: "Corrections may come with breaks. Move the caster closer to the router or connect it with a cable.",
    }),
  ],
  [
    /^The Wi-Fi signal is good again: (-?\d+) dBm$/,
    "Wi-Fi is good again: {0} dBm",
    "The Wi-Fi signal is good again%",
  ],
  ...[
    ["reboot", "{0}: reboot from the Telegram bot"],
    ["restart of the service", "{0}: restart from the Telegram bot"],
    ["backup started", "{0}: backup from the Telegram bot"],
    ["all messages switched off", "{0} switched all Telegram messages off"],
    ["messages switched on", "{0} switched Telegram messages on"],
    ["quiet until (.+)", "{0}: quiet in Telegram until {1}"],
    ["pole height (.+) m", "{0} set the pole height to {1} m in Telegram"],
    ["point renamed to (.+)", "{0} renamed a point to {1} in Telegram"],
    ["object begun: (.+)", "{0} began the object {1} in Telegram"],
    ["object renamed to (.+)", "{0} renamed an object to {1} in Telegram"],
    [
      "points of a project (.+)",
      "{0} loaded points of a project {1} in Telegram",
    ],
    ["photo of point (.+)", "{0} sent a photo of point {1} in Telegram"],
    ["point (.+) deleted", "{0} deleted point {1} in Telegram"],
    ["point (.+) brought back", "{0} brought point {1} back in Telegram"],
    ["point (.+) is: (.+)", "{0} chose what point {1} is in Telegram: {2}"],
    ["line of new points: (.+)", "{0} chose the line {1} in Telegram"],
    [
      "recording of points of rover (.+) switched on",
      "{0} switched the recording of points of rover {1} on in Telegram",
    ],
    [
      "recording of points of rover (.+) switched off",
      "{0} switched the recording of points of rover {1} off in Telegram",
    ],
    ["break of rover (.+) begun", "{0} began a break of rover {1} in Telegram"],
    [
      "break of rover (.+) ended",
      "{0} ended the break of rover {1} in Telegram",
    ],
    [
      "message (.+) switched (?:on|off)",
      "{0} changed the Telegram message {1}",
    ],
  ].map(([what, text]) => [
    new RegExp(`^Telegram bot, (.+?): ${what}$`),
    text,
    `Telegram bot, %: ${what.replace(/\(.*?\)/g, "%")}`,
  ]),
  [/^User (.+) logged in$/, "{0} signed in", "User % logged in"],
  [
    /^User (.+) completed 2FA login using a backup code$/,
    "{0} signed in with a backup code",
    "User % completed 2FA login using a backup code",
    () => ({
      hint: "Each backup code works once. When few are left, set up two-factor authentication again.",
      link: accounts,
    }),
  ],
  [
    /^User (.+) completed 2FA login$/,
    "{0} signed in with a second factor",
    "User % completed 2FA login",
  ],
  [/^User (.+) logged out$/, "{0} signed out", "User % logged out"],
  [
    /^Failed login attempt for user (.*)$/,
    "Wrong password for {0}",
    "Failed login attempt for user %",
    () => ({
      hint: "If it was not you or a colleague, look at the address below and change the password.",
      link: accounts,
    }),
  ],
  [
    /^Failed 2FA attempt for user (.*)$/,
    "Wrong second-factor code for {0}",
    "Failed 2FA attempt for user %",
    () => ({
      hint: "The password was correct. If it was not you, change it at once. Codes also fail when the clock of the phone or the caster is wrong.",
      link: accounts,
    }),
  ],
  [
    /^User (.+) created administrator (.+)$/,
    "{0} added the account {1}",
    "User % created administrator %",
  ],
  [
    /^User (.+) updated administrator (.+)$/,
    "{0} changed the account {1}",
    "User % updated administrator %",
  ],
  [
    /^User (.+) reset password for administrator (.+)$/,
    "{0} set a new password for {1}",
    "User % reset password for administrator %",
  ],
  [
    /^User (.+) ended (\d+) session\(s\)$/,
    "{0} ended other sessions: {1}",
    "User % ended % session(s)",
  ],
  [
    /^User (.+) changed password$/,
    "{0} changed the password",
    "User % changed password",
  ],
  [
    /^User (.+) scheduled a manual backup .*$/,
    "{0} started a backup",
    "User % scheduled a manual backup%",
  ],
  [
    /^User (.+) scheduled a restore from (\S+) .*$/,
    "{0} started a restore from {1}",
    "User % scheduled a restore from %",
  ],
  [
    /^User (.+) deleted backup archive (.+)$/,
    "{0} deleted the backup {1}",
    "User % deleted backup archive %",
  ],
  [
    /^User (.+) sent backup (\S+) to outside storage$/,
    "{0} sent the backup {1} to outside storage",
    "User % sent backup % to outside storage",
  ],
  [
    /^User (.+) sent photos to outside storage$/,
    "{0} sent photos of points to outside storage",
    "User % sent photos to outside storage",
  ],
  [
    /^User (.+) brought photos back from outside storage$/,
    "{0} brought photos of points back from outside storage",
    "User % brought photos back from outside storage",
  ],
  [
    /^User (.+) brought backup (\S+) back from outside storage$/,
    "{0} brought the backup {1} back from outside storage",
    "User % brought backup % back from outside storage",
  ],
  [
    /^User (.+) set outside backup storage: (.+)$/,
    "{0} set up outside storage: {1}",
    "User % set outside backup storage:%",
  ],
  [
    /^User (.+) turned outside backup storage off$/,
    "{0} turned outside storage off",
    "User % turned outside backup storage off",
  ],
  [/^Backup created: (.+)$/, "Backup {0} is ready", "Backup created:%"],
  [
    /^Backup failed; (.*)$/,
    "The backup was not made",
    "Backup failed;%",
    () => ({
      hint: "Usually there is no free space or encryption is on without a passphrase. Start a backup by hand and look at the result.",
      link: backups,
    }),
  ],
  [
    /^Backup (\S+) was not sent to outside storage: (.*)$/,
    "The backup {0} was not sent to outside storage",
    "Backup % was not sent to outside storage:%",
    (m) => ({
      reason: m[2],
      hint: "The local copy is fine. Test the connection to the storage in the backup policy.",
      link: outside,
    }),
  ],
  [
    /^Backup (\S+) was sent to outside storage$/,
    "The backup {0} was sent to outside storage",
    "Backup % was sent to outside storage",
  ],
  [
    /^HTTPS certificate installed for (.+)$/,
    "The HTTPS certificate for {0} is installed",
    "HTTPS certificate installed for %",
  ],
  [
    /^HTTPS certificate for (\S+) was not received: (.*)$/s,
    "The HTTPS certificate for {0} was not received",
    "HTTPS certificate for % was not received:%",
    (m) => ({
      reason: m[2],
      hint:
        certificateHint(m[2]) ||
        "The current certificate stays. The steps and the reason are on the certificates page.",
      link: certificates,
    }),
  ],
  [
    /^User (.+) checked a certificate request for (.+)$/,
    "{0} checked a certificate request for {1}",
    "User % checked a certificate request for %",
  ],
  [
    /^User (.+) requested a certificate for (.+)$/,
    "{0} requested a certificate for {1}",
    "User % requested a certificate for %",
  ],
  [
    /^User (.+) triggered (?:forced )?Let's Encrypt renewal$/,
    "{0} started a certificate renewal",
    "User % triggered %Let's Encrypt renewal",
  ],
  [
    /^User (.+) sends the journal to syslog server (.+)$/,
    "{0} set up sending of the journal to {1}",
    "User % sends the journal to syslog server %",
  ],
  [
    /^User (.+) turned sending of the journal to syslog off$/,
    "{0} turned sending of the journal off",
    "User % turned sending of the journal to syslog off",
  ],
  [
    /^The journal is not reaching the syslog server: (.*)$/,
    "The journal is not reaching the syslog server",
    "The journal is not reaching the syslog server:%",
    (m) => ({
      reason: m[1],
      hint: "Nothing is lost: the entries wait here and will be sent when the server answers. Check its address, port and firewall.",
      link: forwarding,
    }),
  ],
  [
    /^The syslog server accepts the journal again$/,
    "The syslog server accepts the journal again",
    "The syslog server accepts the journal again",
  ],
  [
    /^User (.+) scheduled service restart$/,
    "{0} restarted the service",
    "User % scheduled service restart%",
  ],
  [
    /^User (.+) scheduled host reboot .*$/,
    "{0} restarted the device",
    "User % scheduled host reboot%",
  ],
  [
    /^User (.+) scheduled host shutdown .*$/,
    "{0} switched the device off",
    "User % scheduled host shutdown%",
  ],
];

// Requests recorded by the audit: path, sentence, where the name comes from.
const ACTIONS = [
  ["base_stations/create", "{0} added the station {1}", "name"],
  ["base_stations/bulk_delete", "{0} deleted several stations"],
  ["base_stations/*/update", "{0} changed the station {1}", "name"],
  ["base_stations/*/delete", "{0} deleted the station {1}"],
  [
    "base_stations/*/observations",
    "{0} began or finished a recording of measurements",
  ],
  ["observations/*/delete", "{0} deleted a recording of measurements"],
  ["base_stations/*/apply_config", "{0} applied the settings of receiver {1}"],
  ["base_stations/*/command_test", "{0} sent a command to receiver {1}"],
  [
    "base_stations/*/config_versions/*/restore",
    "{0} restored earlier settings of station {1}",
  ],
  ["bluetooth/connect", "{0} connected a receiver"],
  ["bluetooth/disconnect", "{0} disconnected a receiver"],
  ["bluetooth/pair", "{0} paired a Bluetooth receiver"],
  ["bluetooth/unpair", "{0} removed a Bluetooth pairing"],
  ["mountpoints/create", "{0} added the mountpoint {1}", "name"],
  ["mountpoints/*/update", "{0} changed the mountpoint {1}", "name"],
  ["mountpoints/*/delete", "{0} deleted the mountpoint {1}"],
  ["rovers/points/code", "{0} made an object of rover points"],
  ["rovers/drawings", "{0} loaded an old plan"],
  [
    "rovers/drawings/*/system",
    "{0} changed the coordinate system of an old plan",
  ],
  ["rovers/drawings/*/delete", "{0} deleted an old plan"],
  ["rovers/targets", "{0} loaded points of a project {1}", "name"],
  ["rovers/targets/*/delete", "{0} deleted points of a project"],
  [
    "rovers/targets/*/agree",
    "{0} confirmed points of a project in the new tie",
  ],
  ["rovers/targets/preview", "{0} looked at a list of points of a project"],
  ["rovers/photos/*/delete", "{0} deleted a photo of a point"],
  ["rovers/sheet/font", "{0} changed the font of plans"],
  ["rovers/sheet", "{0} changed the stamp of plans"],
  ["rovers/points/kind", "{0} chose what rover points are"],
  ["rovers/points/move", "{0} moved points to another object"],
  ["rovers/surveys", "{0} began a new object"],
  ["rovers/surveys/*/update", "{0} changed an object"],
  ["rovers/surveys/*/join", "{0} joined objects"],
  ["rovers/surveys/*/lines", "{0} drew a line"],
  ["rovers/surveys/*/lines/*/delete", "{0} deleted a line"],
  ["rovers/map", "{0} changed the link to the map"],
  ["rovers/map/nspd", "{0} set up Rosreestr (NSPD) layers"],
  ["rovers/cadastre", "{0} loaded boundaries of Rosreestr"],
  ["rovers/cadastre/*/delete", "{0} deleted boundaries of Rosreestr"],
  ["rovers/points/delete", "{0} deleted rover points"],
  ["rovers/points/*/update", "{0} changed a rover point"],
  ["rovers/coordinates", "{0} changed the coordinate system of points"],
  ["rovers/*/break", "{0} began or ended a break of rover {1}"],
  ["rovers/*/recording", "{0} changed the recording of points of rover {1}"],
  ["rovers/create", "{0} added the rover {1}", "username"],
  ["rovers/*/update", "{0} changed the rover {1}", "username"],
  ["rovers/*/delete", "{0} deleted the rover {1}"],
  ["rtcm/presets/apply", "{0} applied the RTCM preset {1}", "name"],
  ["rtcm/presets/delete", "{0} deleted the RTCM preset {1}", "name"],
  ["rtcm/presets/save", "{0} saved the RTCM preset {1}", "name"],
  ["rtcm/settings/*", "{0} changed the selection of RTCM messages"],
  ["site_points/*/apply/*", "{0} set the station on a saved point"],
  ["site_points/*/delete", "{0} deleted a saved point"],
  ["site_points/save", "{0} saved the point {1}", "name"],
  ["system/backups/upload", "{0} uploaded a backup file"],
  ["system/heartbeat", "{0} checked outside monitoring"],
  ["system/notify/test", "{0} sent a test notification"],
  ["system/settings/update", "{0} changed settings: {1}", "settings"],
  ["system/updates/install", "{0} started the update to {1}", "tag"],
  ["tokens/create", "{0} created the API token {1}", "name"],
  ["tokens/*/toggle", "{0} switched an API token on or off"],
  ["tokens/*/delete", "{0} deleted an API token"],
  ["2fa/enable", "{0} turned two-factor authentication on"],
  ["2fa/disable", "{0} turned two-factor authentication off"],
  ["2fa/setup", "{0} started setting up two-factor authentication"],
  ["admins/*/update", "{0} changed the account {1}", "username"],
].map(([path, text, name]) => ({
  text,
  name,
  test: new RegExp(`^${path.replaceAll("*", "[^/]+")}$`),
  like: `% /api/${path.replaceAll("*", "%")}%`,
}));

const SETTINGS = {
  data_retention: "Keep copies for (days)",
  backup_max_copies: "Keep no more than (copies)",
  backup_interval: "How often",
  auto_backup: "Automatic backups",
  backup_encryption_enabled: "Encrypt copies",
  backup_encryption_passphrase: "Encryption passphrase",
  backup_external_path: "Second disk",
  log_retention: "Keep connections and events for (days)",
  audit_retention: "Keep actions of people for (days)",
  silence_minutes: "Report a silent station after (minutes)",
  heartbeat_url: "Outside monitoring address",
  max_connections: "Maximum NTRIP connections",
  ntrip_enabled: "NTRIP server enabled",
  telegram_bot_token: "Telegram bot token",
  telegram_language: "Telegram language",
  field_work_active: "Field work in progress — block maintenance",
  gnss_time_sync: "Synchronize time from GNSS",
};
const settingName = (key) =>
  t(
    SETTINGS[key] ||
      key.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()),
  );

// The record may be cut at 1000 characters, so it is not always valid JSON.
function field(payload, key) {
  const match = payload.match(new RegExp(`"${key}": "((?:[^"\\\\]|\\\\.)*)"`));
  if (!match) return "";
  try {
    return JSON.parse(`"${match[1]}"`);
  } catch {
    return match[1];
  }
}

const AUDIT =
  /^Admin (.+?) (?:POST|PUT|PATCH|DELETE) \/api\/(\S+)(?: payload=(.*))?$/s;

export function describe(row) {
  const message = String(row.message || ""),
    base = { count: 1, reason: "", hint: "", link: null, user: "" };
  for (const [pattern, text, , extra] of EVENTS) {
    const m = message.match(pattern);
    if (m)
      return {
        ...base,
        user: message.startsWith("User ") ? m[1] : "",
        ...(extra ? extra(m) : {}),
        text: t(text, m.slice(1)),
      };
  }
  const audit = message.match(AUDIT);
  if (audit) {
    const [, user, path, payload = ""] = audit,
      action = ACTIONS.find((item) => item.test.test(path));
    if (!action) return { ...base, user, text: t("{0} made a change", [user]) };
    let name = "";
    if (action.name === "settings")
      name = [...payload.matchAll(/"(\w+)": (?:"|<)/g)]
        .map((m) => settingName(m[1]))
        .join(", ");
    else if (action.name) name = field(payload, action.name);
    if (!name) name = path.match(/\/(\d+)(?:\/|$)/)?.[1] || "";
    return {
      ...base,
      user,
      text: t(action.text, [user, /^\d+$/.test(name) ? `№ ${name}` : name]),
    };
  }
  return { ...base, text: message };
}

export function certificateHint(message) {
  if (/secondary validation/i.test(message))
    return "The first check passed, so DNS and the port forwarding work. An additional check from another country did not. Usually answers to some addresses leave through another route (VPN, marked traffic), or the router or provider blocks foreign addresses. The addresses of Let's Encrypt are not published, so make an exception for answers of the caster from port 80, or choose the DNS method.";
  if (/timeout during connect|connection refused|no route/i.test(message))
    return "Let's Encrypt could not reach port 80. Check that the name leads to your external address, that port 80 is forwarded to the caster and that the provider does not block it.";
  if (/nxdomain|no valid a records|dns problem/i.test(message))
    return "The name is not visible in public DNS, or your DNS servers did not answer from outside.";
  return "";
}

// Patterns for the server: records whose text on the page contains the query.
export function patternsFor(query) {
  const wanted = query.trim().toLowerCase();
  if (wanted.length < 2) return [];
  const has = (text) =>
    t(text)
      .replace(/\{\d\}/g, "")
      .toLowerCase()
      .includes(wanted);
  return [
    ...EVENTS.filter(([, text]) => has(text)).map(([, , like]) => like),
    ...ACTIONS.filter((item) => has(item.text)).map((item) => item.like),
    ...Object.keys(SETTINGS)
      .filter((key) => has(SETTINGS[key]))
      .map((key) => `%/api/system/settings/update%"${key}"%`),
  ].slice(0, 40);
}

// The same event within an hour of the previous one becomes one line with a
// counter; other events in between do not split it.
export function group(rows, gap = 3600) {
  const open = new Map(),
    result = [];
  for (const row of rows) {
    const about = describe(row),
      key = `${row.level}|${row.module}|${row.ip_address || ""}|${about.text}`,
      last = open.get(key);
    if (last && last.first - row.timestamp <= gap) {
      last.count += about.count;
      last.first = row.timestamp;
      // The oldest record names the line, so that a new repeat does not
      // replace it with another one while a person is reading it.
      last.key = row.id;
      last.rows.push(row);
      continue;
    }
    const entry = {
      ...about,
      id: row.id,
      key: row.id,
      level: row.level,
      module: row.module,
      ip: row.ip_address || "",
      last: row.timestamp,
      first: row.timestamp,
      rows: [row],
    };
    open.set(key, entry);
    result.push(entry);
  }
  return result;
}
