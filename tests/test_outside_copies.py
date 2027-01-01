"""Outside storage, retention and the names used by the backups page."""
import http.server
import importlib.util
import json
from pathlib import Path
import re
import sqlite3
import tempfile
import threading
import unittest
from unittest import mock
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('backup_remote', ROOT / 'runtime/backup_remote.py')
remote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(remote)
INSTALLER = (ROOT / 'gnss-caster-install.sh').read_text(encoding='utf-8')
NAMES = [f'backup_2026122{day}_020000.tar.gz.enc' for day in range(1, 6)]


class Store(http.server.BaseHTTPRequestHandler):
    """Enough of S3 and WebDAV to hold files."""
    files, fail, seen = {}, None, []

    def log_message(self, *args):
        pass

    def answer(self, code, body=b''):
        self.send_response(code)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_any(self):
        data = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        Store.seen.append((self.command, dict(self.headers)))
        if Store.fail:
            return self.answer(*Store.fail)
        url = urlsplit(self.path)
        name = unquote(url.path)
        if self.command == 'PUT':
            Store.files[name] = data
            return self.answer(201)
        if self.command == 'DELETE':
            return self.answer(204 if Store.files.pop(name, None) is not None else 404)
        if self.command == 'MKCOL':
            return self.answer(405)
        if self.command == 'PROPFIND':
            rows = ''.join(f'<D:response><D:href>{path}</D:href><D:propstat><D:prop><D:getcontentlength>{len(body)}'
                           '</D:getcontentlength></D:prop></D:propstat></D:response>'
                           for path, body in Store.files.items() if path.startswith(name))
            return self.answer(207, f'<D:multistatus xmlns:D="DAV:">{rows}</D:multistatus>'.encode())
        if 'list-type' in parse_qs(url.query):
            prefix = parse_qs(url.query, keep_blank_values=True)['prefix'][0]
            rows = ''.join(f'<Contents><Key>{path.split("/", 2)[2]}</Key><Size>{len(body)}</Size></Contents>'
                           for path, body in Store.files.items() if path.split('/', 2)[2].startswith(prefix))
            return self.answer(200, f'<ListBucketResult>{rows}</ListBucketResult>'.encode())
        return self.answer(200, Store.files[name]) if name in Store.files else self.answer(404)

    do_GET = do_PUT = do_DELETE = do_MKCOL = do_PROPFIND = handle_any


