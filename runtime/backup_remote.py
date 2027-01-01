"""Copies of encrypted backups in outside storage: S3, SFTP or WebDAV; stdlib only.

Used by backup.sh as root after every backup, and by the web cabinet to set the
storage up, to test it and to bring a copy back. Only archives that are already
encrypted ever leave the device.
"""
import base64
import datetime
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ElementTree

DATABASE = Path('/opt/gnss-caster/instance/db.sqlite')
BACKUPS = Path('/opt/gnss-caster/backups')
NAME = re.compile(r'backup_[A-Za-z0-9_.-]{1,180}\.tar\.gz\.enc')
AUTOMATIC = re.compile(r'backup_[0-9]{8}_[0-9]{6}\.tar\.gz(?:\.enc)?')
PHOTOS = re.compile(r'photos_[0-9]{8}_[0-9]{6}_[0-9]{1,12}-[0-9]{1,12}\.sqlite\.enc')    # never pruned: each has other photos
PROBE = 'gnss-caster-connection-test.txt'
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_LISTING = 4 * 1024 * 1024
SECRETS = ('access_key', 'secret_key', 'password', 'private_key', 'known_hosts')
KEEP_LIMIT = 365


class StorageError(Exception):
    pass


def check_config(data, previous=None):
    """Validate everything: root reads this from a database the service can write."""
    if not isinstance(data, dict):
        raise StorageError('Invalid storage settings')
    kind, previous = str(data.get('type', '')), previous or {}

    def field(name, pattern, default=''):
        value = str(data.get(name, '') or '').strip()
        if not value and name in SECRETS and previous.get('type') == kind:
            value = str(previous.get(name, ''))
        value = value or default
        if not re.fullmatch(pattern, value):
            raise StorageError(f'Invalid storage value: {name}')
        return value

    keep = str(data.get('keep', '') or '30')
    if not keep.isdecimal() or not 1 <= int(keep) <= KEEP_LIMIT:
        raise StorageError('Invalid storage value: keep')
    result = {'type': kind, 'keep': int(keep)}
    folder = r'(?:[A-Za-z0-9._-]+/)*'
    if kind == 's3':
        result.update(
            endpoint=field('endpoint', r'https?://[A-Za-z0-9.-]{1,253}(?::[0-9]{1,5})?/?').rstrip('/'),
            region=field('region', r'[a-z0-9-]{1,40}', 'us-east-1'),
            bucket=field('bucket', r'[a-z0-9][a-z0-9.-]{1,62}'),
            prefix=field('prefix', folder), access_key=field('access_key', r'[!-~]{3,256}'),
            secret_key=field('secret_key', r'[!-~]{3,512}'))
    elif kind == 'webdav':
        result.update(
            url=field('url', r'https?://[A-Za-z0-9.-]{1,253}(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~%@-]*)*').rstrip('/'),
            prefix=field('prefix', folder), user=field('user', r'[^\x00-\x1f:]{1,200}'),
            password=field('password', r'[^\x00-\x1f]{1,500}'))
    elif kind == 'sftp':
        result.update(
            host=field('host', r'[A-Za-z0-9][A-Za-z0-9.:-]{0,252}'), port=int(field('port', r'[0-9]{1,5}', '22')),
            user=field('user', r'[a-z_][a-z0-9_.-]{0,31}'),
            path=field('path', r'/(?:[A-Za-z0-9._-]+/?)*', '/').rstrip('/') or '/',
            private_key=field('private_key', r'(?:-----BEGIN OPENSSH PRIVATE KEY-----[A-Za-z0-9+/=\s]{100,4000}-----END OPENSSH PRIVATE KEY-----)?'),
            public_key=field('public_key', r'(?:ssh-ed25519 [A-Za-z0-9+/=]{40,200} gnss-caster-backup)?', str(previous.get('public_key', ''))),
            known_hosts=field('known_hosts', r'[A-Za-z0-9+/=@.,:|\[\]\s_-]{0,8000}'))
        if not 1 <= result['port'] <= 65535:
            raise StorageError('Invalid storage value: port')
        if '..' in result['path'].split('/'):
            raise StorageError('Invalid storage value: path')
        if previous.get('type') == 'sftp' and (previous.get('host'), previous.get('port')) != (result['host'], result['port']):
            result['known_hosts'] = ''  # Another server: its key is learnt again.
    else:
        raise StorageError('Storage type: s3, sftp or webdav')
    if '..' in result.get('prefix', '').split('/'):
        raise StorageError('Invalid storage value: prefix')
    return result


