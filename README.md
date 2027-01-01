# GNSS Caster

NTRIP caster and receiver management for Raspberry Pi and Linux, with an English/Russian React + Material UI web cabinet.

**Current source version: 3.29.0** (a section for the survey: a map, lines drawn by hand, see [changes](CHANGES.md); not yet checked on the device). Version 3.4.1 was upgraded and checked on the reference Raspberry Pi 4 on 2026-11-04, with the base station switched off. Settings preservation, web services and isolated authentication/upload checks passed; live corrections, restore/rollback and web-driven release installation still require hardware validation. See the [repair validation record](REPAIR_TEST_PLAN.md), [implementation progress](IMPLEMENTATION.md), [product review](PRODUCT_REVIEW.md) and [3.3.0 local validation](validation/audit/REPORT.md).

![GNSS Caster overview with sample data](validation/ui/overview-desktop.png)

## Features

- RTCM3 corrections over NTRIP, mountpoints, rover credentials and connection limits.
- Bluetooth/BLE and serial receiver configuration, status, console and command history.
- Base coordinates, site points, receiver configuration versions and RTCM presets.
- Rovers now (solution, satellites, age of corrections, distance to the base) and points a rover stood on: averaging, pole height, objects that begin by distance, by a button or from Telegram, a full-screen plan where lines are drawn by hand and measured, an optional web map under it (OpenStreetMap or your own link, off by default), old plans in DWG or DXF under the points, the way of a rover with its direction, solutions and time at places, cadastral boundaries from the official files of Rosreestr, toggleable Rosreestr (NSPD) layers proxied under the plan (parcels, buildings, cadastral quarters), local plane coordinates (221 regional MSK zones, SK-42, UTM or an own zone) tied to one or several known marks, export to CSV, TXT, DXF, KML and GeoJSON. The field app has to send NMEA GGA to the caster.
- Separate overview and diagnostics pages, and an event journal with plain descriptions, advice, joined repeats, search over all records, a live feed and forwarding to a syslog server (UDP, TCP, TLS).
- Backup creation, file upload, verification, download and explicitly confirmed data restore, including encrypted archives; web restoration keeps the installed application code and checks schema/version compatibility before stopping the service. See [backup inspection and recovery](BACKUPS.md).
- Encrypted copies in S3, SFTP or WebDAV storage, and Let's Encrypt certificates requested from the cabinet, also for a cabinet that is not reachable from the Internet (DNS check).
- Accounts, roles, two-factor authentication and API tokens.
- English/Russian interface with an RU | EN switch, Telegram bot with its own language setting, light/dark themes, a choice of interface and monospace fonts, and a responsive layout.
- A standalone installer with pinned Python dependencies, systemd/nginx configuration and rollback support for maintenance operations.
- Administrator-confirmed stable GitHub release updates from the web cabinet, with integrity checks, persistent job status and repair rollback.
- Separate privileged maintenance service with validated requests and a protected audit log; the web service cannot gain privileges through executable launches.

## Install or update

The target is Linux with systemd and Python 3.11+: Raspberry Pi OS, Debian, or Ubuntu 24.04/26.04. Receiver and operating-system compatibility must be checked on the target hardware.

### One command from a GitHub release

Run as root. The same command installs GNSS Caster on a fresh machine and updates an existing installation:

```sh
sudo bash -c 'bash <(curl -Ls https://raw.githubusercontent.com/stepm65/GNSS-Caster/main/install.sh)'
```

It downloads `gnss-caster-install.sh` from the latest published release, checks it against the `SHA256SUMS` published next to it and against the release version, then runs `install` on a fresh machine or `--repair` (the transactional update) on an existing one. A newer installed version is not replaced without `--allow-downgrade`. Other forms:

```sh
bash <(curl -Ls .../install.sh) v3.5.0          # a specific release
bash <(curl -Ls .../install.sh) -- --status     # run another installer mode with the latest release
bash <(curl -Ls .../install.sh) dev-latest      # installer from main, unverified: test stands only
```

