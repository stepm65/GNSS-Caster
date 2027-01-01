# Backup compatibility and restoration

Source version 3.4.1 adds an administrator-only inspection before web restoration. Upload a `.tar.gz` or `.tar.gz.enc` file under **Backups & restore**, or select an existing copy. Encrypted copies need the passphrase used when they were created; leaving it blank uses the currently stored passphrase.

Inspection displays the recorded application version and creation date, database schema, component sizes, and counts of accounts, bases, rovers, mountpoints, site points and saved settings where present. It does not show passwords or setting values. The dialog explains which components change. A compatible archive requires the literal confirmation word `RESTORE`; legacy copies also require acknowledgement of their limitations. Inspection itself does not stop the caster or replace production files.

## What restoration changes

| Component | Web restoration |
| --- | --- |
| `db.sqlite` | Replaces accounts, password hashes, receivers, rovers, history and saved settings with the backup state |
| `config.yaml` | Restores the archived server configuration |
| `config.py` | Keeps the installed Python configuration |
| `app.tar.gz` | Keeps the installed application; archived code is never imported or installed by this path |

Restoration stops correction streams and restarts the service. Finish field work first. Accounts and access settings return to the backup date, so current sessions may end and older login credentials may be needed. Existing maintenance locks, rover checks, rollback snapshot and health checks still apply. Inspection is not a substitute for a tested recovery procedure on the target operating system.

## Format and compatibility policy

New backups include `manifest.json` with format `gnss-caster-backup`, format version **2**, creation time as Unix seconds, application version, data contract **1**, minimum restore version **3.4.1**, schema migration **8**, a schema fingerprint, and the size/SHA-256 of every data/code component. `manifest.txt` is retained for existing local tooling.

The validator checks actual SQLite integrity and schema, not just manifest claims. It compares table definitions, columns, constraints/indexes and foreign keys with the current installation. Both databases must have the supported contiguous migration history. The configured database path must remain `/opt/gnss-caster/instance/db.sqlite`. Newer application versions, unsupported contracts, altered component hashes, unsupported database objects and differing schemas cannot be applied through the web.

This is deliberately conservative: equivalent schemas with different SQL definitions may be rejected. Automatic conversion between schemas, compatibility adapters and a migration matrix are separate R12 work. Updating the schema requires explicitly updating the backup contract and its tests; changing only a recorded version is insufficient.

Older archives without JSON remain inspectable through `manifest.txt`. Database and application checksums are mandatory. Missing checksums for legacy configuration files produce a warning; the original integrity of those files cannot be confirmed. No application version, contract or trustworthy creation date is inferred from the filename. Legacy copies still need the same actual schema as the current installation. Very old or otherwise different schemas need a separate migration procedure and are blocked.

The local root-only full-restore command retains the older checksum policy and can replace application code. It is not exposed through the maintenance socket and does not receive the web data-compatibility guarantee. It requires independent administrator judgment about the archive and installed version.

## Encryption

Since 3.7.0 an encrypted archive starts with a 64-byte header (`GNSS-CASTER-ENC2`, salt, HMAC-SHA256) followed by AES-256-CBC data. The HMAC is checked before anything is decrypted, so a damaged or altered file is refused. Archives made earlier still open; the preview says that changes to them cannot be detected. Versions before 3.7.0 cannot open the new archives. To open one without GNSS Caster:

```sh
tail -c +65 backup_….tar.gz.enc | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -out backup.tar.gz
```

This command does not check the HMAC.

## Outside storage

Each new encrypted archive can also be sent to S3-compatible storage, an SFTP server or a WebDAV folder (**System settings → Backup policy**). Plain archives never leave the caster. Settings are saved only after a real write, listing and removal of a small test file; the size of every sent copy is compared. A failed transfer is retried twice (30 and 120 seconds), does not spoil the local backup, and is reported in the cabinet and in Telegram. During an update, when the service is stopped, there is one attempt of at most two minutes.

The caster removes only the copies it has sent itself, so several casters may share a folder. The SFTP server key is remembered at the first test and must not change afterwards. Credentials are kept in the main database and therefore also inside encrypted backups; give them access to this folder only. If the caster is lost, take an archive from the storage by hand and restore it as a file from the computer: the encryption passphrase is needed, so keep it separately.

## Validation and limits

The server inspects a private frozen copy in a separate process. Archive extraction accepts only regular files/directories, fixed backup components and one root; it rejects links, traversal, duplicate paths, sparse files and files used as directories. Archived Python is treated as bytes. SQLite is read-only with trusted schema disabled. Configuration and metadata sizes are bounded.