def new_key(config):
    """An SSH key of this caster's own; the private part is never shown."""
    with tempfile.TemporaryDirectory(prefix='gnss-key-') as directory:
        path = Path(directory) / 'key'
        try:
            done = subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', 'gnss-caster-backup', '-f', str(path)],
                                  capture_output=True, timeout=30)
        except FileNotFoundError:
            raise StorageError('The OpenSSH client is not installed on the caster')
        if done.returncode:
            raise StorageError('The SSH key could not be created')
        return dict(config, private_key=path.read_text().strip(), public_key=path.with_name('key.pub').read_text().strip())


def target(config):
    if config['type'] == 's3':
        return f"s3://{config['bucket']}/{config['prefix']} ({urllib.parse.urlsplit(config['endpoint']).netloc})"
    if config['type'] == 'webdav':
        return f"{config['url']}/{config['prefix']}"
    return f"sftp://{config['user']}@{config['host']}:{config['port']}{config['path']}"


def public(config):
    return {**{key: value for key, value in config.items() if key not in SECRETS}, 'target': target(config)}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    # Credentials and archives go only where the owner said.
    def redirect_request(self, *args, **kwargs):
        return None


def http(method, url, headers, data=None, accept=(200, 201, 204, 207), what='storage'):
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        return urllib.request.build_opener(NoRedirect()).open(request, timeout=30)
    except urllib.error.HTTPError as error:
        if error.code in accept:
            return error
        detail = re.search(r'<Code>([A-Za-z0-9]{1,60})</Code>', error.read(4000).decode('utf-8', 'replace'))
        failure = StorageError(f'The {what} answered with code {error.code}' + (f' ({detail[1]})' if detail else ''))
        failure.code = error.code
        raise failure from None
    except (OSError, ValueError) as error:
        reason = re.sub(r'[^ -~]', '', str(getattr(error, 'reason', error)))[:120]
        raise StorageError(f'The {what} is unreachable: {reason}') from None


def save_stream(response, path):
    total = 0
    with response, open(path, 'wb') as output:
        while chunk := response.read(256 * 1024):
            total += len(chunk)
            if total > MAX_ARCHIVE:
                raise StorageError('The stored copy is too large')
            output.write(chunk)


class S3:
    def __init__(self, config):
        self.c = config

    def request(self, method, key='', query=None, path=None, body=b''):
        c, now = self.c, datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        host = urllib.parse.urlsplit(c['endpoint']).netloc
        # Path style: works with every S3-compatible service.
        uri = '/' + c['bucket'] + ('/' + urllib.parse.quote(key, safe='/-_.~') if key else '')
        text = '&'.join(f'{urllib.parse.quote(k, safe="-_.~")}={urllib.parse.quote(str(v), safe="-_.~")}'
                        for k, v in sorted((query or {}).items()))
        digest, size = hashlib.sha256(), len(body)
        if path:
            size = os.path.getsize(path)
            with open(path, 'rb') as source:
                while chunk := source.read(1024 * 1024):
                    digest.update(chunk)
        else:
            digest.update(body)
        headers = {'host': host, 'x-amz-content-sha256': digest.hexdigest(), 'x-amz-date': now}
        canonical = '\n'.join([method, uri, text, ''.join(f'{k}:{v}\n' for k, v in sorted(headers.items())),
                               ';'.join(sorted(headers)), digest.hexdigest()])
        scope = f"{now[:8]}/{c['region']}/s3/aws4_request"
        signed = '\n'.join(['AWS4-HMAC-SHA256', now, scope, hashlib.sha256(canonical.encode()).hexdigest()])
        secret = ('AWS4' + c['secret_key']).encode()
        for part in (now[:8], c['region'], 's3', 'aws4_request'):
            secret = hmac.new(secret, part.encode(), hashlib.sha256).digest()
        headers['Authorization'] = (f"AWS4-HMAC-SHA256 Credential={c['access_key']}/{scope},SignedHeaders={';'.join(sorted(k for k in headers))},"
                                    f'Signature={hmac.new(secret, signed.encode(), hashlib.sha256).hexdigest()}')
        url = c['endpoint'] + uri + ('?' + text if text else '')
        if method != 'PUT':
            return http(method, url, headers)
        headers['Content-Length'] = str(size)
        headers['Content-Type'] = 'application/octet-stream'
        if not path:
            return http(method, url, headers, body)
        with open(path, 'rb') as source:
            return http(method, url, headers, source)

    def put(self, path, name):
        self.request('PUT', self.c['prefix'] + name, path=path).close()

    def get(self, name, path):
        save_stream(self.request('GET', self.c['prefix'] + name), path)

    def delete(self, name):
        self.request('DELETE', self.c['prefix'] + name).close()

    def list(self):
        found, token = {}, None
        for _ in range(20):
            query = {'list-type': 2, 'prefix': self.c['prefix'], **({'continuation-token': token} if token else {})}
            with self.request('GET', query=query) as response:
                tree = parse_xml(response.read(MAX_LISTING))
            for item in tree.iter():
                if item.tag.endswith('}Contents') or item.tag == 'Contents':
                    values = {child.tag.split('}')[-1]: child.text or '' for child in item}
                    found[values.get('Key', '')[len(self.c['prefix']):]] = int(values.get('Size') or 0)
            token = next((x.text for x in tree.iter() if x.tag.split('}')[-1] == 'NextContinuationToken'), None)
            if not token:
                break
        return found


