import ru from "./locales/ru.json" with { type: "json" };

export const supportedLanguages = ["en", "ru"];
const normalize = (value) =>
  supportedLanguages.includes(value) ? value : "en";
let language = "en";
try {
  language = normalize(globalThis.localStorage?.getItem("gnss_language"));
} catch {}
const listeners = new Set();

export function getLanguage() {
  return language;
}
export function getLocale() {
  return language === "ru" ? "ru-RU" : "en-US";
}
export function subscribeLanguage(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function setLanguage(value) {
  language = normalize(value);
  try {
    globalThis.localStorage?.setItem("gnss_language", language);
  } catch {}
  if (globalThis.document) document.documentElement.lang = language;
  listeners.forEach((listener) => listener());
}

// English messages are stable keys. Interpolate after lookup so user-provided
// names and credentials are never treated as translation keys or HTML.
export function t(message, values = []) {
  if (typeof message !== "string") return message;
  const translated =
    language === "ru" && Object.hasOwn(ru, message) ? ru[message] : message;
  return translated.replace(/\{(\d+)\}/g, (match, index) =>
    index in values ? String(values[index] ?? "") : match,
  );
}

const serverFields = {
  endpoint: "Address",
  url: "Address",
  region: "Region",
  bucket: "Bucket",
  prefix: "Folder (optional)",
  path: "Folder on the server",
  access_key: "Access key",
  secret_key: "Secret key",
  password: "Password or app password",
  host: "Server",
  port: "Port",
  user: "User",
  keep: "Copies to keep there",
  domain: "Domain name of the cabinet",
  email: "Email for Let's Encrypt (optional)",
  server: "DNS server address",
  zone: "DNS zone",
  alias: "Another record name (optional)",
  key_name: "TSIG key name",
  key_secret: "TSIG key secret",
  api_token: "Cloudflare API token",
  pole: "Pole height (m)",
  hold: "Stand still for (seconds)",
  spread: "Counts as standing within (m)",
  name: "Point name",
  system: "System",
  lon0: "Central meridian (degrees)",
  x0: "Shift to the north (m)",
  y0: "Shift to the east (m)",
  x: "True X (north)",
  y: "True Y (east)",
  h: "True H (m)",
  ca: "Certificate of your own authority (optional)",
  protocol: "Protocol",
  level: "What to send",
};

// Known structured API messages only. Never run this over receiver output or
// user object names; unmatched technical diagnostics are retained verbatim.
export function serverMessage(message) {
  if (typeof message !== "string" || language !== "ru") return message;
  const patterns = [
    [/^(\d+)\/(\d+) receivers connected$/, "{0}/{1} receivers connected"],
    [
      /^(\d+)\/(\d+) receivers provide fresh RTCM$/,
      "{0}/{1} receivers provide fresh RTCM",
    ],
    [
      /^(\d+) % of corrections arrive damaged$/,
      "{0} % of corrections arrive damaged",
    ],
    [/^only (\d+) satellites in use$/, "only {0} satellites in use"],
    [
      /^The monitoring service answered with code (\d+)$/,
      "The monitoring service answered with code {0}",
    ],
    [/^Deleted backups: (\d+)$/, "Deleted backups: {0}"],
    [/^Deleted points: (\d+)$/, "Deleted points: {0}"],
    [/^The map server refused: (\d+)$/, "The map server refused: {0}"],
    [
      /^No more than (\d+) marks are possible$/,
      "No more than {0} marks are possible",
    ],
    [
      /^Mark (.+): the coordinates are impossible$/,
      "Mark {0}: the coordinates are impossible",
    ],
    [/^Mark (.+) is in the list twice$/, "Mark {0} is in the list twice"],
    [
      /^Mark (.+): the true coordinates are more than 200 m away\. Check the zone and the order of the columns$/,
      "Mark {0}: the true coordinates are more than 200 m away. Check the zone and the order of the columns",
    ],
    [
      /^Line (\d+): the coordinates do not fit the zone or each other$/,
      "Line {0}: the coordinates do not fit the zone or each other",
    ],
    [
      /^Backup archive (\S+) deleted successfully\.$/,
      "Backup archive {0} deleted successfully.",
    ],
    [
      /^The storage answered with code (\d+(?: \(\w+\))?)$/,
      "The storage answered with code {0}",
    ],
    [
      /^The WebDAV server answered with code (\d+)$/,
      "The WebDAV server answered with code {0}",
    ],
    [/^The storage is unreachable: (.*)$/, "The storage is unreachable: {0}"],
    [
      /^The WebDAV server is unreachable: (.*)$/,
      "The WebDAV server is unreachable: {0}",
    ],
    [
      /^The syslog server is unreachable: (.*)$/,
      "The syslog server is unreachable: {0}",
    ],
    [
      /^The certificate of the syslog server is not trusted: (.*)$/,
      "The certificate of the syslog server is not trusted: {0}",
    ],
    [
      /^The DNS server is unreachable: (.*)$/,
      "The DNS server is unreachable: {0}",
    ],
    [
      /^The DNS server answered with code (\d+)$/,
      "The DNS server answered with code {0}",
    ],
    [
      /^The DNS record did not appear on: (.*)$/,
      "The DNS record did not appear on: {0}",
    ],
    [
      /^Cloudflare answered with code (\d+); check the rights of the token$/,
      "Cloudflare answered with code {0}; check the rights of the token",
    ],
    [
      /^Let's Encrypt did not confirm the name: (.*)$/s,
      "Let's Encrypt did not confirm the name: {0}",
    ],
    [
      /^Let's Encrypt has a limit on requests; try again later: (.*)$/s,
      "Let's Encrypt has a limit on requests; try again later: {0}",
    ],
    [
      /^Second copy path "(.*)" does not exist - is the drive mounted\?$/,
      'Second copy path "{0}" does not exist - is the drive mounted?',
    ],
    [/^Invalid line of a list: (.+)$/, "This line is not a point: {0}"],
    [
      /^Too many points for a volume: (\d+)$/,
      "This object has too many points for a volume: {0}. No more than 6000.",
    ],
    [
      /^Too many points for one file: (\d+)\. Choose a shorter period or one rover\.$/,
      "Too many points for one file: {0}. Choose a shorter period or one rover.",
    ],
    [
      /^Too many points for contours: (\d+)$/,
      "Too many points for contours: {0}",
    ],
    [
      /^Second copy path "(.*)" is not writable\.$/,
      'Second copy path "{0}" is not writable.',
    ],
  ];
  const wrong = message.match(
    /^Invalid (?:storage|certificate|journal|recording|coordinate) value: (\w+)$/,
  );
  if (wrong)
    return t("Check the value of the field: {0}", [
      t(serverFields[wrong[1]] || wrong[1]),
    ]);
  const recovery = message.match(
    /^(.*); Bluetooth recovery: ([a-z_]+) \(attempt (\d+)\)$/,
  );
  if (recovery)
    return `${serverMessage(recovery[1])}; ${t("Bluetooth recovery: {0} (attempt {1})", [t(recovery[2]), recovery[3]])}`;
  for (const [pattern, key] of patterns) {
    const match = message.match(pattern);
    if (match) return t(key, match.slice(1));
  }
  return t(message);
}

if (globalThis.document) document.documentElement.lang = language;
