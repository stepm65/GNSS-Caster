"""HTTPS certificate from Let's Encrypt for the cabinet; root, stdlib and openssl.

Two ways to prove that the name is ours. Over DNS nothing has to be open from the
Internet, which suits a cabinet that lives in an internal network. Over HTTP
port 80 must reach this device. The certificate is put in place only after nginx
has accepted it; otherwise the previous one stays.
"""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

DATABASE = Path('/opt/gnss-caster/instance/db.sqlite')
HOME = Path('/var/lib/gnss-caster-certificate')
LIVE = Path('/etc/gnss-caster/tls')
SITE = Path('/etc/nginx/sites-available/gnss-caster')
WEBROOT = Path('/var/www/certbot')
DIRECTORY = {False: 'https://acme-v02.api.letsencrypt.org/directory',
             True: 'https://acme-staging-v02.api.letsencrypt.org/directory'}
CLOUDFLARE = 'https://api.cloudflare.com/client/v4'
PUBLIC_DNS = ('1.1.1.1', '8.8.8.8')
SECRETS = ('key_secret', 'api_token')
ALGORITHMS = {'hmac-sha256': hashlib.sha256, 'hmac-sha512': hashlib.sha512}
RENEW_DAYS = 30
HOSTNAME = r'(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}'


class CertificateError(Exception):
    pass


def check_config(data, previous=None):
    """Validate everything: root reads this from a database the service can write."""
    if not isinstance(data, dict):
        raise CertificateError('Invalid certificate settings')
    previous = previous or {}

    def field(name, pattern, default=''):
        value = str(data.get(name, '') or '').strip()
        if name in ('domain', 'zone', 'alias', 'key_name'):
            value = value.lower().rstrip('.')
        if not value and name in SECRETS:
            value = str(previous.get(name, ''))
        value = value or default
        if not re.fullmatch(pattern, value):
            raise CertificateError(f'Invalid certificate value: {name}')
        return value

    result = {'domain': field('domain', HOSTNAME), 'method': field('method', r'http|rfc2136|cloudflare'),
              'email': field('email', r'(?:[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{3,190})?')}
    if result['method'] != 'http':
        result['alias'] = field('alias', r'(?:[a-z0-9_](?:[a-z0-9_.-]{1,250}))?')
    if result['method'] == 'rfc2136':
        result.update(server=field('server', r'[A-Za-z0-9][A-Za-z0-9.:-]{0,252}'),
                      port=int(field('port', r'[0-9]{1,5}', '53')), zone=field('zone', HOSTNAME),
                      key_name=field('key_name', r'[a-z0-9_][a-z0-9_.-]{0,200}'),
                      algorithm=field('algorithm', r'hmac-sha256|hmac-sha512', 'hmac-sha256'),
                      key_secret=field('key_secret', r'[A-Za-z0-9+/]{16,200}={0,2}'))
        if not 1 <= result['port'] <= 65535:
            raise CertificateError('Invalid certificate value: port')
        if not ('.' + record_name(result)).endswith('.' + result['zone']):
            raise CertificateError('The name does not belong to this DNS zone')
    elif result['method'] == 'cloudflare':
        result['api_token'] = field('api_token', r'[A-Za-z0-9_-]{20,200}')
    return result


def record_name(config):
    return config.get('alias') or '_acme-challenge.' + config['domain']


def public(config):
    return {key: value for key, value in config.items() if key not in SECRETS}


# -- a very small DNS client --------------------------------------------------
def encode_name(name):
    return b''.join(bytes([len(part)]) + part.encode('ascii') for part in name.strip('.').split('.') if part) + b'\0'


def read_name(data, at):
    labels, end, jumps = [], None, 0
    while True:
        size = data[at]
        if size & 0xC0 == 0xC0:
            end = end or at + 2
            at = (size & 0x3F) << 8 | data[at + 1]
            jumps += 1
            if jumps > 20:
                raise ValueError('DNS name loop')
            continue
        at += 1
        if not size:
            return '.'.join(labels).lower(), end or at
        labels.append(data[at:at + size].decode('ascii', 'replace'))
        at += size