def parse_xml(data):
    if b'<!DOCTYPE' in data or b'<!ENTITY' in data:
        raise StorageError('The storage sent an unexpected answer')
    try:
        return ElementTree.fromstring(data)
    except ElementTree.ParseError:
        raise StorageError('The storage sent an unexpected answer')


class WebDav:
    def __init__(self, config):
        self.c = config
        self.base = config['url'] + '/' + config['prefix']
        token = base64.b64encode(f"{config['user']}:{config['password']}".encode()).decode()
        self.headers = {'Authorization': 'Basic ' + token, 'User-Agent': 'GNSS-Caster'}

    def folders(self):
        path = self.c['url'] + '/'
        for part in self.c['prefix'].split('/')[:-1]:
            path += part + '/'
            http('MKCOL', path, self.headers, accept=(201, 405), what='WebDAV server').close()

    def put(self, path, name):
        self.folders()
        with open(path, 'rb') as source:
            headers = {**self.headers, 'Content-Length': str(os.path.getsize(path)), 'Content-Type': 'application/octet-stream'}
            http('PUT', self.base + name, headers, source, what='WebDAV server').close()

    def get(self, name, path):
        save_stream(http('GET', self.base + name, self.headers, what='WebDAV server'), path)

    def delete(self, name):
        http('DELETE', self.base + name, self.headers, what='WebDAV server').close()

    def list(self):
        body = b'<?xml version="1.0"?><propfind xmlns="DAV:"><prop><getcontentlength/></prop></propfind>'
        with http('PROPFIND', self.base, {**self.headers, 'Depth': '1', 'Content-Type': 'application/xml'}, body,
                  what='WebDAV server') as response:
            tree = parse_xml(response.read(MAX_LISTING))
        found = {}
        for item in tree.iter('{DAV:}response'):
            href = urllib.parse.unquote(item.findtext('{DAV:}href') or '')
            size = next((x.text for x in item.iter('{DAV:}getcontentlength') if x.text), '0')
            found[href.rstrip('/').rsplit('/', 1)[-1]] = int(size) if size.isdecimal() else 0
        return found