Releases are published from Git tags; see [releases](UPDATES.md#выпуск-новой-версии). Installations from 3.3.0 on can also update from the web cabinet. Exception: 3.7.0 and 3.8.0 cannot, because of a bug fixed in 3.9.0; run the command above once.

### From a clone

```sh
git clone https://github.com/stepm65/GNSS-Caster.git
cd GNSS-Caster
bash ./gnss-caster-install.sh --version
bash ./gnss-caster-install.sh --help
```

Since 3.2.0 the installer has the permanent name `gnss-caster-install.sh`.
The previous `gnss-caster-install-3.0.1.sh` name was historical and no longer matched the release inside it. Update saved download links or commands that use that name; `--version` reports the actual release.

For a new installation:

```sh
sudo bash ./gnss-caster-install.sh install
```

For an existing installation, first make a current backup and schedule downtime outside field work, then use:

```sh
sudo bash ./gnss-caster-install.sh --repair
```

Maintenance stops the caster while it runs. Review the [repair validation plan](REPAIR_TEST_PLAN.md) before updating an operational installation. The installer already contains the built web files; Node.js and a CDN connection are not required on the Raspberry Pi.

After installing 3.3.0 or later, use **System settings → Updates** to check published stable releases and confirm an upgrade. Older installations need the manual bootstrap above once. Updates require downtime, no connected rovers, the administrator password and the word `UPDATE`. See [update and release instructions](UPDATES.md), including failure recovery and the trust boundary.

## Languages

Click **RU** or **EN** in the header or on the sign-in page. The browser remembers this choice; switching languages keeps unsaved form values. Dates, numbers and Material UI controls follow the selected language.

The Telegram bot has an independent setting: **System settings → Notifications → Telegram bot language** (in Russian: **Системные настройки → Уведомления → Язык Telegram-бота**). Save notifications to apply it to subsequent bot replies, alerts and backup messages without restarting the service. Existing installations default to English. Command names such as `/status`, receiver commands, identifiers and raw technical logs remain unchanged.

## Telegram bot

Send `/start` to the bot from the administrator chat. One message shows the readiness, stations, rovers, warnings and changes in place; buttons open the rovers (recording of points, pole height), the server, the choice of messages and quiet hours. Urgent messages come during the quiet hours too. In a group any member may look, but only administrators of the group may change anything. With **Field crew in the notification chat** on, everyone in that chat may also begin objects (the big **New object** button at the bottom of the chat, then a name; or `/new House 12`), name points and lines and download files. Points, coordinates and files (TXT, DXF, CSV, KML) are hidden until **System settings → Notifications → Points and coordinates in the bot** is on: they pass through the servers of Telegram.

The caster also watches its own power (Raspberry Pi) and Wi-Fi and warns in Telegram, on the overview page and in the journal.

## Local development

The installer is currently the source for the embedded Python application and Linux service scripts. The React source is in `frontend/`. Always rebuild and embed web changes before committing the installer:

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm run build
cd ..
python tools/embed_frontend.py
```

The release helper has its own source in `runtime/release_update.py`; after edits run `python tools/embed_release_updater.py`. The recovery journal is in `runtime/recovery.py`, embedded with `python tools/embed_recovery.py`. The maintenance broker/client are in `runtime/maintenance_broker.py` and `runtime/maintenance_client.py`, embedded with `python tools/embed_maintenance.py`. Backup format/compatibility logic, outside storage and the certificate client are in `runtime/backup_format.py`, `runtime/backup_remote.py` and `runtime/certificate.py`, embedded with `python tools/embed_backup_format.py`. Commit the source and generated installer together; each tool supports `--check`.

Use Node.js 22.12+ and pnpm 11.25.0. See the [frontend guide](frontend/README.md) for local preview and browser tests. The preview uses sample data and rejects writes; it does not connect to an operational caster.

Run the server and installer checks with Python and Bash available:

```sh
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
bash -n gnss-caster-install.sh
```

GitHub Actions runs the Python tests, builds and packages the frontend, and runs API and browser tests. These checks do not replace validation with Linux services, Bluetooth hardware or a live rover.

## Working in this repository

`main` contains reviewed changes. Use a short-lived branch and a pull request for subsequent work, include relevant tests and update [CHANGES.md](CHANGES.md). Operational deployments are separate actions; pushing to GitHub does not update the Raspberry Pi. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

- [Change history](CHANGES.md)
- [Product review and development priorities](PRODUCT_REVIEW.md)
- [Remaining engineering work beyond testing — 20 October 2026](ROADMAP.md)
- [Implementation progress](IMPLEMENTATION.md)
- [Telegram event delivery and queue limits](NOTIFICATIONS.md)
- [Maintenance privilege boundary and data restoration](PRIVILEGES.md)
- [Web updates and release publication](UPDATES.md)
- [Version 3.3.0 validation](validation/audit/REPORT.md)
- [Frontend source, build and preview](frontend/README.md)
- [Dependency policy](DEPENDENCIES.md)
- [Repair validation plan](REPAIR_TEST_PLAN.md)
- [Version 3.2.0 validation](validation/ui/REPORT.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## License

The existing source notice is preserved: Copyright (c) 2026 rslpro. All rights reserved. The project is proprietary and is not licensed for redistribution. Public repository access does not change that license. Third-party components retain their own licenses, reproduced in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
