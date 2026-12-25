"""The Let's Encrypt client without the network: DNS messages, settings, installation."""
import base64
import hashlib
import hmac
import importlib.util
import json
from pathlib import Path
import shutil
import socket
import struct
import tempfile
import threading
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / f'runtime/{name}.py')
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


cert, broker = module('certificate'), module('maintenance_broker')
SECRET = base64.b64encode(b'k' * 32).decode()
RFC2136 = {'domain': 'caster.example.com', 'method': 'rfc2136', 'server': '127.0.0.1', 'zone': 'example.com',
           'key_name': 'caster', 'key_secret': SECRET}
SITE = '''server {
    listen 443 ssl;
    ssl_certificate /etc/ssl/certs/gnss-caster.crt;
    ssl_certificate_key /etc/ssl/private/gnss-caster.key;
    ssl_protocols TLSv1.2 TLSv1.3;
}
'''


class DnsServer:
    def __init__(self, code=0):
        self.code, self.message = code, b''
        self.socket = socket.create_server(('127.0.0.1', 0))
        self.port = self.socket.getsockname()[1]
        threading.Thread(target=self.serve, daemon=True).start()

    def serve(self):
        conn = self.socket.accept()[0]
        with conn:
            size = struct.unpack('!H', conn.recv(2, socket.MSG_WAITALL))[0]
            self.message = conn.recv(size, socket.MSG_WAITALL)
            answer = self.message[:2] + struct.pack('!5H', 0xA800 | self.code, 0, 0, 0, 0)
            conn.sendall(struct.pack('!H', len(answer)) + answer)