def dns_exchange(server, port, message, timeout=6):
    """TCP: long answers fit and an update is not repeated by accident."""
    with socket.create_connection((server, port), timeout) as conn:
        conn.sendall(struct.pack('!H', len(message)) + message)
        data = b''
        while len(data) < 2 or len(data) < 2 + struct.unpack('!H', data[:2])[0]:
            chunk = conn.recv(65536)
            if not chunk:
                raise OSError('DNS connection closed')
            data += chunk
        return data[2:]


def dns_query(server, name, kind, port=53):
    question = encode_name(name) + struct.pack('!HH', kind, 1)
    ident = secrets.randbelow(65536)
    data = dns_exchange(server, port, struct.pack('!6H', ident, 0x0100, 1, 0, 0, 0) + question)
    got, _, questions, answers = struct.unpack('!4H', data[:8])
    if got != ident:
        raise ValueError('Unexpected DNS answer')
    at, found = 12, []
    for _ in range(questions):
        at = read_name(data, at)[1] + 4
    for _ in range(answers):
        at = read_name(data, at)[1]
        rtype, _, _, size = struct.unpack('!HHIH', data[at:at + 10])
        at += 10
        if rtype == kind:
            if kind == 1:
                found.append(socket.inet_ntoa(data[at:at + 4]))
            elif kind == 2:
                found.append(read_name(data, at)[0])
            elif kind == 16:
                found.append(data[at + 1:at + 1 + data[at]].decode('ascii', 'replace'))
        at += size
    return found


def dns_update(config, name, value, remove=False):
    """RFC 2136 update signed with TSIG (RFC 8945)."""
    ident = secrets.randbelow(65536)
    data = bytes([len(value)]) + value.encode()
    # One value is added or removed: records of others under the name stay.
    # It lives for a second: a resolver must not offer it to the next request.
    record = encode_name(name) + struct.pack('!HHIH', 16, 254 if remove else 1, 0 if remove else 1, len(data)) + data
    body = encode_name(config['zone']) + struct.pack('!HH', 6, 1) + record
    message = struct.pack('!6H', ident, 0x2800, 1, 0, 1, 0) + body
    key, algorithm = encode_name(config['key_name']), encode_name(config['algorithm'])
    now = struct.pack('!HIH', int(time.time()) >> 32, int(time.time()) & 0xFFFFFFFF, 300)
    variables = key + struct.pack('!HI', 255, 0) + algorithm + now + struct.pack('!HH', 0, 0)
    mac = hmac.new(base64.b64decode(config['key_secret']), message + variables, ALGORITHMS[config['algorithm']]).digest()
    rdata = algorithm + now + struct.pack('!H', len(mac)) + mac + struct.pack('!HHH', ident, 0, 0)
    signed = struct.pack('!6H', ident, 0x2800, 1, 0, 1, 1) + body + key + struct.pack('!HHIH', 250, 255, 0, len(rdata)) + rdata
    try:
        answer = dns_exchange(config['server'], config['port'], signed, 15)
        got, flags = struct.unpack('!HH', answer[:4])
    except (OSError, struct.error) as error:
        raise CertificateError(f'The DNS server is unreachable: {str(error)[:100]}')
    code = flags & 15
    if got != ident or code:
        meaning = {5: 'refused (check update-policy or allow-update)', 9: 'did not accept the key (name, secret, algorithm or clock)',
                   10: 'does not serve this zone'}.get(code, f'answered with code {code}')
        raise CertificateError(f'The DNS server {meaning}')


