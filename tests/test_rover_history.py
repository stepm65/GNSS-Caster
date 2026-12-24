"""Rover session history: the embedded module against a real SQLite file."""
import logging
import os
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SOURCE = (Path(__file__).resolve().parents[1] / 'gnss-caster-install.sh').read_text(encoding='utf-8')


class RoverHistoryTests(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, logging.NOTSET)
        body = SOURCE.split("cat > $APP/ntrip/history.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
        self.ns = {'__name__': 'history'}
        exec(compile(body, 'ntrip/history.py', 'exec'), self.ns)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name
        self.now = 1_800_000_000
        clock = patch.object(self.ns['time'], 'time', lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.history = self.create()

    def create(self):
        history = self.ns['RoverHistory']()
        history.init_app(SimpleNamespace(config={'INSTANCE_DIR': self.folder}))
        return history

    def begin(self, rover_id=1, mountpoint='BASE'):
        return self.history.begin(rover_id, f'rover{rover_id}', mountpoint, 7, '203.0.113.5')

    def test_configuring_opens_nothing(self):
        # Installer steps create the application as root.
        self.assertEqual(os.listdir(self.folder), [])

    def test_session_records_time_volume_and_reason(self):
        session = self.begin()
        self.now += 3600
        self.assertTrue(self.history.rows(0)[0]['open'])
        self.assertEqual(self.history.rows(0)[0]['seconds'], 3600)
        self.history.end(session, 'rover', 5000)
        self.now += 100
        row, = self.history.rows(0)
        self.assertEqual((row['open'], row['seconds'], row['bytes'], row['reason'], row['breaks']),
                         (False, 3600, 5000, 'rover', 0))

    def test_quick_return_is_a_break_and_not_a_new_session(self):
        first = self.begin()
        self.now += 600
        self.history.end(first, 'lost', 100)
        self.now += 60
        self.assertEqual(self.begin(), first)
        self.now += 300
        self.history.end(first, 'rover', 50)
        row, = self.history.rows(0)
        self.assertEqual((row['breaks'], row['pause'], row['seconds'], row['bytes']), (1, 60, 900, 150))

    def test_later_return_other_mountpoint_and_other_rover_are_separate(self):
        self.history.end(self.begin(), 'rover', 0)
        self.begin(mountpoint='OTHER')
        self.begin(rover_id=2)
        self.now += 601
        self.begin()
        self.assertEqual(len(self.history.rows(0)), 4)
        self.assertEqual(len(self.history.rows(0, rover_id=1)), 3)

    def test_two_connections_of_one_rover_do_not_share_a_row(self):
        self.assertNotEqual(self.begin(), self.begin())

    def test_restart_closes_open_sessions_at_the_last_known_moment(self):
        session = self.begin()
        self.now += 400
        self.history.keep([session, None])
        self.now += 5000
        after = self.create()
        after.recover()
        row, = after.rows(0)
        self.assertEqual((row['open'], row['seconds'], row['reason']), (False, 400, 'caster'))

    def test_open_sessions_are_noted_right_after_boot_and_then_rarely(self):
        session = self.begin()
        boot = 5.0
        with patch.object(self.ns['time'], 'monotonic', lambda: boot):
            for boot, expected in ((5.0, 60), (200.0, 60), (400.0, 180)):
                self.now += 60
                self.history.keep([session])
                self.assertEqual(self.history.rows(0)[0]['last_seen'], 1_800_000_000 + expected)

    def test_old_and_excess_rows_are_removed(self):
        self.history.end(self.begin(), 'rover', 0)
        self.now += 366 * 86400
        for rover in range(1, 5):
            self.begin(rover_id=rover)
        self.history.MAX_ROWS = 3
        self.history.recover()
        self.assertEqual(sorted(r['rover_id'] for r in self.history.rows(0)), [2, 3, 4])

    def test_unavailable_file_never_raises_into_the_stream(self):
        for broken in ('/proc/none/rover_history.sqlite', os.path.join(self.folder, 'bad')):
            Path(self.folder, 'bad').write_bytes(b'not a database' * 100)
            self.history.path = broken
            self.history._ready = False
            self.assertIsNone(self.begin())
            self.history.recover()
            self.history.keep([1])
            self.history.end(1, 'rover', 1)
            self.history.end(None, 'rover', 1)
            with self.assertRaises((OSError, sqlite3.Error)):
                self.history.rows(0)

    def test_deleted_file_is_created_again(self):
        self.begin()
        os.unlink(self.history.path)
        self.assertIsNotNone(self.begin())
        self.assertEqual(len(self.history.rows(0)), 1)

    def test_service_can_write_after_repair(self):
        self.assertEqual(SOURCE.count('/rover_history.sqlite" "'), 3)
        self.assertIn('repair_installed_app_file_from_installer "ntrip/history.py"', SOURCE)


if __name__ == '__main__':
    unittest.main()