class CertificateTests(unittest.TestCase):
    def test_update_is_signed_as_rfc8945_says(self):
        server = DnsServer()
        self.addCleanup(server.socket.close)
        config = cert.check_config(dict(RFC2136, port=server.port))
        cert.dns_update(config, '_acme-challenge.caster.example.com', 'value')
        message = server.message
        self.assertEqual(struct.unpack('!5H', message[2:12]), (0x2800, 1, 0, 1, 1))
        marker = cert.encode_name('caster') + struct.pack('!HHIH', 250, 255, 0, 0)[:8]
        at = message.rindex(marker)
        rdata = message[at + len(marker) + 2:]
        algorithm = cert.encode_name('hmac-sha256')
        self.assertTrue(rdata.startswith(algorithm))
        when = rdata[len(algorithm):len(algorithm) + 8]
        mac = rdata[len(algorithm) + 10:len(algorithm) + 42]
        unsigned = message[:10] + struct.pack('!H', 0) + message[12:at]
        variables = cert.encode_name('caster') + struct.pack('!HI', 255, 0) + algorithm + when + bytes(4)
        self.assertEqual(mac, hmac.new(b'k' * 32, unsigned + variables, hashlib.sha256).digest())
        self.assertIn(b'\x05value', message)

    def test_refusals_are_explained(self):
        for code, text in ((5, 'refused'), (9, 'did not accept the key'), (10, 'does not serve this zone'), (2, 'code 2')):
            server = DnsServer(code)
            self.addCleanup(server.socket.close)
            with self.subTest(code), self.assertRaisesRegex(cert.CertificateError, text):
                cert.dns_update(cert.check_config(dict(RFC2136, port=server.port)), 'x.example.com', 'value')

    def test_settings(self):
        self.assertEqual(cert.check_config(dict(RFC2136, domain='Caster.Example.COM.'))['domain'], 'caster.example.com')
        for wrong in ({'domain': 'a b'}, {'domain': '10.0.0.1'}, {'domain': 'x.example.com;'}, {'server': '-x'}, {'zone': 'other.com'},
                      {'method': 'x'}, {'email': 'x'}, {'key_secret': '***'}, {'port': 70000}, {'algorithm': 'hmac-md5'}):
            with self.subTest(wrong), self.assertRaises(cert.CertificateError):
                cert.check_config({**RFC2136, **wrong})
        # The record may live in another zone when the name is delegated by CNAME.
        self.assertEqual(cert.record_name(cert.check_config(dict(RFC2136, alias='c.acme.net', zone='acme.net'))), 'c.acme.net')
        config = cert.check_config(dict(RFC2136, key_secret=''), RFC2136)
        self.assertEqual(config['key_secret'], SECRET)
        self.assertNotIn(SECRET, json.dumps(cert.public(config)))

    def test_new_certificate_is_kept_only_if_nginx_accepts_it(self):
        with tempfile.TemporaryDirectory() as directory:
            live, site = Path(directory) / 'tls', Path(directory) / 'site'
            site.write_text(SITE)
            accepts = [True]
            with mock.patch.multiple(cert, LIVE=live, SITE=site), \
                    mock.patch.object(cert, 'nginx', side_effect=lambda *a: a[0] != 'nginx' or accepts[0]):
                accepts[0] = False
                with self.assertRaisesRegex(cert.CertificateError, 'previous one stays'):
                    cert.install(b'key 1', b'chain 1')
                self.assertEqual(site.read_text(), SITE)
                self.assertEqual(list(live.iterdir()), [])
                accepts[0] = True
                cert.install(b'key 2', b'chain 2')
                text = site.read_text()
                self.assertIn(f'ssl_certificate {live}/fullchain.pem;', text)
                self.assertIn(f'ssl_certificate_key {live}/privkey.pem;', text)
                self.assertIn('ssl_protocols TLSv1.2 TLSv1.3;', text)
                self.assertEqual((live / 'privkey.pem').stat().st_mode & 0o777, 0o600)
                accepts[0] = False
                with self.assertRaises(cert.CertificateError):
                    cert.install(b'key 3', b'chain 3')
                self.assertEqual((live / 'fullchain.pem').read_bytes(), b'chain 2')
                self.assertEqual((live / 'privkey.pem').read_bytes(), b'key 2')
                self.assertEqual(site.read_text(), text)

    def test_http_only_caster_is_left_alone(self):
        with tempfile.TemporaryDirectory() as directory:
            site = Path(directory) / 'site'
            site.write_text('server { listen 80; }')
            with mock.patch.multiple(cert, LIVE=Path(directory) / 'tls', SITE=site), \
                    self.assertRaisesRegex(cert.CertificateError, 'HTTPS is not enabled'):
                cert.install(b'key', b'chain')

    @unittest.skipUnless(shutil.which('openssl'), 'openssl')
    def test_renewal_waits_for_the_last_month(self):
        with mock.patch.object(cert.os, 'geteuid', return_value=0), tempfile.TemporaryDirectory() as directory:
            site = Path(directory) / 'site'
            site.write_text(SITE.replace('/etc/ssl/certs/gnss-caster.crt', str(cert.LIVE / 'fullchain.pem')))
            for left, due in ((None, False), (31, False), (29, True)):
                with mock.patch.multiple(cert, HOME=Path(directory) / 'home', SITE=site), mock.patch('builtins.print'), \
                        mock.patch.object(cert, 'days_left', return_value=left), \
                        mock.patch.object(cert, 'load', side_effect=cert.CertificateError('asked')) as load:
                    self.assertEqual(cert.main(['renew']), 1 if due else 0)
                    self.assertEqual(load.called, due)

    def test_failed_renewal_is_reported_once_a_week(self):
        import http.server
        import sqlite3
        from urllib.parse import parse_qs
        got = []

        class Telegram(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                got.append(parse_qs(self.rfile.read(int(self.headers['Content-Length'])).decode())['text'][0])
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(('127.0.0.1', 0), Telegram)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            db = sqlite3.connect(home / 'db')
            self.addCleanup(db.close)
            db.execute('CREATE TABLE system_setting (key TEXT, value TEXT)')
            db.executemany('INSERT INTO system_setting VALUES (?, ?)', [
                ('telegram_enabled', 'false'), ('notify_service', 'true'), ('telegram_language', 'ru'),
                ('telegram_bot_token', '1:a'), ('telegram_chat_id', '5')])
            db.commit()
            with mock.patch.multiple(cert, HOME=home, DATABASE=home / 'db'), mock.patch.dict(
                    'os.environ', GNSS_TELEGRAM_API=f'http://127.0.0.1:{server.server_port}', no_proxy='*'):
                cert.warn_owner({'method': 'http'}, 12.7, 'why')
                self.assertEqual(got, [])
                db.execute("UPDATE system_setting SET value = 'true' WHERE key = 'telegram_enabled'")
                db.commit()
                cert.warn_owner({'method': 'http'}, 12.7, 'why')
                cert.warn_owner({'method': 'http'}, 11.7, 'why')
        self.assertEqual(len(got), 1)
        self.assertRegex(got[0], '(?s)осталось дней: 12.*порт 80.*why')

    def test_broker_passes_only_the_kind_of_the_request(self):
        unit = 'gnss-caster-certificate-issue-1766640000-0a1b.service'
        ask = lambda *args: broker.validate_request({'version': 1, 'args': list(args)})[0]
        self.assertEqual(ask('systemd-job', 'certificate-issue', unit), ['systemd-job', 'certificate-issue', unit])
        for wrong in (('systemd-job', 'certificate-test', unit), ('systemd-job', 'certificate-issue', unit, 'example.com'),
                      ('systemd-job', 'certificate-revoke', unit), ('certificate-info', '/etc/gnss-caster/tls/privkey.pem')):
            with self.subTest(wrong), self.assertRaises(broker.Rejected):
                ask(*wrong)
        ask('certificate-info', '/etc/gnss-caster/tls/fullchain.pem')


if __name__ == '__main__':
    unittest.main()
