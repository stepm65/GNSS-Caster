"""Correction quality, silence alerts and outside monitoring: the embedded module."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
import logging
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SOURCE = (Path(__file__).resolve().parents[1] / 'gnss-caster-install.sh').read_text(encoding='utf-8')
START = 1_800_000_000


class QualityTests(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, logging.NOTSET)
        body = SOURCE.split("cat > $APP/quality.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
        self.ns = {'__name__': 'quality'}
        exec(compile(body, 'quality.py', 'exec'), self.ns)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name
        self.now, self.clock = START, 5.0
        for name, value in (('time', lambda: self.now), ('monotonic', lambda: self.clock)):
            item = patch.object(self.ns['time'], name, value)
            item.start()
            self.addCleanup(item.stop)
        self.monitor = self.create()

    def create(self):
        monitor = self.ns['QualityMonitor']()
        monitor.init_app(SimpleNamespace(config={'INSTANCE_DIR': self.folder}))
        return monitor

    def look(self, fresh=True, station=1, **extra):
        return {'id': station, 'name': f'Base {station}', 'fresh': fresh, 'satellites': 20, 'hdop': 0.8,
                'offset_m': 0.1, 'rovers': 0, **extra}

    def pass_time(self, seconds, fresh=True, judge=False, **extra):
        events = []
        for _ in range(seconds // 15):
            self.monitor.record([self.look(fresh, **extra)], 15)
            if judge:
                events += self.monitor.judge([self.look(fresh, **extra)], 600)
            self.now += 15
            self.clock += 15
        return events

    def test_results_of_root_jobs_become_entries_once(self):
        told, monitor = [], self.monitor
        monitor.journal = lambda *entry, at=0: told.append((entry, at))
        paths = {name: os.path.join(self.folder, name) for name in ('backup', 'remote', 'certificate')}
        monitor.RESULTS = tuple((name, paths[name], field) for name, _, field in monitor.RESULTS)

        def leave(job, **state):
            Path(paths[job]).write_text(json.dumps(state), encoding='utf-8')
            monitor.collect_results()

        leave('backup', at=START - 90000, ok=True, name='old')  # Before this version: not news.
        self.assertEqual(told, [])
        leave('backup', at=START, ok=False)
        monitor.collect_results()
        self.assertEqual([entry[0] for entry, _ in told], ['ERROR'])
        leave('remote', attempt_at=START, filename='b.enc', error='code 403')
        leave('certificate', finished_at=START, action='test', status='failed', message='x')
        leave('certificate', finished_at=START + 1, action='renew', status='failed', message='a\nb', domain='d.example')
        self.assertEqual([entry[2] for entry, _ in told[1:]], [
            'Backup b.enc was not sent to outside storage: code 403',
            'HTTPS certificate for d.example was not received: a b'])
        for broken in ('[1]', 'text', '{"at": "x"}', '{}'):
            Path(paths['backup']).write_text(broken, encoding='utf-8')
            monitor.collect_results()
        self.assertEqual(len(told), 3)

    def test_configuring_opens_nothing(self):
        self.assertEqual(os.listdir(self.folder), [])

    def test_report_shares_worst_values_and_breaks(self):
        self.pass_time(900)
        self.pass_time(300, satellites=6, hdop=4.5, offset_m=2.5)
        self.pass_time(600, fresh=False, satellites=None, hdop=None, offset_m=None)
        self.now += 1200
        self.pass_time(600)
        self.monitor.flush()
        report = self.monitor.report(1, 24)
        self.assertEqual(report['availability'], 75.0)
        self.assertEqual(report['observed_seconds'], 2400)
        self.assertEqual([(b['kind'], b['seconds']) for b in report['breaks']], [('caster', 1200), ('station', 600)])
        self.assertEqual(min(p['satellites'] for p in report['points'] if p['satellites'] is not None), 6)
        self.assertEqual(max(p['hdop'] for p in report['points'] if p['hdop'] is not None), 4.5)
        self.assertIsNone([p for p in report['points'] if p['availability'] == 0][0]['satellites'])

    def test_long_periods_are_thinned_and_keep_the_worst(self):
        with self.monitor._database() as conn:
            conn.executemany('INSERT INTO quality VALUES (1,?,300,?,20,1,0.1,0)',
                             [(START - i * 300, 0 if i == 5000 else 300) for i in range(1, 90 * 288)])
        report = self.monitor.report(1, 2160)
        self.assertLessEqual(len(report['points']), 290)
        self.assertLess(min(p['availability'] for p in report['points']), 100)
        self.assertEqual(report['break_count'], 1)

    def test_restart_within_a_step_adds_to_the_row(self):
        self.pass_time(60)
        self.monitor.flush()
        self.monitor = self.create()
        self.pass_time(60, fresh=False, satellites=None)
        self.monitor.flush()
        row, = self.monitor.rows(1, 0)
        self.assertEqual((row['seen'], row['good'], row['satellites']), (120, 60, 20))

    def test_silence_is_reported_once_and_so_is_the_return(self):
        self.assertEqual(self.pass_time(300, judge=True), [])
        self.assertEqual(self.pass_time(540, fresh=False, judge=True), [])
        self.assertEqual(self.pass_time(3600, fresh=False, judge=True), [('silent', 'Base 1', 10)])
        kind, name, minutes = self.pass_time(60, judge=True)[0]
        self.assertEqual((kind, name), ('back', 'Base 1'))
        self.assertAlmostEqual(minutes, 69, delta=1)

    def test_restart_neither_repeats_nor_forgets(self):
        self.pass_time(60, judge=True)
        self.pass_time(900, fresh=False, judge=True)
        self.monitor = self.create()
        self.monitor.load_state()
        self.assertEqual(self.pass_time(1800, fresh=False, judge=True), [])
        self.assertEqual(self.pass_time(30, judge=True)[0][0], 'back')

    def test_station_silent_after_a_restart_is_reported(self):
        self.pass_time(60, judge=True)
        self.monitor = self.create()
        self.monitor.load_state()
        self.assertEqual(self.pass_time(900, fresh=False, judge=True)[0][0], 'silent')

    def test_clock_jump_does_not_raise_an_alarm(self):
        self.pass_time(60, judge=True)
        self.now += 10 ** 7
        self.assertEqual(self.pass_time(300, fresh=False, judge=True), [])

    def test_station_that_never_worked_is_not_reported(self):
        self.assertEqual(self.pass_time(3600, fresh=False, judge=True), [])
        self.assertFalse(self.monitor.all_sending())

    def test_deleted_station_leaves_nothing(self):
        self.pass_time(600, judge=True)
        self.monitor.judge([], 600)
        self.assertEqual(self.monitor.rows(1, 0), [])
        self.assertEqual(self.create()._known, {})

    def test_broken_file_never_raises_into_the_watch(self):
        Path(self.monitor.path).write_bytes(b'not a database' * 100)
        self.monitor.load_state()
        self.pass_time(600, judge=True)
        self.monitor.flush()
        self.assertEqual(self.monitor.day_availability(), {})
        with self.assertRaises((OSError, sqlite3.Error)):
            self.monitor.report(1, 24)

    def test_outside_call_accepts_only_success_and_never_tells_the_address(self):
        seen = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append(self.path)
                code = {'/ok-secret': 200, '/moved-secret': 302}.get(self.path, 404)
                self.send_response(code)
                if code == 302:
                    self.send_header('Location', '/ok-secret')
                self.end_headers()

            def log_message(self, *args):
                pass

        server = HTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}'
        with patch.dict(os.environ, {'no_proxy': '127.0.0.1'}):
            self.assertEqual(self.monitor.call_once(base + '/ok-secret'), '')
            self.assertEqual(self.monitor.heartbeat['last_success'], START)
            self.assertIn('302', self.monitor.call_once(base + '/moved-secret'))
            self.assertIn('404', self.monitor.call_once(base + '/gone-secret'))
            self.assertEqual(self.monitor.call_once('http://127.0.0.1:1/secret'), 'The monitoring service is unreachable')
        self.assertEqual(seen, ['/ok-secret', '/moved-secret', '/gone-secret'])
        self.assertNotIn('secret', str(self.monitor.heartbeat))

    def test_installer_carries_the_module_its_file_and_settings(self):
        self.assertEqual(SOURCE.count('/quality.sqlite" "'), 3)
        self.assertIn('repair_installed_app_file_from_installer "quality.py"', SOURCE)
        for key in ('notify_station_silent', 'silence_minutes', 'heartbeat_url', 'heartbeat_requires_corrections'):
            self.assertEqual(SOURCE.count(f"                    ('{key}', '"), 2, key)
        secrets = SOURCE.split('SECRET_SETTING_KEYS = {', 1)[1].split('}', 1)[0]
        self.assertIn("'heartbeat_url'", secrets)


if __name__ == '__main__':
    unittest.main()
