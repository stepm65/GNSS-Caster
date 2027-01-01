"""Backup metadata and conservative data-restore compatibility. Stdlib only.

Never imports archived or installed application code. CLI inspection is isolated
from Flask and bounded on Linux; hashes are integrity checks, not signatures.
"""
import argparse
from contextlib import closing
import hashlib
import hmac
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tarfile
import tempfile
import time

FORMAT = 'gnss-caster-backup'
FORMAT_VERSION = 2
# Encrypted archive: magic, 16-byte salt, HMAC-SHA256 (64 bytes in all), then the
# output of `openssl enc`. Without this program it opens with
#   tail -c +65 FILE | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -out backup.tar.gz
# The HMAC is checked first: a damaged or altered file is never decrypted.
SEALED_MAGIC = b'GNSS-CASTER-ENC2'
SEALED_HEADER = 64
MAC_ITERATIONS = 200000
DATA_CONTRACT = 1
MIN_RESTORE = '3.4.1'
SCHEMA_VERSION = 8
MAX_ARCHIVE = 256 * 1024 ** 2
MAX_EXPANDED = 2 * 1024 ** 3
POINTS = 'rover_points.sqlite'   # measured by the rovers; absent before 3.16
# Lists of points to set out and old plans; absent before 3.28. Each file has a
# table of things that have a name, and a table of their parts.
EXTRAS = {
    'targets.sqlite': {
        'label': 'Targets', 'whole': 'list', 'part': 'target', 'link': 'list_id', 'limit': 200,
        'columns': {'list': {'id': int, 'name': str, 'system': str, 'loaded': int},
                    'target': {'id': int, 'list_id': int, 'name': str, 'x': float, 'y': float, 'h': (float, None)}},
        'schema': ('''CREATE TABLE IF NOT EXISTS list (
                            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, system TEXT NOT NULL, loaded INTEGER NOT NULL)''',
                   '''CREATE TABLE IF NOT EXISTS target (
                            id INTEGER PRIMARY KEY AUTOINCREMENT, list_id INTEGER NOT NULL, name TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, h REAL)''',
                   'CREATE INDEX IF NOT EXISTS target_list ON target(list_id)')},
    'drawings.sqlite': {
        'label': 'Old Plans', 'whole': 'drawing', 'part': 'part', 'link': 'drawing_id', 'limit': 16_000_000,
        'columns': {'drawing': {'id': int, 'name': str, 'layers': str, 'system': str, 'x': float, 'y': float,
                                'x0': (int, None), 'x1': (int, None), 'y0': (int, None), 'y1': (int, None), 'points': int, 'loaded': int, 'done': int},
                    'part': {'id': int, 'drawing_id': int, 'body': str}},
        'schema': ('''CREATE TABLE IF NOT EXISTS drawing (
                            id INTEGER PRIMARY KEY, name TEXT NOT NULL, layers TEXT NOT NULL, system TEXT NOT NULL DEFAULT '',
                            x REAL NOT NULL, y REAL NOT NULL, x0 INTEGER, x1 INTEGER, y0 INTEGER, y1 INTEGER,
                            points INTEGER NOT NULL DEFAULT 0, loaded INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0)''',
                   'CREATE TABLE IF NOT EXISTS part (id INTEGER PRIMARY KEY, drawing_id INTEGER NOT NULL, body TEXT NOT NULL)',
                   'CREATE INDEX IF NOT EXISTS part_drawing ON part(drawing_id)')},
}
FILES = {'db.sqlite', 'config.yaml', 'config.py', 'app.tar.gz', POINTS, *EXTRAS}
PAYLOAD = FILES | {'manifest.txt', 'manifest.json'}
LABELS = {'db.sqlite': 'Database', 'config.yaml': 'Config',
          'config.py': 'Python Config', 'app.tar.gz': 'App Archive', POINTS: 'Rover Points',
          **{name: item['label'] for name, item in EXTRAS.items()}}