def cloudflare(config, method, path, body=None):
    request = urllib.request.Request(CLOUDFLARE + path, method=method, data=json.dumps(body).encode() if body else None,
                                     headers={'Authorization': 'Bearer ' + config['api_token'], 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read(1024 * 1024))['result']
    except urllib.error.HTTPError as error:
        raise CertificateError(f'Cloudflare answered with code {error.code}; check the rights of the token')
    except (OSError, ValueError, KeyError):
        raise CertificateError('Cloudflare is unreachable')


def cloudflare_zone(config, name):
    labels = name.split('.')
    for start in range(1, len(labels) - 1):
        found = cloudflare(config, 'GET', '/zones?name=' + '.'.join(labels[start:]))
        if found:
            return found[0]['id']
    raise CertificateError('This token does not see the DNS zone of the name')


def publish(config, name, value):
    """Create the TXT record; returns what removes it again."""
    if config['method'] == 'rfc2136':
        dns_update(config, name, value)
        return lambda: dns_update(config, name, value, remove=True)
    zone = cloudflare_zone(config, name)
    record = cloudflare(config, 'POST', f'/zones/{zone}/dns_records', {'type': 'TXT', 'name': name, 'content': value, 'ttl': 60})
    return lambda: cloudflare(config, 'DELETE', f"/zones/{zone}/dns_records/{record['id']}")


def nameservers(name):
    """Public servers of the zone. An internal resolver may tell another story."""
    labels = name.split('.')
    for resolver in PUBLIC_DNS:
        try:
            for start in range(1, len(labels) - 1):
                names = dns_query(resolver, '.'.join(labels[start:]), 2)
                if names:
                    return {server: addresses for server in names if (addresses := dns_query(resolver, server, 1))}
        except (OSError, ValueError, IndexError, struct.error):
            continue
    return {}


def wait_for_record(name, value, limit=600, pause=10):
    """Let's Encrypt asks any public server of the zone, so all must have the record."""
    servers = nameservers(name)
    if not servers:
        time.sleep(min(limit, 90))  # DNS to the outside is closed here: just give it time.
        return
    deadline = time.monotonic() + limit
    waiting = dict(servers)
    while waiting:
        for server, addresses in list(waiting.items()):
            try:
                if value in dns_query(addresses[0], name, 16):
                    del waiting[server]
            except (OSError, ValueError, IndexError, struct.error):
                pass
        if waiting and time.monotonic() > deadline:
            raise CertificateError('The DNS record did not appear on: ' + ', '.join(sorted(waiting))[:150])
        if waiting:
            time.sleep(pause)


# -- ACME (RFC 8555) ----------------------------------------------------------
def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def openssl(*arguments, data=None):
    done = subprocess.run(['openssl', *arguments], input=data, capture_output=True, timeout=120)
    if done.returncode:
        raise CertificateError('openssl failed: ' + done.stderr.decode('utf-8', 'replace').strip()[-150:])
    return done.stdout


class Authority:
    def __init__(self, url, key):
        self.key, self.account, self.nonce = key, None, None
        number = openssl('rsa', '-in', str(key), '-noout', '-modulus').decode().strip().split('=', 1)[1]
        self.jwk = {'e': 'AQAB', 'kty': 'RSA', 'n': b64(bytes.fromhex(number))}
        self.directory = self.send(url, None)[0]

    def send(self, url, payload, get=False):
        """payload None and not get: a plain GET; get: POST-as-GET."""
        for attempt in range(6):
            data = None
            if payload is not None or get:
                if not self.nonce:
                    self.nonce = self.open(self.directory['newNonce'], None)[2]
                head = {'alg': 'RS256', 'nonce': self.nonce, 'url': url,
                        **({'kid': self.account} if self.account else {'jwk': self.jwk})}
                protected, body = b64(json.dumps(head).encode()), '' if get else b64(json.dumps(payload).encode())
                signature = openssl('dgst', '-sha256', '-sign', str(self.key), data=f'{protected}.{body}'.encode())
                data = json.dumps({'protected': protected, 'payload': body, 'signature': b64(signature)}).encode()
                self.nonce = None
            try:
                body, headers, self.nonce = self.open(url, data)
                return (body if get and b'BEGIN CERTIFICATE' in body else json.loads(body or b'{}')), headers
            except urllib.error.HTTPError as error:
                self.nonce = error.headers.get('Replay-Nonce')
                try:
                    problem = json.loads(error.read(20000))
                except ValueError:
                    problem = {}
                kind = str(problem.get('type', '')).rsplit(':', 1)[-1]
                if kind == 'badNonce' and attempt < 5:
                    continue
                if kind == 'rateLimited':
                    raise CertificateError("Let's Encrypt has a limit on requests; try again later: " + str(problem.get('detail', ''))[:200])
                raise CertificateError("Let's Encrypt: " + str(problem.get('detail') or f'code {error.code}')[:300])
            except (OSError, ValueError) as error:
                if attempt >= 3 or isinstance(error, ValueError):
                    raise CertificateError("Let's Encrypt is unreachable; check the Internet connection")
                time.sleep(5 * (attempt + 1))

    def open(self, url, data):
        request = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/jose+json', 'User-Agent': 'GNSS-Caster'})
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.read(1024 * 1024), response.headers, response.headers.get('Replay-Nonce')

    def wait(self, url, good, what):
        for _ in range(60):
            state = self.send(url, None, get=True)[0]
            if state['status'] in good:
                return state
            if state['status'] == 'invalid':
                detail = next((c['error'].get('detail', '') for c in state.get('challenges', []) if c.get('error')), '')
                raise CertificateError(f"Let's Encrypt did not confirm the {what}: {detail or (state.get('error') or {}).get('detail', '')}"[:400])
            time.sleep(3)
        raise CertificateError(f"Let's Encrypt did not finish checking the {what} in time")


def http_answer(token, text):
    folder = WEBROOT / '.well-known/acme-challenge'
    folder.mkdir(parents=True, exist_ok=True)
    for path in (WEBROOT, folder.parent, folder):
        os.chmod(path, 0o755)
    path = folder / token
    path.write_text(text)
    os.chmod(path, 0o644)
    return path.unlink


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def check_own_answer(domain, token, text):
    """Ask ourselves first: a mistake here must not use up attempts at Let's Encrypt."""
    port = os.environ.get('GNSS_ACME_HTTP_PORT', '80')
    request = urllib.request.Request(f'http://127.0.0.1:{port}/.well-known/acme-challenge/{token}', headers={'Host': domain})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=10) as response:
            if response.read(1000).decode('ascii', 'replace') == text:
                return
    except (OSError, ValueError):
        pass
    raise CertificateError('nginx on this caster does not give the answer on port 80; the port forwarding is not the cause')


