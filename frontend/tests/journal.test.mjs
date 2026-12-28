import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setLanguage } from "../src/i18n.js";
import ru from "../src/locales/ru.json" with { type: "json" };
import {
  certificateHint,
  describe,
  group,
  patternsFor,
} from "../src/journal.js";

const row = (message, more = {}) => ({
  id: 1,
  timestamp: 100000,
  level: "INFO",
  module: "x",
  ip_address: null,
  ...more,
  message,
});
const like = (pattern) =>
  new RegExp(
    `^${pattern
      .split("%")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
    "is",
  );

test("technical records become sentences in both languages", () => {
  setLanguage("ru");
  const payload =
    '{"data_retention": "90", "telegram_bot_token": "<redacted>"}';
  for (const [message, text] of [
    [
      "User admin deleted backup archive backup_1.tar.gz",
      "admin: удалена копия backup_1.tar.gz",
    ],
    [
      `Admin admin POST /api/system/settings/update payload=${payload}`,
      "admin: изменены настройки — Хранить копии (дней), Токен Telegram-бота",
    ],
    [
      'Admin admin PUT /api/rovers/4/update payload={"username": "\\u0420\\u043e\\u0432\\u0435\\u0440 1"}',
      "admin: изменён ровер Ровер 1",
    ],
    ["Admin admin POST /api/rovers/4/delete", "admin: удалён ровер № 4"],
    [
      "Telegram bot, step: recording of points of rover r 1 switched on",
      "step: включена запись точек ровера r 1, из Telegram",
    ],
    ["Telegram bot, step: reboot", "step: перезагрузка из Telegram-бота"],
    ["The Wi-Fi signal is weak: -80 dBm", "Слабый Wi-Fi: -80 dBm"],
    ["Admin admin POST /api/something/new", "admin: внесено изменение"],
    [
      "Rover rover1 connected to BASE88 from 192.0.2.7",
      "Ровер rover1 подключился к BASE88",
    ],
    ["Something else <b>", "Something else <b>"],
  ])
    assert.equal(describe(row(message)).text, text);
  setLanguage("en");
  assert.equal(describe(row("User admin logged in")).text, "admin signed in");
});

test("a cut payload still gives the name and never breaks the page", () => {
  const cut =
    'Admin a PUT /api/base_stations/1/update payload={"name": "Base", "startup_commands": "MODE';
  assert.equal(describe(row(cut)).text, "a changed the station Base");
});

test("repeats join into one line with the attempts between the records", () => {
  const error = "Base station B is unavailable: [Errno 112] Host is down";
  const rows = [
    row(`${error} (repeated 29 times)`, { id: 5, timestamp: 9000 }),
    row("User admin logged in", { id: 4, timestamp: 8500 }),
    row(`${error} (repeated 29 times)`, { id: 3, timestamp: 8100 }),
    row(error, { id: 2, timestamp: 7200 }),
    row(error, { id: 1, timestamp: 100 }),
  ];
  const [first, second, third] = group(rows);
  assert.deepEqual(
    [first.count, first.first, first.last, first.rows.length],
    [61, 7200, 9000, 3],
  );
  assert.match(first.hint, /switched on/);
  assert.equal(second.text, "admin signed in");
  assert.deepEqual([third.id, third.count], [1, 1]);
  // Different addresses are different attempts to get in.
  const failed = "Failed login attempt for user admin";
  assert.equal(
    group([
      row(failed, { ip_address: "192.0.2.1" }),
      row(failed, { id: 2, ip_address: "192.0.2.2" }),
    ]).length,
    2,
  );
});

test("a search by the words on the page finds the stored records", () => {
  setLanguage("ru");
  const finds = (query, message) =>
    patternsFor(query).some((pattern) => like(pattern).test(message));
  assert.ok(finds("удалена копия", "User a deleted backup archive b.tar.gz"));
  assert.ok(finds("неверный пароль", "Failed login attempt for user a"));
  assert.ok(
    finds("изменён ровер", "Admin a PUT /api/rovers/4/update payload={}"),
  );
  assert.ok(
    finds(
      "хранить копии",
      'Admin a POST /api/system/settings/update payload={"data_retention": "9"}',
    ),
  );
  assert.ok(!finds("удалена копия", "User a logged in"));
  assert.deepEqual(patternsFor(" "), []);
  assert.ok(patternsFor("а").length <= 40);
  setLanguage("en");
});

test("every record written by the server has a sentence and a translation", () => {
  const source = readFileSync(
    new URL("../../gnss-caster-install.sh", import.meta.url),
    "utf8",
  );
  const code = readFileSync(
    new URL("../src/journal.js", import.meta.url),
    "utf8",
  );
  for (const [, text] of code.matchAll(
    /^\s+(?:hint:\s+|text: |return\s+)?"((?:\{0\}|[A-Z])[^"%]*)",?;?/gm,
  ))
    if (!["Bearer"].includes(text)) assert.ok(Object.hasOwn(ru, text), text);
  // Requests that change something must be known, or be hidden as questions.
  const hidden = source
    .split("LOG_SELF_DESCRIBED = (")[1]
    .split("\n        )")[0];
  const quiet = [...hidden.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const [, path] of source.matchAll(
    /@app\.route\('\/api\/([^']+)', methods=\[[^\]]*'(?:POST|PUT)'/g,
  )) {
    const real = path.replace(/<int:\w+>/g, "4").replace(/<action>/g, "fetch");
    if (quiet.some((item) => real.startsWith(item.replace("*", "4")))) continue;
    if (!source.includes(`@app.route('/api/${path}'`)) continue;
    assert.notEqual(
      describe(row(`Admin a POST /api/${real}`)).text,
      "a made a change",
      real,
    );
  }
});

test("the certificate error of an asymmetric route is explained", () => {
  assert.match(
    certificateHint(
      "Let's Encrypt did not confirm the name: During secondary validation: 192.0.2.1: Timeout during connect (likely firewall problem)",
    ),
    /first check passed/,
  );
  assert.match(certificateHint("x: Timeout during connect"), /port 80/);
  assert.equal(certificateHint("other"), "");
});