# The tables of app/ntrip/points.py. Columns that a version added later stand
# last in 'point' and may be missing in an older file.
POINT_TABLES = {
    'point': ('id', 'rover_id', 'rover', 'base_id', 'name', 'code', 'started', 'ended', 'lat', 'lon', 'alt', 'geoid', 'pole',
              'readings', 'spread', 'satellites', 'hdop', 'age', 'spread_h', 'survey_id', 'kind', 'note'),
    'track': ('rover_id', 'ts', 'lat', 'lon', 'alt', 'quality'),
    'recording': ('rover_id', 'record', 'track', 'hold', 'spread', 'pole', 'apart'),
    'survey': ('id', 'started', 'name', 'lines', 'manual', 'rover_id', 'code'),
}
MAX_LINES = 2_000_000       # characters: the caster keeps the drawn lines of one object below a half of it
POINT_LATER = {'spread_h', 'survey_id', 'apart', 'kind', 'note'}
POINT_LATER_TABLES = {'survey'}     # since 3.17
POINT_TEXT = {'rover', 'name', 'code', 'lines', 'kind', 'note'}
POINT_EMPTY = {'base_id', 'satellites', 'hdop', 'age', 'spread_h', 'survey_id', 'kind', 'note'}
POINT_SCHEMA = (
    '''CREATE TABLE IF NOT EXISTS point (
        id INTEGER PRIMARY KEY, rover_id INTEGER NOT NULL, rover TEXT NOT NULL, base_id INTEGER,
        name TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', started INTEGER NOT NULL, ended INTEGER NOT NULL,
        lat REAL NOT NULL, lon REAL NOT NULL, alt REAL NOT NULL, geoid REAL NOT NULL, pole REAL NOT NULL,
        readings INTEGER NOT NULL, spread REAL NOT NULL, satellites INTEGER, hdop REAL, age REAL, spread_h REAL,
        survey_id INTEGER, kind TEXT, note TEXT)''',
    'CREATE INDEX IF NOT EXISTS point_started ON point(started)',
    '''CREATE TABLE IF NOT EXISTS track (
        rover_id INTEGER NOT NULL, ts INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
        alt REAL NOT NULL, quality INTEGER NOT NULL)''',
    'CREATE INDEX IF NOT EXISTS track_rover ON track(rover_id, ts)',
    '''CREATE TABLE IF NOT EXISTS recording (
        rover_id INTEGER PRIMARY KEY, record INTEGER NOT NULL, track INTEGER NOT NULL,
        hold REAL NOT NULL, spread REAL NOT NULL, pole REAL NOT NULL, apart REAL NOT NULL DEFAULT 50)''',
    '''CREATE TABLE IF NOT EXISTS survey (
        id INTEGER PRIMARY KEY, started INTEGER NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '',
        lines TEXT NOT NULL DEFAULT '{}', manual INTEGER NOT NULL DEFAULT 0, rover_id INTEGER NOT NULL DEFAULT 0,
        code TEXT NOT NULL DEFAULT '')''',
)
POINT_COLUMNS = (('point', 'spread_h', 'REAL'), ('point', 'survey_id', 'INTEGER'), ('point', 'kind', 'TEXT'), ('point', 'note', 'TEXT'),
                 ('recording', 'apart', 'REAL NOT NULL DEFAULT 50'))


class BackupError(ValueError):
    pass


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}', value):
        raise BackupError('Backup version is invalid')
    return tuple(map(int, value.split('.')))


def installed_version(path):
    match = re.search(r'^__version__ = [\'"]([0-9.]+)[\'"]$', Path(path).read_text(encoding='utf-8'), re.M)
    if not match:
        raise BackupError('Installed version could not be read')
    version(match[1])
    return match[1]


def regular_file(path):
    info = Path(path).lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise BackupError('Backup component must be a regular file without links')
    return info