class OutsideCopyTests(unittest.TestCase):
    def setUp(self):
        Store.files, Store.fail, Store.seen = {}, None, []
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Store)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f'http://127.0.0.1:{server.server_port}'
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        for patch in (mock.patch.object(remote, 'BACKUPS', self.folder),
                      mock.patch.dict('os.environ', {'no_proxy': '*'})):
            patch.start()
            self.addCleanup(patch.stop)

    def configs(self):
        return (remote.check_config({'type': 's3', 'endpoint': self.url, 'bucket': 'copies', 'prefix': 'one/',
                                     'access_key': 'KEYID', 'secret_key': 'secret', 'keep': 2}),
                remote.check_config({'type': 'webdav', 'url': self.url + '/dav', 'prefix': 'one/',
                                     'user': 'me', 'password': 'secret', 'keep': 2}))

    def test_parcels_of_photos_are_sent_listed_and_never_pruned(self):
        name = 'photos_20270101_120000_1-7.sqlite.enc'
        for config in self.configs():
            Store.files = {}
            remote.put_photos(config, self.archive(name, b'photos'))
            for day in NAMES:
                remote.upload(config, self.archive(day))
            self.assertEqual(remote.photo_parcels(config), [name])
            self.assertEqual([item['filename'] for item in remote.copies(config)], sorted(NAMES[-2:], reverse=True))
            remote.get_photos(config, name, self.folder / 'back')
            self.assertEqual((self.folder / 'back').read_bytes(), b'photos')
            for wrong in ('photos_20270101_120000_1-7.sqlite', '../x', NAMES[0]):
                with self.assertRaises(remote.StorageError):
                    remote.get_photos(config, wrong, self.folder / 'back')
            with self.assertRaises(remote.StorageError):
                remote.put_photos(config, self.archive('photos.sqlite'))

    def archive(self, name, data=b'sealed'):
        (self.folder / name).write_bytes(data)
        return self.folder / name

    def test_send_keep_and_bring_back(self):
        for config in self.configs():
            with self.subTest(config['type']):
                Store.files = {}
                remote.test(config)
                self.assertEqual(Store.files, {})
                # A copy of another caster in the same folder must survive.
                other = 'backup_20200101_000000.tar.gz.enc'
                remote.storage(config).put(str(self.archive(other)), other)
                for name in NAMES[:4]:
                    remote.upload(config, self.archive(name, name.encode()))
                self.assertEqual([c['filename'] for c in remote.copies(config)], [NAMES[3], NAMES[2], other])
                with self.assertRaisesRegex(remote.StorageError, 'already on the caster'):
                    remote.fetch(config, NAMES[3])
                (self.folder / NAMES[3]).unlink()
                remote.fetch(config, NAMES[3])
                self.assertEqual((self.folder / NAMES[3]).read_bytes(), NAMES[3].encode())
                self.assertEqual(remote.read_state()['error'], '')
                (self.folder / '.remote-state.json').unlink()

    def test_failure_is_kept_for_the_page_and_nothing_is_deleted(self):
        config = self.configs()[0]
        remote.upload(config, self.archive(NAMES[0]))
        Store.fail = (403, b'<Error><Code>AccessDenied</Code></Error>')
        with self.assertRaisesRegex(remote.StorageError, r'code 403 \(AccessDenied\)'):
            remote.upload(config, self.archive(NAMES[1]))
        state = remote.read_state()
        self.assertIn('403', state['error'])
        self.assertGreater(state['success_at'], 0)
        self.assertEqual(state['own'], [NAMES[0]])

    def test_credentials_are_not_carried_to_another_address(self):
        Store.fail = (302, b'')
        with self.assertRaisesRegex(remote.StorageError, 'code 302'):
            remote.copies(self.configs()[1])
        self.assertEqual(len(Store.seen), 1)

    def test_only_encrypted_archives_leave(self):
        with self.assertRaisesRegex(remote.StorageError, 'Only encrypted'):
            remote.upload(self.configs()[0], self.archive('backup_20261221_020000.tar.gz'))
        self.assertEqual(Store.seen, [])

    def test_settings_are_checked_and_secrets_hidden(self):
        s3, dav = self.configs()
        sftp = {'type': 'sftp', 'host': 'nas', 'user': 'bk', 'path': '/copies'}
        for wrong in (dict(s3, bucket='a b'), dict(s3, prefix='../'), dict(s3, endpoint='file:///etc'), dict(s3, keep=0.5),
                      dict(sftp, host='-oProxyCommand=x'), dict(sftp, path='/a" b'), dict(sftp, path='/a/../b'),
                      dict(sftp, user='a b'), dict(sftp, port=70000), {'type': 'ftp'}, None):
            with self.subTest(wrong), self.assertRaises(remote.StorageError):
                remote.check_config(wrong)
        for config in (s3, dav):
            self.assertNotIn('secret', json.dumps({**remote.public(config), 'secrets': 0}).replace('"secrets"', ''))
        self.assertEqual(remote.check_config(dict(s3, secret_key=''), s3)['secret_key'], 'secret')
        with self.assertRaises(remote.StorageError):  # A secret of one kind is not reused for another.
            remote.check_config(dict(dav, password=''), s3)
        known = remote.check_config(dict(sftp, known_hosts='nas ssh-ed25519 AAAA'))
        self.assertEqual(remote.check_config(sftp, known)['known_hosts'], 'nas ssh-ed25519 AAAA')
        self.assertEqual(remote.check_config(dict(sftp, host='other'), known)['known_hosts'], '')

    def test_after_backup_codes(self):
        database = self.folder / 'db.sqlite'
        with sqlite3.connect(database) as db:
            db.execute('CREATE TABLE system_setting (key TEXT, value TEXT)')
        path = str(self.archive(NAMES[0]))
        with mock.patch.object(remote, 'DATABASE', database), mock.patch.object(remote.time, 'sleep') as sleep, \
                mock.patch('builtins.print'):
            self.assertEqual(remote.main(['after-backup', path]), 3)
            with sqlite3.connect(database) as db:
                db.execute("INSERT INTO system_setting VALUES ('backup_remote', ?)", (json.dumps(self.configs()[0]),))
            self.assertEqual(remote.main(['after-backup', path]), 0)
            Store.fail = (500, b'')
            self.assertEqual(remote.main(['after-backup-once', path]), 1)
            sleep.assert_not_called()
            self.assertEqual(remote.main(['after-backup', path]), 1)
            self.assertEqual(sleep.call_count, 2)

    def test_prune_keeps_the_newest_and_everything_a_person_added(self):
        own = [self.archive(name) for name in (*NAMES, 'backup_20261226_020000.tar.gz')]
        kept = [self.archive(name) for name in ('backup_x_upload_0123456789abcdef.tar.gz', 'notes.txt', 'backup_1.tar.gz')]
        (self.folder / 'backup_20200101_000000.tar.gz').symlink_to(kept[1])
        remote.prune(self.folder, 2)
        left = {p.name for p in self.folder.iterdir()}
        self.assertEqual(left, {own[-1].name, own[-2].name, 'backup_20200101_000000.tar.gz', *(p.name for p in kept)})
        self.assertEqual(remote.prune(self.folder, 0), [])


class PageContractTests(unittest.TestCase):
    def test_the_page_and_the_server_name_an_archive_alike(self):
        """3.1.0-3.9.1: the server sent `name`, the page read `filename`, and
        delete, download, verify and restore of a listed copy never worked."""
        block = INSTALLER.split('def _list_backup_files(', 1)[1].split('items.sort(', 1)[0]
        sent = set(re.findall(r"^ +'(\w+)': ", block, re.M))
        page = (ROOT / 'frontend/src/pages/System.jsx').read_text(encoding='utf-8').split('function Backups()', 1)[1]
        self.assertLessEqual(set(re.findall(r'\br\.(\w+)', page)) - {'data'}, sent)
        fixtures = (ROOT / 'frontend/tests/fixtures.mjs').read_text(encoding='utf-8')
        sample = fixtures.split('const archive = ', 1)[1].split('});', 1)[0]
        self.assertEqual(set(re.findall(r'^  (\w+)[:,]', sample, re.M)), sent)

    def test_secrets_have_their_own_pages(self):
        hidden = INSTALLER.split('SECRET_SETTING_KEYS = {', 1)[1].split('}', 1)[0]
        for key in ('backup_remote', 'backup_remote_key', 'certificate_request'):
            self.assertIn(f"'{key}'", hidden)
            self.assertRegex(INSTALLER, rf"if normalized_key in \([^)]*'{key}'")


if __name__ == '__main__':
    unittest.main()