- Web upload: 128 MiB; inspection/frozen input: 256 MiB.
- Each outer/application archive: at most 2 GiB expanded and 100,000 entries; temporary space is checked before extraction. These are per-layer limits, not a hard filesystem quota.
- Manifest: 64 KiB; each configuration file: 1 MiB.
- Linux inspection process: 384 MiB address space, 180-second CPU limit with a 190-second hard limit. Archive and SQLite operations have additional deadlines; web inspection has a 240-second overall process deadline and at most two concurrent inspectors per web process. Dedicated nginx locations allow up to 300 seconds for preview/restore/verification; ordinary API timeouts are unchanged.

The browser sends the inspected archive SHA-256 with confirmation. The server re-inspects and rejects changes, then always passes its verified digest to the root job. The root job freezes and hashes the original encrypted/plain file again, validates compatibility under the maintenance lock, and only then enters the service-stop path. Existing API clients without the optional browser digest still receive server/root validation. The existing `/verify` API remains a readability check; `/preview` is the administrator-only compatibility API. Authentication, roles and CSRF remain enforced.

SHA-256 detects changes but does not authenticate the creator: an attacker can edit the data and recompute an unsigned manifest. Restore only trusted copies. Existing AES-CBC/PBKDF2 encryption remains supported; authenticated encryption and key handling improvements are separate R10 work. Neither preview nor an archive checksum proves semantic correctness of receiver settings.

## Development and verification

The shared validator lives in `runtime/backup_format.py`. Run `python tools/embed_backup_format.py` after edits and commit the generated installer together with the module. Root scripts use a root-owned copy; the web uses a separately installed readable copy. Both copies are included in installer rollback. CI checks source/embedded consistency.

Tests use temporary SQLite databases and plain/encrypted archives, actual parser/CLI calls, isolated shell gates, mocked web requests and browser fixtures. They check incompatible versions/schemas, tampering, legacy limitations, mandatory root validation, confirmation and changed-file rejection. They do not establish operational recovery on Raspberry Pi, physical Bluetooth behavior or resilience to a power failure. Deployment and hardware validation require a separate maintenance window.

## Rover points

Since 3.16 an archive also holds `rover_points.sqlite`: points, tracks and recording settings of the rovers (System settings, backup rules, `backup_rover_points`). A restore merges it: a point is known by the name of the rover and the second it began, missing points are added, points on the caster are never replaced or removed. Objects travel with their points and drawn lines: an object is known by the second it began, and an archive made before 3.17 has its points sorted into objects again. Recording settings follow the archive. Archives without this file restore as before and leave the points alone.

Since 3.28 it also holds `targets.sqlite` (lists of points to set out) and `drawings.sqlite` (old plans, while their compressed size is at most 90 MB). A restore adds those whose name is not on the caster. With an equal name the one on the caster stays; the preview counts equal names with other content.

## What goes where

| Data | Copy on the caster | Telegram | Outside storage |
| --- | --- | --- | --- |
| Settings, accounts, receivers, rovers (`db.sqlite`) | yes | only inside an encrypted copy | only inside an encrypted copy |
| Points, tracks, objects, lists to set out, old plans | yes, unless switched off | only inside an encrypted copy | only inside an encrypted copy |
| Photos of points | no | no | separate encrypted parcels, `photos_….sqlite.enc` |

Since 3.29 an archive that is not encrypted is never uploaded to Telegram, whatever the other settings are: the bot only tells that the copy is ready. An archive above the limit of Telegram bots is not uploaded either. If the encryption setting cannot be read, nothing leaves the caster and the error is told.

## Photos of points

Photos are kept in `photos.sqlite` on the caster (up to 1 GB). When outside storage is set up and encryption is on, new ones are sent there within half an hour. Each photo remembers which storage has it. Deleting a photo on the caster does not delete it from the storage, and a later return brings it back.

To move to a new caster:

1. Restore the backup, so that the points are there.
2. Set up the same outside storage and the encryption passphrase.
3. Press “Bring photos back to the caster”. If the passphrase was changed in the past, type the old one too and repeat for each older passphrase.

A photo finds its point by the name of the rover and the second the point began, as points themselves do in a restore. Photos without a point are kept and counted; they appear at the point once it is restored. Parcels made by 3.28 do not name the rover and find their point by its old number, so restore them onto a caster with the points of the same backup.