def digest(path):
    regular_file(path)
    result = hashlib.sha256()
    with open(path, 'rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def safe_extract(archive_path, destination, kind):
    if kind not in ('backup', 'app'):
        raise BackupError('Unknown archive kind')
    destination = Path(destination)
    if destination.exists():
        raise BackupError('Extraction destination must not exist')
    deadline = time.monotonic() + 120
    with tarfile.open(archive_path, 'r:gz') as archive:
        entries, names, roots = [], set(), set()
        total_size = 0
        for member in archive:
            raw = member.name
            if not raw or len(raw) > 512 or raw.startswith('/') or '\\' in raw or any(ord(c) < 32 for c in raw):
                raise BackupError('Unsafe archive path')
            if '..' in raw.split('/'):
                raise BackupError('Parent traversal in archive')
            parts = PurePosixPath(raw).parts
            normalized = str(PurePosixPath(raw))
            if not parts or normalized in names:
                raise BackupError('Empty or duplicate archive path')
            if not (member.isdir() or member.isreg()) or member.issparse():
                raise BackupError('Only regular files and directories may be restored')
            if kind == 'app':
                if parts[0] != 'app' or (len(parts) == 1 and not member.isdir()):
                    raise BackupError('Application archive must contain only app/')
            else:
                if not parts[0].startswith('backup_'):
                    raise BackupError('Unexpected backup root')
                if len(parts) == 1:
                    if not member.isdir():
                        raise BackupError('Backup root must be a directory')
                elif len(parts) != 2 or parts[1] not in PAYLOAD or not member.isreg():
                    raise BackupError('Unexpected backup component')
                if len(parts) == 2 and parts[1] in ('manifest.json', 'manifest.txt') and member.size > 65536:
                    raise BackupError('Backup manifest is too large')
                if len(parts) == 2 and parts[1] in ('config.yaml', 'config.py') and member.size > 1024 * 1024:
                    raise BackupError('Backup configuration is too large')
            roots.add(parts[0]); names.add(normalized)
            total_size += member.size
            if member.size < 0 or total_size > MAX_EXPANDED or len(entries) >= 100000 or time.monotonic() > deadline:
                raise BackupError('Archive exceeds restore size or file-count limit')
            entries.append((member, parts))
        if len(roots) != 1:
            raise BackupError('Archive must contain exactly one root directory')
        file_names = {str(PurePosixPath(*parts)) for member, parts in entries if member.isreg()}
        for _, parts in entries:
            if any(str(PurePosixPath(*parts[:i])) in file_names for i in range(1, len(parts))):
                raise BackupError('File used as an archive directory')
        if kind == 'backup' and next(iter(roots)) + '/app.tar.gz' not in file_names:
            raise BackupError('Backup is missing app.tar.gz')
        if shutil.disk_usage(destination.parent).free < total_size + 64 * 1024 ** 2:
            raise BackupError('Not enough free space to inspect the backup')
        destination.mkdir(mode=0o700)
        for member, parts in entries:
            target = destination.joinpath(*parts)
            if member.isdir():
                target.mkdir(mode=0o700, parents=True, exist_ok=True)
            else:
                target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                with archive.extractfile(member) as source, target.open('xb') as output:
                    os.chmod(target, 0o600)
                    while block := source.read(65536):
                        if time.monotonic() > deadline:
                            raise BackupError('Backup inspection timed out')
                        output.write(block)


def database_info(path, *, check=True):
    regular_file(path)
    uri = Path(path).resolve().as_uri() + '?mode=ro'
    with closing(sqlite3.connect(uri, uri=True, timeout=5)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        deadline = time.monotonic() + 30
        db.set_progress_handler(lambda: int(time.monotonic() > deadline), 10000)
        db.execute('BEGIN')
        objects = db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
        if len(objects) > 256 or any(row[0] not in ('table', 'index') or 'VIRTUAL TABLE' in str(row[3]).upper() for row in objects):
            raise BackupError('Backup database contains unsupported schema objects')
        tables = {}
        quote = lambda name: '"' + name.replace('"', '""') + '"'
        for kind, name, _, definition in objects:
            if kind != 'table':
                continue
            if not re.fullmatch(r'[a-z_][a-z_0-9]{0,127}', name):
                raise BackupError('Backup database contains unsupported table names')
            columns = db.execute('PRAGMA table_xinfo(' + quote(name) + ')').fetchall()
            indexes = []
            for index in db.execute('PRAGMA index_list(' + quote(name) + ')'):
                # Include implicit UNIQUE/PK indexes as well as named indexes.
                indexes.append([index[2], index[3], index[4],
                                db.execute('PRAGMA index_xinfo(' + quote(index[1]) + ')').fetchall()])
            tables[name] = {'definition': definition.strip(),
                            'columns': sorted([list(row[1:]) for row in columns]),
                            'indexes': sorted(indexes, key=lambda item: json.dumps(item)),
                            'foreign_keys': sorted(db.execute('PRAGMA foreign_key_list(' + quote(name) + ')').fetchall())}
        if not {'admin', 'base_station', 'rover', 'system_setting'} <= tables.keys():
            raise BackupError('Backup database is missing required tables')
        if check and db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise BackupError('Backup database integrity check failed')
        migrations = []
        if 'schema_migration' in tables:
            migrations = [row[0] for row in db.execute('SELECT version FROM schema_migration ORDER BY version LIMIT 100')]
        if migrations and (any(type(v) is not int or not 1 <= v <= 100 for v in migrations) or migrations != list(range(1, max(migrations) + 1))):
            raise BackupError('Backup migration history is invalid')
        shape = {'tables': tables, 'indexes': [(row[1], row[2], str(row[3]).strip()) for row in objects if row[0] == 'index']}
        schema_hash = hashlib.sha256(json.dumps(shape, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
        counts = {name: db.execute('SELECT COUNT(*) FROM ' + quote(name)).fetchone()[0]
                  for name in ('admin', 'base_station', 'rover', 'mount_point', 'site_point', 'system_setting') if name in tables}
        return {'migration': max(migrations, default=0), 'schema_sha256': schema_hash, 'counts': counts}


def open_points(path):
    """Read-only, after making sure that it is the file it should be."""
    regular_file(path)
    db = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    try:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        deadline = time.monotonic() + 60
        db.set_progress_handler(lambda: int(time.monotonic() > deadline), 10000)
        db.execute('BEGIN')
        objects = db.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall()
        if any(kind not in ('table', 'index') or 'VIRTUAL TABLE' in str(sql).upper() for kind, _, sql in objects):
            raise BackupError('The file of rover points has unsupported objects')
        tables = {name for kind, name, _ in objects if kind == 'table'}
        if tables | POINT_LATER_TABLES != POINT_TABLES.keys():
            raise BackupError('The file of rover points has unsupported tables')
        for table in tables:
            wanted = POINT_TABLES[table]
            columns = {row[1] for row in db.execute(f'PRAGMA table_xinfo({table})')}
            if columns - set(wanted) or set(wanted) - columns - POINT_LATER:
                raise BackupError('The file of rover points has unsupported columns')
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise BackupError('The file of rover points is damaged')
        return db
    except BaseException:
        db.close()
        raise


def point_rows(db, table):
    """Rows as dictionaries, each value of the kind that the caster writes."""
    columns = [row[1] for row in db.execute(f'PRAGMA table_xinfo({table})')]
    if not columns:
        return      # an earlier version did not have this table
    for row in db.execute(f'SELECT {",".join(columns)} FROM {table} ORDER BY rowid'):
        item = dict(zip(columns, row))
        for key, value in item.items():
            if value is None and key in POINT_EMPTY:
                continue
            if key in POINT_TEXT:
                good = isinstance(value, str) and len(value) <= (MAX_LINES if key == 'lines' else 200)
            else:
                good = type(value) in (int, float) and abs(value) < 1e12
            if not good:
                raise BackupError('The file of rover points has wrong values')
        yield {**dict.fromkeys(POINT_TABLES[table]), **({'apart': 50.0} if table == 'recording' else {}), **item}


def points_info(source, target):
    """What the archive holds and how much of it this caster does not have."""
    with closing(open_points(source)) as db:
        tracks = db.execute('SELECT COUNT(*) FROM track').fetchone()[0]
        keys = {(row['rover'], row['started']) for row in point_rows(db, 'point')}
        for table in ('track', 'recording', 'survey'):
            for _ in point_rows(db, table):
                pass
        total = db.execute('SELECT COUNT(*) FROM point').fetchone()[0]
    if not Path(target).exists():
        return {'total': total, 'new': len(keys), 'tracks': tracks}
    with closing(sqlite3.connect(Path(target).resolve().as_uri() + '?mode=ro', uri=True, timeout=5)) as db:
        try:
            keys -= set(db.execute('SELECT rover, started FROM point'))
        except sqlite3.DatabaseError as error:
            # Empty, or damaged: then the restore sets it aside and adds all.
            if isinstance(error, sqlite3.OperationalError) and 'no such table' not in str(error):
                raise
    return {'total': total, 'new': len(keys), 'tracks': tracks}


def merge_points(source, target):
    """Add what this caster does not have. Its own points stay as they are:
    they may be newer, renamed or averaged longer than in the archive.

    A rover cannot begin two points in one second, so its name and the
    beginning tell a point. The settings of recording follow the archive, as
    all other settings do. The caster must be stopped.
    """
    with closing(open_points(source)) as old, closing(sqlite3.connect(target, timeout=5)) as db:
        with db:
            db.execute('BEGIN IMMEDIATE')
            for statement in POINT_SCHEMA:
                db.execute(statement)
            for table, column, kind in POINT_COLUMNS:
                if column not in {row[1] for row in db.execute(f'PRAGMA table_xinfo({table})')}:
                    db.execute(f'ALTER TABLE {table} ADD COLUMN {column} {kind}')
            # An object is known by its beginning; its number here may be another.
            objects = {}
            for row in point_rows(old, 'survey'):
                number, find = row['id'], lambda: db.execute('SELECT id FROM survey WHERE started=?', (row['started'],)).fetchone()
                if not find():
                    insert_row(db, 'survey', {**row, 'id': None})
                objects[number] = find()[0]
            added = kept = 0
            for row in point_rows(old, 'point'):
                if db.execute('SELECT 1 FROM point WHERE started=? AND rover=?', (row['started'], row['rover'])).fetchone():
                    kept += 1
                    continue
                if db.execute('SELECT 1 FROM point WHERE id=?', (row['id'],)).fetchone():
                    row['id'] = None
                # Without an object the caster sorts it by place and time itself.
                row['survey_id'] = objects.get(row['survey_id'])
                insert_row(db, 'point', row)
                added += 1
            for row in point_rows(old, 'track'):
                if not db.execute('SELECT 1 FROM track WHERE rover_id=? AND ts=?', (row['rover_id'], row['ts'])).fetchone():
                    insert_row(db, 'track', row)
            db.execute('DELETE FROM recording')
            for row in point_rows(old, 'recording'):
                insert_row(db, 'recording', row)
        return {'added': added, 'kept': kept}


def insert_row(db, table, row):
    names = POINT_TABLES[table]
    db.execute(f'INSERT INTO {table}({",".join(names)}) VALUES ({",".join("?" * len(names))})', [row[name] for name in names])


def open_extra(path, name):
    """Read-only, after making sure that it is the file it should be."""
    regular_file(path)
    wanted = EXTRAS[name]['columns']
    db = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    try:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        deadline = time.monotonic() + 60
        db.set_progress_handler(lambda: int(time.monotonic() > deadline), 10000)
        db.execute('BEGIN')
        objects = db.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall()
        if any(kind not in ('table', 'index') or 'VIRTUAL TABLE' in str(sql).upper() for kind, _, sql in objects) \
                or {item for kind, item, _ in objects if kind == 'table'} != wanted.keys() \
                or any({row[1] for row in db.execute(f'PRAGMA table_xinfo({table})')} != columns.keys() for table, columns in wanted.items()):
            raise BackupError('A file of plans or of points to set out is not supported')
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise BackupError('A file of plans or of points to set out is damaged')
        return db
    except BaseException:
        db.close()
        raise


def extra_rows(db, name, table, link=None):
    columns, limit = EXTRAS[name]['columns'][table], EXTRAS[name]['limit']
    where = (f" WHERE {EXTRAS[name]['link']}=?", (link,)) if link is not None else ('', ())
    for row in db.execute(f'SELECT {",".join(columns)} FROM {table}{where[0]} ORDER BY id', where[1]):
        item = dict(zip(columns, row))
        for key, value in item.items():
            kind = columns[key]
            if value is None and isinstance(kind, tuple):
                continue
            kind = kind[0] if isinstance(kind, tuple) else kind
            good = isinstance(value, str) and len(value) <= (limit if key in ('body', 'layers') else 200) if kind is str \
                else type(value) is int or kind is float and type(value) is float and abs(value) < 1e12
            if not good:
                raise BackupError('A file of plans or of points to set out has wrong values')
        yield item


def extra_info(source, name, target):
    """How many plans or lists the archive has, how many of them are not here,
    and how many have the name of another one that is here and will stay."""
    whole, part, link = (EXTRAS[name][key] for key in ('whole', 'part', 'link'))

    def digest(rows):
        total = hashlib.sha256()
        for row in rows:
            total.update(json.dumps([value for key, value in row.items() if key not in ('id', link)]).encode())
        return total.digest()
    with closing(open_extra(source, name)) as db:
        names = {row['name']: digest(extra_rows(db, name, part, row['id'])) for row in list(extra_rows(db, name, whole)) if row.get('done', 1)}
    here = {}
    if Path(target).exists():
        with closing(sqlite3.connect(Path(target).resolve().as_uri() + '?mode=ro', uri=True, timeout=5)) as db:
            try:
                columns = list(EXTRAS[name]['columns'][part])
                for number, title in db.execute(f'SELECT id, name FROM {whole}').fetchall():
                    if title in names:
                        here[title] = digest(dict(zip(columns, row)) for row in db.execute(f'SELECT {",".join(columns)} FROM {part} WHERE {link}=? ORDER BY id', (number,)))
            except sqlite3.DatabaseError as error:
                if isinstance(error, sqlite3.OperationalError) and 'no such table' not in str(error):
                    raise
    return {'total': len(names), 'new': len(names.keys() - here.keys()), 'other': sum(names[title] != value for title, value in here.items())}


def merge_extra(source, target):
    """Add the plans and lists that this caster does not have; its own of the same name stay."""
    name = Path(source).name
    if name not in EXTRAS:
        raise BackupError('A file of plans or of points to set out is not supported')
    whole, part, link = (EXTRAS[name][key] for key in ('whole', 'part', 'link'))
    added = kept = 0
    with closing(open_extra(source, name)) as old, closing(sqlite3.connect(target, timeout=5)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        for statement in EXTRAS[name]['schema']:
            db.execute(statement)

        def insert(table, row):
            return db.execute(f'INSERT INTO {table}({",".join(row)}) VALUES ({",".join("?" * len(row))})', list(row.values())).lastrowid
        for row in extra_rows(old, name, whole):
            if not row.get('done', 1):
                continue        # a plan that was being loaded at that moment
            if db.execute(f'SELECT 1 FROM {whole} WHERE name=?', (row['name'],)).fetchone():
                kept += 1
                continue
            number = row['id']
            if db.execute(f'SELECT 1 FROM {whole} WHERE id=?', (number,)).fetchone():
                row['id'] = None
            row['id'] = insert(whole, row)
            for item in extra_rows(old, name, part, number):
                insert(part, {**item, 'id': None, link: row['id']})
            added += 1
    return {'added': added, 'kept': kept}


def unique_json(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise BackupError('Backup manifest has duplicate fields')
        result[key] = value
    return result


def create_manifest(payload, app_version):
    payload = Path(payload)
    version(app_version)
    if not {'db.sqlite', 'config.yaml', 'app.tar.gz'} <= {p.name for p in payload.iterdir()}:
        raise BackupError('Backup is missing required components')
    info = database_info(payload / 'db.sqlite')
    if info['migration'] != SCHEMA_VERSION:
        raise BackupError('Database schema is not supported by this backup version')
    if (payload / POINTS).exists():
        open_points(payload / POINTS).close()
    for name in EXTRAS:
        if (payload / name).exists():
            open_extra(payload / name, name).close()
    components = {name: {'size_bytes': regular_file(payload / name).st_size, 'sha256': digest(payload / name)}
                  for name in sorted(FILES) if (payload / name).exists()}
    manifest = {'format': FORMAT, 'format_version': FORMAT_VERSION, 'created_at': int(time.time()),
                'application_version': app_version,
                'restore': {'mode': 'data-only', 'data_contract': DATA_CONTRACT, 'minimum_version': MIN_RESTORE},
                'database': {k: info[k] for k in ('migration', 'schema_sha256')}, 'components': components}
    with (payload / 'manifest.json').open('x', encoding='utf-8') as output:
        json.dump(manifest, output, indent=2, sort_keys=True)
        output.flush(); os.fsync(output.fileno())
    return manifest


def inspect_payload(payload, target_database, app_version):
    payload = Path(payload)
    version(app_version)
    components = {name: {'size_bytes': regular_file(payload / name).st_size, 'sha256': digest(payload / name)}
                  for name in sorted(FILES) if (payload / name).exists()}
    if not {'db.sqlite', 'config.yaml', 'app.tar.gz'} <= components.keys():
        raise BackupError('Backup is missing required components')
    archived = database_info(payload / 'db.sqlite')
    current = database_info(target_database, check=False)
    warnings, reasons = [], []
    source_version, created_at = None, None
    legacy = not (payload / 'manifest.json').exists()
    if legacy:
        warnings.append('Legacy backup: application version and data contract are not recorded.')
        manifest = payload / 'manifest.txt'
        if not manifest.exists() or regular_file(manifest).st_size > 65536:
            raise BackupError('Backup manifest is missing or too large')
        text = manifest.read_text(encoding='utf-8')
        for name, item in components.items():
            expected = re.findall(r'^- ' + re.escape(LABELS[name]) + r' SHA256: ([0-9a-f]{64})$', text, re.M)
            if not expected and name in ('config.yaml', 'config.py'):
                warnings.append('Legacy settings have no checksum; their original integrity cannot be confirmed.')
                continue
            if len(expected) != 1 or expected[0] != item['sha256']:
                raise BackupError('Backup component checksum does not match')
    else:
        path = payload / 'manifest.json'
        if regular_file(path).st_size > 65536:
            raise BackupError('Backup manifest is too large')
        metadata = json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=unique_json)
        if not isinstance(metadata, dict) or metadata.get('format') != FORMAT or type(metadata.get('format_version')) is not int or metadata['format_version'] != FORMAT_VERSION:
            raise BackupError('Backup format version is not supported')
        source_version = metadata.get('application_version')
        source = version(source_version)
        policy = metadata.get('restore')
        if not isinstance(policy, dict) or policy.get('mode') != 'data-only' or type(policy.get('data_contract')) is not int or policy['data_contract'] != DATA_CONTRACT:
            reasons.append('This backup uses an unsupported data contract.')
        else:
            if version(policy.get('minimum_version')) > version(app_version):
                reasons.append('This backup requires a newer application version.')
        if source > version(app_version):
            reasons.append('This backup was created by a newer application version.')
        if metadata.get('components') != components:
            raise BackupError('Backup component sizes or checksums do not match')
        if metadata.get('database') != {k: archived[k] for k in ('migration', 'schema_sha256')}:
            raise BackupError('Backup schema does not match its manifest')
        created_at = metadata.get('created_at')
        if type(created_at) is not int or not 0 < created_at < 32503680000:
            raise BackupError('Backup creation time is invalid')
    if archived['migration'] != SCHEMA_VERSION or current['migration'] != SCHEMA_VERSION:
        reasons.append('The database schema needs a separate migration before restoration.')
    if archived['schema_sha256'] != current['schema_sha256']:
        reasons.append('The backup database structure differs from this installation.')
    # The installed Python configuration is retained; do not silently restore a
    # YAML file that points it at some other database.
    config = (payload / 'config.yaml').read_text(encoding='utf-8')
    paths = re.findall(r'^\s+path:\s*[\'\"]?([^\s\'\"#]+)[\'\"]?\s*(?:#.*)?$', config, re.M)
    if paths != ['/opt/gnss-caster/instance/db.sqlite']:
        reasons.append('The backup uses an unsupported database location.')
    return {'compatible': not reasons, 'legacy': legacy, 'format_version': 1 if legacy else FORMAT_VERSION,
            'source_version': source_version, 'installed_version': app_version, 'created_at': created_at,
            'schema_version': archived['migration'], 'installed_schema_version': current['migration'],
            'components': [{'name': name, 'size_bytes': item['size_bytes'],
                            'restored': name in ('db.sqlite', 'config.yaml', POINTS, *EXTRAS)} for name, item in components.items()],
            'points': points_info(payload / POINTS, Path(target_database).with_name(POINTS)) if POINTS in components else None,
            'extras': {name: extra_info(payload / name, name, Path(target_database).with_name(name)) for name in EXTRAS if name in components},
            'counts': archived['counts'], 'warnings': list(dict.fromkeys(warnings)), 'reasons': reasons,
            'restoration_mode': 'data-only'}


def freeze_archive(path, destination):
    path = Path(path)
    info = regular_file(path)
    if not 0 < info.st_size <= MAX_ARCHIVE:
        raise BackupError('Backup exceeds the 256 MiB inspection limit')
    if shutil.disk_usage(Path(destination).parent).free < info.st_size * 2 + 64 * 1024 ** 2:
        raise BackupError('Not enough free space to inspect the backup')
    checksum, total = hashlib.sha256(), 0
    descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
    with os.fdopen(descriptor, 'rb') as source, open(destination, 'xb') as output:
        if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
            raise BackupError('Backup must be a regular file')
        while block := source.read(65536):
            total += len(block)
            if total > MAX_ARCHIVE:
                raise BackupError('Backup exceeds the 256 MiB inspection limit')
            checksum.update(block); output.write(block)
    return checksum.hexdigest()


def check_passphrase(passphrase):
    if not passphrase:
        raise BackupError('Encrypted backup requires its passphrase for verification')
    if '\n' in passphrase or '\r' in passphrase or len(passphrase.encode()) > 4096:
        raise BackupError('Backup passphrase is invalid')


def openssl_cipher(passphrase, source, output, decrypt=False):
    return subprocess.run(['openssl', 'enc', '-d' if decrypt else '-e', '-aes-256-cbc', '-pbkdf2', '-iter', '200000',
                           '-out', str(output), '-pass', 'fd:%d' % passphrase], stdin=source,
                          capture_output=True, timeout=300, pass_fds=(passphrase,)).returncode


def run_cipher(passphrase, source, output, decrypt=False):
    reader, writer = os.pipe()
    try:
        os.write(writer, passphrase.encode() + b'\n')
        os.close(writer); writer = -1
        if openssl_cipher(reader, source, output, decrypt):
            raise BackupError('Encrypted backup could not be decrypted with the supplied/current passphrase'
                              if decrypt else 'Backup encryption failed')
    finally:
        os.close(reader)
        if writer >= 0:
            os.close(writer)


def seal(passphrase, salt, source):
    # A key of its own: the encryption key comes from another salt.
    key = hashlib.pbkdf2_hmac('sha256', passphrase.encode(), b'gnss-caster-mac' + salt, MAC_ITERATIONS)
    result = hmac.new(key, SEALED_MAGIC + salt, hashlib.sha256)
    while block := source.read(65536):
        result.update(block)
    return result.digest()


def encrypt_archive(path, destination, passphrase):
    check_passphrase(passphrase)
    destination = Path(destination)
    with tempfile.TemporaryDirectory(prefix='.gnss-encrypt-', dir=destination.parent) as folder:
        body, sealed = Path(folder) / 'body', Path(folder) / 'sealed'
        with open(path, 'rb') as source:
            run_cipher(passphrase, source, body)
        salt = os.urandom(16)
        with open(body, 'rb') as source:
            mac = seal(passphrase, salt, source)
        with open(body, 'rb') as source, open(sealed, 'xb') as output:
            os.fchmod(output.fileno(), 0o600)
            output.write(SEALED_MAGIC + salt + mac)
            shutil.copyfileobj(source, output)
            output.flush(); os.fsync(output.fileno())
        os.replace(sealed, destination)


def decrypt_archive(path, destination, passphrase):
    """Return False for an archive made before 3.7: it opens, but nothing proves it was not altered."""
    check_passphrase(passphrase)
    with open(path, 'rb') as source:
        header = source.read(SEALED_HEADER)
        sealed = header.startswith(SEALED_MAGIC)
        if sealed:
            salt, mac = header[16:32], header[32:]
            if len(mac) != 32 or not hmac.compare_digest(mac, seal(passphrase, salt, source)):
                raise BackupError('Wrong passphrase, or the encrypted backup was damaged or altered')
        elif not header.startswith(b'Salted__'):
            raise BackupError('The file does not have a supported backup format')
        # openssl reads the descriptor itself, so move the real file position.
        os.lseek(source.fileno(), SEALED_HEADER if sealed else 0, os.SEEK_SET)
        run_cipher(passphrase, source, destination, decrypt=True)
    return sealed


def preview_archive(path, target_database, app_version, passphrase=''):
    path = Path(path)
    with tempfile.TemporaryDirectory(prefix='gnss-backup-preview-') as folder:
        root = Path(folder)
        frozen = root / 'input.archive'
        checksum = freeze_archive(path, frozen)
        archive, sealed = frozen, True
        if str(path).endswith('.enc'):
            archive = root / 'decrypted.tar.gz'
            sealed = decrypt_archive(frozen, archive, passphrase)
        safe_extract(archive, root / 'payload', 'backup')
        payload = next((root / 'payload').iterdir())
        safe_extract(payload / 'app.tar.gz', root / 'application', 'app')
        result = inspect_payload(payload, target_database, app_version)
        result['archive_sha256'] = checksum
        if not sealed:
            result['warnings'].append('Encrypted before 3.7: changes made to this file by others cannot be detected.')
        return result


def main():
    if sys.platform.startswith('linux'):
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (384 * 1024 ** 2, 384 * 1024 ** 2))
        resource.setrlimit(resource.RLIMIT_CPU, (180, 190))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('manifest', 'preview', 'validate', 'extract', 'freeze', 'encrypt', 'decrypt', 'points', 'extra'))
    parser.add_argument('path')
    parser.add_argument('target')
    parser.add_argument('version_file', nargs='?')
    args = parser.parse_args()
    try:
        if args.action == 'freeze':
            print(freeze_archive(args.path, args.target))
            return
        if args.action == 'points':
            print(json.dumps(merge_points(args.path, args.target)))
            return
        if args.action == 'extra':
            print(json.dumps(merge_extra(args.path, args.target)))
            return
        if args.action in ('encrypt', 'decrypt'):
            secret = sys.stdin.read(4097)
            action = encrypt_archive if args.action == 'encrypt' else decrypt_archive
            action(args.path, args.target, secret)
            return
        if args.action == 'extract':
            safe_extract(args.path, args.target, args.version_file)
            return
        app_version = installed_version(args.target if args.action == 'manifest' else args.version_file)
        if args.action == 'manifest':
            result = create_manifest(args.path, app_version)
        elif args.action == 'preview':
            secret = sys.stdin.read(4097)
            if len(secret) > 4096:
                raise BackupError('Backup passphrase is invalid')
            result = preview_archive(args.path, args.target, app_version, secret)
        else:
            result = inspect_payload(args.path, args.target, app_version)
        print(json.dumps(result))
        if args.action == 'validate' and not result['compatible']:
            raise SystemExit(2)
    except (BackupError, OSError, ValueError, sqlite3.Error, tarfile.TarError, subprocess.TimeoutExpired, MemoryError) as exc:
        message = str(exc) if isinstance(exc, BackupError) else 'Backup inspection failed; the archive was not applied'
        print(json.dumps({'error': message}))
        raise SystemExit(1)


if __name__ == '__main__':
    main()