class Sftp:
    def __init__(self, config):
        self.c = config
        self.folder = config['path'].rstrip('/') + '/'

    def run(self, commands, learn=False):
        c = self.c
        if not c['private_key']:
            raise StorageError('The SSH key has not been created')
        with tempfile.TemporaryDirectory(prefix='gnss-sftp-') as directory:
            key, hosts = Path(directory) / 'key', Path(directory) / 'hosts'
            key.touch(0o600)
            key.write_text(c['private_key'] + '\n')
            hosts.write_text(c['known_hosts'])
            if not c['known_hosts'] and not learn:
                raise StorageError('Test the connection first: the key of the server is not known yet')
            arguments = ['sftp', '-F', '/dev/null', '-b', '-', '-i', str(key), '-P', str(c['port'])]
            for option in ('BatchMode=yes', 'LogLevel=ERROR', 'IdentitiesOnly=yes', 'ConnectTimeout=20', 'ServerAliveInterval=15',
                           'GlobalKnownHostsFile=/dev/null', f'UserKnownHostsFile={hosts}', 'HashKnownHosts=no',
                           # Remembered at the first test; must not change afterwards.
                           'StrictHostKeyChecking=' + ('yes' if c['known_hosts'] else 'accept-new')):
                arguments += ['-o', option]
            try:
                done = subprocess.run(arguments + [f"{c['user']}@{c['host']}"], input='\n'.join(commands) + '\n',
                                      capture_output=True, text=True, timeout=1800)
            except FileNotFoundError:
                raise StorageError('The OpenSSH client is not installed on the caster')
            except subprocess.TimeoutExpired:
                raise StorageError('The SFTP server did not finish in time')
            if learn and not c['known_hosts']:
                c['known_hosts'] = hosts.read_text()
            if done.returncode:
                text = done.stderr or done.stdout
                if 'HOST IDENTIFICATION HAS CHANGED' in text or 'Host key verification failed' in text:
                    raise StorageError('The key of the SFTP server has changed; nothing was sent')
                if 'Permission denied' in text:
                    raise StorageError('The SFTP server refused access: add the public key of this caster there and check the folder rights')
                lines = [line for line in text.splitlines() if line.strip()]
                raise StorageError('SFTP: ' + re.sub(r'[^ -~]', '', lines[0] if lines else 'unknown error')[:150])
            return done.stdout

    def put(self, path, name, learn=False):
        # Renamed at the end: a broken transfer never looks like a copy.
        self.run([f'put "{path}" "{self.folder}{name}.part"', f'-rm "{self.folder}{name}"',
                  f'rename "{self.folder}{name}.part" "{self.folder}{name}"'], learn)

    def get(self, name, path):
        self.run([f'get "{self.folder}{name}" "{path}"'])

    def delete(self, name):
        self.run([f'rm "{self.folder}{name}"'])

    def list(self):
        found = {}
        for line in self.run([f'ls -ln "{self.folder}"']).splitlines():
            parts = line.split(None, 8)
            if len(parts) == 9 and parts[0].startswith('-') and parts[4].isdecimal():
                found[parts[8].rsplit('/', 1)[-1]] = int(parts[4])
        return found


def storage(config):
    return {'s3': S3, 'webdav': WebDav, 'sftp': Sftp}[config['type']](config)


def test(config):
    """Prove that a file can be written, seen and removed. Learns the SFTP host key."""
    place = storage(config)
    with tempfile.TemporaryDirectory(prefix='gnss-remote-') as directory:
        path = Path(directory) / PROBE
        path.write_text(f'GNSS Caster storage test {int(time.time())}\n')
        place.put(str(path), PROBE, **({'learn': True} if config['type'] == 'sftp' else {}))
        if place.list().get(PROBE) != path.stat().st_size:
            raise StorageError('The test file was sent, but the storage does not show it')
        place.delete(PROBE)
    return config


def copies(config):
    return sorted(({'filename': name, 'size_bytes': size} for name, size in storage(config).list().items()
                   if NAME.fullmatch(name)), key=lambda item: item['filename'], reverse=True)


def photo_parcels(config):
    return sorted(name for name in storage(config).list() if PHOTOS.fullmatch(name))


def put_photos(config, path):
    path = Path(path)
    if not PHOTOS.fullmatch(path.name):
        raise StorageError('Only encrypted backups are sent to outside storage')
    place = storage(config)
    place.put(str(path), path.name)
    if place.list().get(path.name) != path.stat().st_size:
        raise StorageError('The copy in the storage has a different size')


def get_photos(config, name, path):
    if not PHOTOS.fullmatch(str(name)):
        raise StorageError('Invalid backup filename')
    storage(config).get(name, str(path))


