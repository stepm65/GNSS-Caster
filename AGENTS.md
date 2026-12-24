# Repository instructions

- Canonical remote: https://github.com/stepm65/GNSS-Caster.git.
- Keep subsequent development in Git branches and pull requests. Preserve unrelated local changes and never force-push shared history.
- The current source of the backend and Linux scripts is the embedded code in `gnss-caster-install.sh`. Web source lives in `frontend/`; build it and run `tools/embed_frontend.py` whenever it changes.
- The release updater is maintained in `runtime/release_update.py`; run `tools/embed_release_updater.py` after changing it. Do not edit its generated installer block directly.
- `runtime/release_verify.py` checks release signatures on stations and is embedded by the same tool. It is shared with amneziawg31-installer; update both when Sigstore changes its keys.
- Automatic page refreshes must go through `useResource`, which marks them so that they do not keep a session alive.
- The root-only recovery journal is maintained in `runtime/recovery.py`; run `tools/embed_recovery.py` after changing it. Keep its generated installer block consistent.
- The maintenance broker and client are maintained in `runtime/maintenance_broker.py` and `runtime/maintenance_client.py`; run `tools/embed_maintenance.py` after changing them or their generated units.
- Backup format and compatibility checks are maintained in `runtime/backup_format.py`; run `tools/embed_backup_format.py` after changing it.
- Maintain English and Russian web translations; keep the Telegram language independent of the browser language. Preserve authentication, roles, CSRF and existing API behavior.
- Merging a raised `CASTER_VERSION` into `main` publishes a release to all stations automatically (`.github/workflows/auto-release.yml`): merge such a pull request only when the owner asks. It tags the commit and starts the release (`.github/workflows/release.yml`, `tools/publish_release.py`); `install.sh` installs or updates from the latest release. Never replace files of a published release; release fixes under a new version.
- Run relevant tests and update `CHANGES.md`. Report local/mocked verification separately from hardware verification.
- Publishing code does not authorize deployment, service restarts, Bluetooth scans or monitoring. Only operate a live caster when the current task authorizes it, considering ongoing field work.
- Do not commit credentials, runtime databases, backup archives or private field logs. Do not remove local-only records to tidy the checkout.
- Preserve the existing proprietary license; do not relicense the project without an explicit request.
