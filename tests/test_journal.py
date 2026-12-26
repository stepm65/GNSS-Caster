"""The journal outside the caster: syslog messages, waiting, alerts, two retention periods."""
import logging
from pathlib import Path
import re
import socket
import threading
from types import SimpleNamespace
import unittest

SOURCE = (Path(__file__).resolve().parents[1] / 'gnss-caster-install.sh').read_text(encoding='utf-8')
BODY = SOURCE.split("cat > $APP/journal.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
DB = SimpleNamespace(session=SimpleNamespace(rollback=lambda: None))


def row(number, message='text', level='INFO', module='auth', ip=None, at=1_800_000_000):
    return {'id': number, 'level': level, 'module': module, 'message': message, 'timestamp': at, 'ip_address': ip}


class SyslogServer:
    """Reads octet-counted messages (RFC 6587)."""
    def __init__(self, port=0):
        self.got, self.open = [], []
        self.socket = socket.create_server(('127.0.0.1', port))
        self.port = self.socket.getsockname()[1]
        self.arrived = threading.Condition()
        threading.Thread(target=self.serve, daemon=True).start()

    def serve(self):
        while True:
            try:
                conn = self.socket.accept()[0]
            except OSError:
                return
            self.open.append(conn)
            threading.Thread(target=self.read, args=(conn,), daemon=True).start()

    def read(self, conn):
        with conn, conn.makefile('rb') as stream:
            while True:
                size = b''
                while (char := stream.read(1)) not in (b' ', b''):
                    size += char
                if not char:
                    return
                message = stream.read(int(size)).decode()
                with self.arrived:
                    self.got.append(message)
                    self.arrived.notify_all()

    def wait(self, count):
        with self.arrived:
            self.arrived.wait_for(lambda: len(self.got) >= count, 5)
        return [message.split(' - ', 2)[-1].split(' - ')[-1] for message in self.got]

    def close(self):
        try:
            self.socket.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.socket.close()
        for conn in self.open:
            try:
                conn.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


class JournalTests(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, logging.NOTSET)
        self.ns = {'__name__': 'journal'}
        exec(compile(BODY, 'journal.py', 'exec'), self.ns)
        self.clock = 100.0
        fake = SimpleNamespace(time=lambda: 1_800_000_000, monotonic=lambda: self.clock, sleep=lambda _: None)
        self.ns['time'] = fake
        self.rows, self.memory, self.written = [], [None], []
        self.watch = self.create()

    def create(self):
        watch = self.ns['JournalWatch']()
        watch._rows = lambda after, limit: [r for r in self.rows if r['id'] > after][:limit]
        def memory(value=None):
            if value is None:
                return self.memory[0]
            self.memory[0] = None if value < 0 else value
        watch._memory = memory
        watch._write = lambda level, message: self.written.append((level, message))
        return watch

    def server(self, port=0):
        server = SyslogServer(port)
        self.addCleanup(server.close)
        return server

    def config(self, port, **more):
        return self.ns['check_config']({'protocol': 'tcp', 'host': '127.0.0.1', 'port': port, **more})

    def look(self, config, watch=None):
        (watch or self.watch)._syslog(config, max([r['id'] for r in self.rows], default=0), DB)

    def test_message_is_rfc5424_and_fits(self):
        text = self.ns['format_entry'](row(1, 'Ошибка\n  станции', 'ERROR', 'station', '192.0.2.1'), 'мой host').decode()
        self.assertRegex(text, r'^<131>1 2027-01-15T08:00:00Z ----host gnss-caster - station - Ошибка станции ip=192\.0\.2\.1$')
        long = self.ns['format_entry'](row(1, 'ы' * 3000), 'h')
        self.assertLessEqual(len(long), 2048)
        self.assertTrue(long.decode().endswith('ы'))

    def test_settings(self):
        check, error = self.ns['check_config'], self.ns['JournalError']
        self.assertEqual(check({'protocol': 'tls', 'host': 'logs.example.com'})['port'], 6514)
        for good in ('10.0.0.1', 'fd00::1', 'log-1', 'logs.example.com.'):
            check({'host': good})
        for wrong in ({}, {'host': '-x'}, {'host': 'a b'}, {'host': 'a..b'}, {'host': 'h', 'port': 70000}, {'host': 'h', 'port': 'x'},
                      {'host': 'h', 'protocol': 'http'}, {'host': 'h', 'level': 'x'}, {'host': 'h', 'protocol': 'tls', 'ca': 'x'}, None):
            with self.subTest(wrong), self.assertRaises(error):
                check(wrong)

    def test_entries_wait_for_the_server_and_come_once(self):
        server = self.server()
        config = self.config(server.port)
        self.rows = [row(1, 'old')]
        self.look(config)  # Turned on: what was before is not poured out.
        self.rows += [row(2, 'two'), row(3, 'three')]
        self.look(config)
        self.assertEqual(server.wait(2), ['two', 'three'])
        server.close()
        self.rows.append(row(4, 'four'))
        self.clock += 1
        self.look(config)
        self.assertIn('unreachable', self.watch.state['error'])
        self.assertEqual(self.watch.state['waiting'], 1)
        self.look(config)  # Too early for another attempt.
        self.clock += 700
        self.look(config)
        self.look(config)
        self.assertEqual([level for level, _ in self.written], ['ERROR'])
        again = self.server(server.port)
        self.clock += 700
        self.look(config)
        self.assertEqual(again.wait(1), ['four'])
        self.assertEqual([level for level, _ in self.written], ['ERROR', 'INFO'])
        self.assertEqual(self.watch.state['error'], '')
        # A restart goes on from the remembered place.
        self.rows.append(row(5, 'five'))
        self.look(config, self.create())
        self.assertEqual(again.wait(2), ['four', 'five'])
        self.look(None)
        self.assertIsNone(self.memory[0])

    def test_only_chosen_levels_and_a_restored_database(self):
        server = self.server()
        config = self.config(server.port, level='problems')
        self.rows = [row(50)]
        self.look(config)
        self.rows += [row(51, 'info'), row(52, 'warning', 'WARNING')]
        self.look(config)
        self.assertEqual(server.wait(1), ['warning'])
        self.rows = [row(7, 'restored', 'ERROR')]
        self.look(config)
        self.rows.append(row(8, 'next', 'ERROR'))
        self.look(config)
        self.assertEqual(server.wait(2), ['warning', 'next'])

    def test_alerts(self):
        failed = 'Failed login attempt for user boss'
        alerts = lambda *rows: [options['event'] for _, options in self.watch.alerts(list(rows))]
        self.assertEqual(alerts(*[row(i, failed, 'WARNING', ip='192.0.2.1', at=i * 200) for i in range(9)]), [])
        self.assertEqual(alerts(*[row(i, failed, 'WARNING', ip=f'192.0.2.{i}') for i in range(9)]), [])
        self.assertEqual(alerts(*[row(i, failed, 'WARNING', ip='192.0.2.77') for i in range(5)]), ['notify_security'])
        self.assertEqual(alerts(row(1, 'Backup failed; x', 'ERROR'), row(2, 'New trouble', 'CRITICAL'), row(3, 'fine')),
                         ['notify_backup', 'notify_journal'])
        # These come with words and a switch of their own.
        self.assertEqual(alerts(row(1, 'Base station B is unavailable: x', 'ERROR'),
                                row(2, 'Base station B has sent no corrections for 10 min', 'ERROR'),
                                row(3, 'HTTPS certificate for d was not received: x', 'ERROR'),
                                row(4, 'Backup b.enc was not sent to outside storage: x', 'ERROR')), [])

    def test_installed_started_and_kept_apart_from_settings(self):
        self.assertIn('repair_installed_app_file_from_installer "journal.py"', SOURCE)
        self.assertIn('journal_watch.start(app)', SOURCE)
        self.assertRegex(SOURCE, r"if normalized_key in \([^)]*'journal_forward'")
        for key in ('notify_security', 'notify_journal', 'audit_retention'):
            self.assertEqual(len(re.findall(rf"^ +\('{key}', '\w+', '", SOURCE, re.M)), 2, key)


if __name__ == '__main__':
    unittest.main()
