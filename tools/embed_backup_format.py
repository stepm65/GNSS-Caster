"""Embed the archive, outside storage and certificate modules.

Root scripts run the private copies in $BASE; the unprivileged web application
imports world-readable copies of the same files from $APP.
"""
import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
START = '# BEGIN GENERATED BACKUP FORMAT\n'
END = '# END GENERATED BACKUP FORMAT\n'
MODULES = (('backup_format', 'PY_BACKUP_FORMAT'), ('backup_remote', 'PY_BACKUP_REMOTE'), ('certificate', 'PY_CERTIFICATE'))
parts = []
for module, marker in MODULES:
    source = (ROOT / f'runtime/{module}.py').read_text(encoding='utf-8')
    assert f'\n{marker}\n' not in source
    installed = module.replace('_', '-') + '.py'
    parts.append(f'''    format_temp=$(mktemp "$BASE/.backup-format-XXXXXX") || return 1
    cat > "$format_temp" << '{marker}' || return 1
{source}
{marker}
    chown root:root "$format_temp" || return 1
    chmod 700 "$format_temp" || return 1
    mv -f "$format_temp" "$BASE/{installed}" || return 1
    install -o root -g root -m 644 "$BASE/{installed}" "$APP/{module}.py" || return 1
''')
block = START + 'write_backup_format() {\n    local format_temp\n' + ''.join(parts) + '}\n' + END
path = ROOT / 'gnss-caster-install.sh'
original = path.read_text(encoding='utf-8')
if START in original:
    before, tail = original.split(START, 1)
    _, after = tail.split(END, 1)
    updated = before + block + after
else:
    updated = original.replace('write_privileged_helper() {\n', block + '\nwrite_privileged_helper() {\n', 1)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check', action='store_true')
args = parser.parse_args()
if args.check:
    if original != updated:
        raise SystemExit('Embedded backup modules differ; run tools/embed_backup_format.py')
    print('Committed backup and certificate modules match their sources')
else:
    path.write_text(updated, encoding='utf-8', newline='\n')
    print('Embedded backup and certificate modules')