def obtain(config, staging, say):
    HOME.mkdir(mode=0o755, exist_ok=True)
    key = HOME / ('account-test.key' if staging else 'account.key')
    if not key.exists():
        fresh = openssl('genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048')
        key.touch(0o600)
        key.write_bytes(fresh)
    say('account', "Signing in to Let's Encrypt")
    ca = Authority(os.environ.get('GNSS_ACME_DIRECTORY') or DIRECTORY[staging], key)
    contact = {'contact': ['mailto:' + config['email']]} if config['email'] else {}
    ca.account = ca.send(ca.directory['newAccount'], {'termsOfServiceAgreed': True, **contact})[1]['Location']
    order, headers = ca.send(ca.directory['newOrder'], {'identifiers': [{'type': 'dns', 'value': config['domain']}]})
    location = headers['Location']
    undo = []
    try:
        for url in order['authorizations']:
            state = ca.send(url, None, get=True)[0]
            if state['status'] == 'valid':
                continue
            wanted = 'http-01' if config['method'] == 'http' else 'dns-01'
            challenge = next((c for c in state['challenges'] if c['type'] == wanted), None)
            if not challenge or not re.fullmatch(r'[A-Za-z0-9_-]{16,200}', challenge['token']):
                raise CertificateError("Let's Encrypt offers no suitable check for this name")
            thumbprint = b64(hashlib.sha256(json.dumps(ca.jwk, sort_keys=True, separators=(',', ':')).encode()).digest())
            answer = challenge['token'] + '.' + thumbprint
            if wanted == 'http-01':
                say('proof', 'Preparing the answer on port 80')
                undo.append(http_answer(challenge['token'], answer))
                check_own_answer(config['domain'], challenge['token'], answer)
            else:
                say('proof', 'Creating the DNS record')
                value, name = b64(hashlib.sha256(answer.encode()).digest()), record_name(config)
                undo.append(publish(config, name, value))
                say('spread', 'Waiting until every DNS server shows the record')
                wait_for_record(name, value, int(os.environ.get('GNSS_ACME_DNS_WAIT', '600')))
            say('check', "Let's Encrypt is checking the name")
            ca.send(challenge['url'], {})
            ca.wait(url, ('valid',), 'name')
        say('issue', 'Receiving the certificate')
        private = openssl('genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256')
        with tempfile.TemporaryDirectory(prefix='gnss-cert-') as directory:
            path = Path(directory) / 'key.pem'
            path.touch(0o600)
            path.write_bytes(private)
            request = openssl('req', '-new', '-key', str(path), '-subj', '/', '-addext',
                              'subjectAltName=DNS:' + config['domain'], '-outform', 'DER')
        ca.wait(location, ('ready', 'valid'), 'order')
        ca.send(order['finalize'], {'csr': b64(request)})
        done = ca.wait(location, ('valid',), 'order')
        return private, ca.send(done['certificate'], None, get=True)[0]
    finally:
        for action in undo:
            try:
                action()
            except (CertificateError, OSError):
                pass