def read_state():
    try:
        state = json.loads((BACKUPS / '.remote-state.json').read_text())
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def write_state(state):
    fd, temporary = tempfile.mkstemp(prefix='.remote-', dir=BACKUPS)
    with os.fdopen(fd, 'w') as handle:
        json.dump(state, handle)
    os.chmod(temporary, 0o644)
    os.replace(temporary, BACKUPS / '.remote-state.json')


def upload(config, path):
    """Send one archive, make sure it arrived whole, and drop this caster's oldest copies."""
    path = Path(path)
    if not NAME.fullmatch(path.name):
        raise StorageError('Only encrypted backups are sent to outside storage')
    if path.is_symlink() or not path.is_file():
        raise StorageError('Backup file not found')
    place, state = storage(config), read_state()
    state.update(attempt_at=int(time.time()), filename=path.name)
    try:
        place.put(str(path), path.name)
        listed = place.list()
        if listed.get(path.name) != path.stat().st_size:
            raise StorageError('The copy in the storage has a different size')
        where = target(config)
        # Another caster may share the folder: remove only what this one sent.
        own = [name for name in state.get('own', []) if name != path.name] if state.get('target') == where else []
        own = [name for name in own if name in listed] + [path.name]
        for name in own[:-config['keep']]:
            place.delete(name)
        state.update(success_at=int(time.time()), error='', target=where, own=own[-config['keep']:])
    except StorageError as error:
        state['error'] = str(error)
        raise
    finally:
        write_state(state)


def fetch(config, name, directory=None):
    """Bring a copy back next to the local ones, never over an existing file."""
    if not NAME.fullmatch(str(name)):
        raise StorageError('Invalid backup filename')
    directory = Path(directory or BACKUPS)
    if (directory / name).exists():
        raise StorageError('This backup is already on the caster')
    size = storage(config).list().get(name)
    if size is None:
        raise StorageError('This backup is not in the storage')
    if shutil.disk_usage(directory).free < size + 64 * 1024 * 1024:
        raise StorageError('Not enough free space on the caster')
    fd, temporary = tempfile.mkstemp(prefix='.fetch-', dir=directory)
    os.close(fd)
    try:
        storage(config).get(name, temporary)
        if os.path.getsize(temporary) != size:
            raise StorageError('The copy did not arrive whole')
        os.link(temporary, directory / name)
    finally:
        os.unlink(temporary)


def prune(directory, keep):
    """Keep the newest automatic archives; files a person uploaded have other names."""
    directory = Path(directory)
    automatic = sorted((entry.name for entry in os.scandir(directory)
                        if entry.is_file(follow_symlinks=False) and AUTOMATIC.fullmatch(entry.name)), reverse=True)
    extra = automatic[keep:] if keep > 0 else []
    for name in extra:
        (directory / name).unlink()
    return extra


def load(database=None):
    with sqlite3.connect(Path(database or DATABASE).as_uri() + '?mode=ro', uri=True, timeout=10) as db:
        row = db.execute("SELECT value FROM system_setting WHERE key='backup_remote'").fetchone()
    return check_config(json.loads(row[0])) if row and row[0] else None


def main(arguments):
    if len(arguments) == 3 and arguments[0] == 'prune' and re.fullmatch(r'[1-9][0-9]{0,3}', arguments[1]):
        for name in prune(arguments[2], int(arguments[1])):
            print('Removed an old copy: ' + name)
        return 0
    if len(arguments) != 2 or arguments[0] not in ('after-backup', 'after-backup-once'):
        raise SystemExit('Usage: backup-remote.py after-backup | after-backup-once ARCHIVE; prune KEEP DIRECTORY')
    try:
        config = load()
        if not config:
            return 3
        # During an update the service is stopped: never hold it up with retries.
        pauses = (None,) if arguments[0].endswith('once') or not NAME.fullmatch(Path(arguments[1]).name) else (30, 120, None)
        for pause in pauses:
            try:
                upload(config, arguments[1])
                print('Copied to ' + target(config))
                return 0
            except StorageError:
                if pause is None:
                    raise
                time.sleep(pause)
    except (StorageError, ValueError, OSError, sqlite3.Error) as error:
        print(str(error) if isinstance(error, StorageError) else 'The outside storage settings could not be read')
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
