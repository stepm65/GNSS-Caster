"""Measurements of a base: the frames that are kept and the file RINEX made from them."""
import gzip
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace as NS

from test_rover_points import module

LIGHT_MS = 299792.458
SUNDAY = 1_798_934_400 - 18         # 3 January 2027, 0:00 of GPS time, in Unix time


class Writer:
    def __init__(self):
        self.value, self.size = 0, 0

    def put(self, count, value):
        self.value, self.size = self.value << count | value & ((1 << count) - 1), self.size + count
        return self

    def frame(self):
        spare = -self.size % 8
        body = (self.value << spare).to_bytes((self.size + spare) // 8, 'big')
        return bytes([0xD3, len(body) >> 8, len(body) & 255]) + body + b'\0\0\0'


def msm(number, epoch, satellites, signals, metres, hertz, lock=9, half=0, extra=0):
    """A message where every satellite is `metres` away on every signal."""
    sort, out = number % 10, Writer()
    out.put(12, number).put(12, 7).put(30, epoch).put(19, 0)
    out.put(64, sum(1 << (64 - s) for s in satellites)).put(32, sum(1 << (32 - s) for s in signals)).put(len(satellites) * len(signals), -1)
    ms = metres / LIGHT_MS
    rough = int(ms * 1024) / 1024
    near, turn, held, power, unit_near, unit_turn, unit_power = module('rtcm/rinex.py')['FINE'][sort]
    for _ in satellites:
        out.put(8, int(rough))
    if sort in (5, 7):
        for _ in satellites:
            out.put(4, extra)
    for _ in satellites:
        out.put(10, round(rough % 1 * 1024))
    if sort in (5, 7):
        for _ in satellites:
            out.put(14, -100)
    cells = range(len(satellites) * len(signals))
    for count, value in ((near, round((ms - rough) / unit_near)), (turn, round((ms - rough) / unit_turn)), (held, lock), (1, half), (power, round(45 / unit_power))):
        for _ in cells:
            out.put(count, value)
    if sort in (5, 7):
        for _ in cells:
            out.put(15, 5000)
    return out.frame()


class RinexTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.ns = module('rtcm/rinex.py')
        self.recorder = self.ns['Recorder']()
        self.recorder.init_app(NS(config={'INSTANCE_DIR': folder.name}))

    def file(self, frames, **about):
        path = self.folder / 'frames'
        path.write_bytes(b''.join(struct.pack('>I', int(wall)) + frame for wall, frame in frames))
        lines = []
        self.ns['convert'](path, lines.append, {'marker': 'BASE', 'interval': 1, **about})
        return ''.join(lines)

    def test_all_kinds_of_messages_give_the_same_distance(self):
        for sort in (4, 5, 6, 7):
            with self.subTest(sort):
                text = self.file([(SUNDAY + 5, msm(1070 + sort, 5000, [3, 31], [2, 15], 21_000_123.456, 0))])
                row = text.split('END OF HEADER\n')[1].splitlines()
                self.assertEqual(row[0], '> 2027 01 03 00 00  5.0000000  0  2')
                self.assertEqual((row[1][:3], row[2][:3]), ('G03', 'G31'))
                self.assertAlmostEqual(float(row[1][3:17]), 21_000_123.456, delta=0.02 if sort in (4, 5) else 0.002)
                self.assertAlmostEqual(float(row[1][19:33]), 21_000_123.456 * 1575.42e6 / 299792458, delta=0.01)
                self.assertEqual(float(row[1][51:65]), 45)
                if sort in (5, 7):
                    self.assertAlmostEqual(float(row[1][35:49]), 99.5 * 1575.42e6 / 299792458, delta=0.001)
                self.assertIn('G    8 C1C L1C D1C S1C C2S L2S D2S S2S', text)

    def test_times_of_the_systems_meet(self):
        moscow = (5 - 18 + 10800) * 1000
        frames = [(SUNDAY + 5, msm(1077, 5000, [1], [2], 2.1e7, 0)), (SUNDAY + 5, msm(1087, moscow, [4], [2], 2e7, 0, extra=13)),
                  (SUNDAY + 5, msm(1097, 5000, [2], [2], 2.5e7, 0)), (SUNDAY + 5, msm(1127, 604_791_000, [6], [2], 2.2e7, 0)), (SUNDAY + 5, msm(1107, 5000, [4], [2], 3.7e7, 0))]
        text = self.file(frames)
        self.assertEqual(text.count('\n> '), 1)
        self.assertEqual([line[:3] for line in text.split('\n> ')[1].splitlines()[1:]], ['G01', 'R04', 'E02', 'C06', 'S23'])
        self.assertIn('  1 R04  6', text)
        self.assertIn('2027     1     3     0     0    5.0000000     GPS         TIME OF FIRST OBS', text)
        # The day of Moscow changes three hours before; the week of GPS at midnight.
        moment = self.ns['moment']
        for shift in range(0, 604800, 7201):
            wall = SUNDAY + shift
            self.assertEqual(moment('G', shift * 1000, wall + 1), moment('R', ((shift - 18 + 10800) // 86400 % 7) << 27 | (shift - 18 + 10800) % 86400 * 1000, wall - 1))

    def test_a_break_of_the_phase_is_marked(self):
        frames = [(SUNDAY + i, msm(1074, i * 1000, [1], [2], 2.1e7, 0, lock=lock, half=half)) for i, (lock, half) in enumerate(((9, 0), (9, 0), (2, 0), (9, 1)))]
        self.assertEqual([line[33:34].strip() for line in self.file(frames).splitlines() if line.startswith('G01')], ['', '', '1', '2'])

    def test_glonass_without_a_channel_has_no_phase(self):
        moscow = (5 - 18 + 10800) * 1000
        frame = msm(1084, moscow, [4], [2], 2e7, 0)
        line = next(line for line in self.file([(SUNDAY + 5, frame)]).splitlines() if line.startswith('R04 20') or line.startswith('R04  20'))
        self.assertEqual(line[19:33].strip(), '')
        channel = Writer().put(12, 1020).put(6, 4).put(5, 13).put(100, 0).frame()
        line = [line for line in self.file([(SUNDAY + 4, channel), (SUNDAY + 5, frame)]).splitlines() if line.startswith('R04')][-1]
        self.assertAlmostEqual(float(line[19:33]), 2e7 * 1605.375e6 / 299792458, delta=0.01)

    def test_a_strange_or_cut_recording(self):
        with self.assertRaisesRegex(ValueError, 'no measurements'):
            self.file([(SUNDAY, Writer().put(12, 1230).put(40, 0).frame())])
        good = msm(1077, 5000, [1], [2], 2.1e7, 0)
        self.assertEqual(self.file([(SUNDAY + 5, Writer().put(12, 1077).put(42, 5000).put(19, 0).put(64, 1 << 63).put(32, 1 << 30).frame()), (SUNDAY + 5, good)]).count('\n> '), 1)
        path = self.folder / 'cut'
        path.write_bytes(struct.pack('>I', SUNDAY) + good + struct.pack('>I', SUNDAY) + good[:9])
        self.assertEqual(len(list(self.ns['stored'](path))), 1)

    def test_a_recording_goes_on_after_a_restart(self):
        take, clock = self.recorder.take, [int(time.time())]
        self.ns['time'] = NS(time=lambda: clock[0], gmtime=time.gmtime, strftime=time.strftime, sleep=lambda seconds: time.sleep(0.01) if seconds < 1 else time.sleep(3600))
        take(3, b'nothing goes on')
        for wrong in ((7, 1), (30, 5), (None, None)):
            with self.assertRaisesRegex(ValueError, 'Invalid interval'):
                self.recorder.start(3, 'B', *wrong, {})
        name = self.recorder.start(3, 'База', 30, 1, {'receiver': 'UM980'})
        with self.assertRaisesRegex(ValueError, 'already'):
            self.recorder.start(3, 'B', 30, 1, {})
        week = lambda: (clock[0] - 315_964_800 + 18) % 604800 * 1000
        for _ in range(90):
            take(3, msm(1077, week(), [1], [2], 2.1e7, 0))
            take(4, msm(1077, week(), [1], [2], 2.1e7, 0))
            take(3, Writer().put(12, 1005).put(140, 5).frame())
            take(3, b'\xd3')        # never fails
            clock[0] += 1
        item, = self.recorder.items()
        self.assertEqual((item['epochs'], item['title'], item['ended']), (3, 'База', 0))
        with self.assertRaisesRegex(ValueError, 'stop the recording'):
            self.recorder.remove(name)
        path, _item = self.recorder.source(name)
        self.assertEqual(len([1 for _wall, frame in self.ns['stored'](path) if self.ns['kind'](frame) == 1005]), 2)
        with open(path, 'ab') as handle:
            handle.write(b'half of a frame')
        whole = os.path.getsize(path) - 15
        again = self.ns['Recorder']()
        again.folder = self.recorder.folder
        again.resume()
        self.assertEqual(os.path.getsize(path), whole)
        for _ in range(30):
            again.take(3, msm(1077, week(), [1], [2], 2.1e7, 0))
            clock[0] += 1
        self.assertTrue(again.stop(3))
        self.assertFalse(again.stop(3))
        item, = again.items()
        self.assertEqual((item['epochs'], item['ended'] > 0), (4, True))
        # It was over while the caster was off.
        name_2 = again.start(3, 'B', 1, 1, {})
        clock[0] += 9000
        third = self.ns['Recorder']()
        third.folder = self.recorder.folder
        third.resume()
        self.assertEqual([bool(item['ended']) for item in third.items()], [True, True])
        self.assertTrue(third.remove(name) and third.remove(name_2))
        self.assertEqual((third.items(), third.remove(name)), ([], False))
        for wrong in ('../../etc/passwd', '', '20270101_000000_1/..'):
            with self.assertRaisesRegex(ValueError, 'Invalid recording'):
                third.remove(wrong)

    def test_the_file_is_made_by_a_program_of_its_own(self):
        script = self.folder / 'rinex.py'
        script.write_text(module.__globals__['SOURCE'].split("cat > $APP/rtcm/rinex.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0], encoding='utf-8')
        frames = self.folder / 'frames'
        frames.write_bytes(struct.pack('>I', SUNDAY + 5) + msm(1077, 5000, [1], [2], 2.1e7, 0))
        run = lambda path: subprocess.run([sys.executable, '-I', script, path], input=json.dumps({'marker': 'OMEGA', 'interval': 30}).encode(), capture_output=True, timeout=30)
        text = gzip.decompress(run(frames).stdout).decode('ascii')
        self.assertIn('OMEGA', text)
        self.assertTrue(all(len(line) <= 80 for line in text.split('END OF HEADER')[0].splitlines()))
        frames.write_bytes(b'')
        self.assertEqual((run(frames).stdout, run(frames).returncode), (b'', 3))
        self.assertEqual([self.ns['antenna_name'](item) for item in ('hxccgx601a   hxcs', 'HXCCGX601A', '')], ['HXCCGX601A      HXCS', 'HXCCGX601A      NONE', ''])
        name = self.ns['file_name']({'first': (SUNDAY + 18 - 315_964_800) * 1000, 'last': (SUNDAY + 18 - 315_964_800 + 21600) * 1000, 'interval': 30}, 'Om-1')
        self.assertEqual(name, 'OM1000XXX_R_20270030000_06H_30S_MO.rnx.gz')


if __name__ == '__main__':
    unittest.main()