def days_left():
    try:
        text = openssl('x509', '-in', str(LIVE / 'fullchain.pem'), '-noout', '-enddate').decode().split('=', 1)[1].strip()
        import calendar
        return (calendar.timegm(time.strptime(text, '%b %d %H:%M:%S %Y GMT')) - time.time()) / 86400
    except (CertificateError, ValueError, IndexError):
        return None


def replace(path, data, mode):
    fd, temporary = tempfile.mkstemp(prefix='.new-', dir=path.parent)
    with os.fdopen(fd, 'wb') as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temporary, mode)
    os.replace(temporary, path)


def nginx(*arguments):
    return subprocess.run(arguments, capture_output=True, timeout=60).returncode == 0


def install(private, chain):
    """Switch nginx to the certificate, or leave everything as it was."""
    LIVE.mkdir(mode=0o700, parents=True, exist_ok=True)
    paths = {LIVE / 'privkey.pem': (private, 0o600), LIVE / 'fullchain.pem': (chain, 0o644)}
    before = {path: path.read_bytes() if path.exists() else None for path in [*paths, SITE]}
    site = before[SITE]
    if not site or b'ssl_certificate' not in site:
        raise CertificateError('HTTPS is not enabled in nginx on this caster')
    changed = re.sub(rb'(?m)^(\s*ssl_certificate\s+)[^;]+;', lambda m: m[1] + str(LIVE / 'fullchain.pem').encode() + b';', site)
    changed = re.sub(rb'(?m)^(\s*ssl_certificate_key\s+)[^;]+;', lambda m: m[1] + str(LIVE / 'privkey.pem').encode() + b';', changed)
    try:
        for path, (data, mode) in paths.items():
            replace(path, data, mode)
        if changed != site:
            replace(SITE, changed, SITE.stat().st_mode & 0o777)
        if not nginx('nginx', '-t'):
            raise CertificateError('nginx did not accept the certificate; the previous one stays')
        if not nginx('systemctl', 'reload', 'nginx'):
            raise CertificateError('nginx could not be reloaded; the previous certificate stays')
    except (CertificateError, OSError, subprocess.SubprocessError):
        for path, data in before.items():
            if data is None:
                path.unlink(missing_ok=True)
            else:
                replace(path, data, 0o600 if path.name == 'privkey.pem' else 0o644)
        nginx('systemctl', 'reload', 'nginx')
        raise


def load():
    with sqlite3.connect(DATABASE.as_uri() + '?mode=ro', uri=True, timeout=10) as db:
        row = db.execute("SELECT value FROM system_setting WHERE key='certificate_request'").fetchone()
    return check_config(json.loads(row[0])) if row and row[0] else None


def warn_owner(config, left, reason):
    """Tell about a failed renewal in Telegram, once a week: nobody watches a night job."""
    mark = HOME / 'warned'
    if mark.exists() and time.time() - mark.stat().st_mtime < 7 * 86400:
        return
    try:
        with sqlite3.connect(DATABASE.as_uri() + '?mode=ro', uri=True, timeout=10) as db:
            setting = {key: str(value or '').strip() for key, value in db.execute(
                "SELECT key, value FROM system_setting WHERE key IN ('telegram_enabled', 'notify_service', "
                "'telegram_language', 'telegram_bot_token', 'telegram_chat_id')")}
        on = ('1', 'true', 'yes', 'on')
        if setting.get('telegram_enabled', '').lower() not in on or setting.get('notify_service', '').lower() not in on:
            return
        days, by_port = max(0, int(left)), bool(config) and config['method'] == 'http'
        if setting.get('telegram_language') == 'ru':
            text = f'⚠️ Сертификат кабинета не продлён, осталось дней: {days}.\n' + (
                'Откройте порт 80 на кастер и нажмите «Получить сертификат» (Системные настройки → Сертификаты).'
                if by_port else 'Подробности: Системные настройки → Сертификаты.') + f'\n{reason}'
        else:
            text = f'⚠️ The cabinet certificate was not renewed, days left: {days}.\n' + (
                'Open port 80 to the caster and press "Get the certificate" (System settings → Certificates).'
                if by_port else 'Details: System settings → Certificates.') + f'\n{reason}'
        body = urllib.parse.urlencode({'chat_id': setting['telegram_chat_id'], 'text': text}).encode()
        api = os.environ.get('GNSS_TELEGRAM_API', 'https://api.telegram.org')
        with urllib.request.urlopen(f"{api}/bot{setting['telegram_bot_token']}/sendMessage", body, timeout=20):
            mark.touch()
            os.utime(mark)
    except (OSError, ValueError, KeyError, sqlite3.Error):
        print('The warning about the certificate was not sent to Telegram')


def main(arguments):
    import fcntl
    if arguments not in (['issue'], ['test'], ['renew']):
        raise SystemExit('Usage: certificate.py issue | test | renew')
    if os.geteuid() != 0:
        raise SystemExit('Run as root')
    action = arguments[0]
    HOME.mkdir(mode=0o755, exist_ok=True)
    if action == 'renew':
        left = days_left()
        if left is None or left > RENEW_DAYS or str(LIVE).encode() not in SITE.read_bytes():
            return 0
    lock = open(HOME / '.lock', 'w')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    state = {'action': action, 'status': 'running', 'started_at': int(time.time())}

    def say(step, message):
        state.update(step=step, message=message, updated_at=int(time.time()))
        replace(HOME / 'state.json', json.dumps(state).encode(), 0o644)

    config = None
    try:
        say('settings', 'Reading the settings')
        config = load()
        if not config:
            raise CertificateError('The certificate has not been set up')
        state['domain'] = config['domain']
        private, chain = obtain(config, action == 'test', say)
        if action != 'test':
            say('install', 'Installing the certificate')
            install(private, chain)
        state.update(status='succeeded', finished_at=int(time.time()))
        say('done', 'The check passed: a real certificate can be requested' if action == 'test' else 'The certificate is installed')
        return 0
    except Exception as error:
        text = str(error) if isinstance(error, CertificateError) else f'Unexpected error: {type(error).__name__}'
        state.update(status='failed', finished_at=int(time.time()))
        say(state.get('step', 'settings'), text)
        print(text)
        if action == 'renew':
            warn_owner(config, left, text)
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
