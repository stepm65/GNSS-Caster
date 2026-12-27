"""Points a rover stood on and their plane coordinates."""
import logging
import math
import os
from pathlib import Path
import random
import tempfile
from types import SimpleNamespace
import unittest

SOURCE = (Path(__file__).resolve().parents[1] / 'gnss-caster-install.sh').read_text(encoding='utf-8')


def module(path):
    body = SOURCE.split(f"cat > $APP/{path} << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
    names = {'__name__': path}
    exec(compile(body, path, 'exec'), names)
    return names


def signed(body):
    value = 0
    for char in body:
        value ^= ord(char)
    return f'${body}*{value:02X}'


def gga(north=0.0, east=0.0, alt=200.0, quality=4, age=1.0, decimals=8):
    lat, lon = 53.36 + north / 111320, 83.79 + east / (111320 * math.cos(math.radians(53.36)))
    part = lambda value, width: f'{int(value):0{width}d}{value % 1 * 60:0{3 + decimals}.{decimals}f}'
    return signed(f'GNGGA,120000.00,{part(lat, 2)},N,{part(lon, 3)},E,{quality},30,0.6,{alt:.4f},M,-38.5,M,{age},0001')


class RoverPointTests(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, logging.NOTSET)
        self.ns = module('ntrip/points.py')
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder, self.clock = folder.name, 1000.0
        self.ns['time'] = SimpleNamespace(monotonic=lambda: self.clock, time=lambda: 1_800_000_000 + self.clock)
        self.store = self.create()
        random.seed(5)

    def create(self):
        store = self.ns['RoverPoints']()
        store.init_app(SimpleNamespace(config={'INSTANCE_DIR': self.folder}))
        return store

    def stay(self, north=0.0, seconds=20, step=1, **more):
        for _ in range(seconds // step):
            self.store.take(1, 'rover1', 7, gga(north + random.gauss(0, .004), random.gauss(0, .004), **more))
            self.clock += step

    def walk(self, start, end, seconds):
        for i in range(seconds):
            self.store.take(1, 'rover1', 7, gga(start + (end - start) * i / seconds))
            self.clock += 1

    def test_nothing_is_kept_until_it_is_turned_on(self):
        self.assertEqual(os.listdir(self.folder), [])  # Installer steps create the application as root.
        self.stay()
        self.assertEqual(self.store.points(), [])

    def test_a_stop_is_one_averaged_point_and_walking_is_none(self):
        self.store.configure(1, {'record': True, 'pole': '1,8'})
        self.walk(-30, 0, 25)
        self.assertEqual(self.store.points(), [])
        self.stay(seconds=7)
        self.assertEqual(len(self.store.points()), 1)  # Already on disk while standing.
        self.stay(seconds=40)
        self.walk(1, 30, 20)
        self.stay(north=30)
        second, first = self.store.points()
        self.assertEqual((first['name'], second['name'], first['pole']), ('1', '2', 1.8))
        self.assertGreaterEqual(first['readings'], 46)
        self.assertLess(abs(first['lat'] - 53.36) * 111320, 0.004)
        self.assertLess(first['spread'], 0.01)

    def test_poor_readings_make_no_point(self):
        self.store.configure(1, {'record': True})
        for north, more in ((0, {'quality': 5}), (10, {'quality': 1}), (20, {'age': 30}), (30, {'decimals': 4})):
            self.stay(north=north, seconds=30, **more)
        self.assertEqual(self.store.points(), [])
        self.assertEqual(self.store.live(1, True)['problem'], 'coarse')
        self.assertEqual(self.store.live(1, False)['problem'], 'offline')

    def test_short_loss_and_an_outlier_do_not_split_a_point(self):
        self.store.configure(1, {'record': True})
        self.stay(seconds=8)
        self.stay(seconds=5, quality=5)
        self.stay(north=.4, seconds=1)
        self.stay(seconds=8)
        self.assertEqual(len(self.store.points()), 1)
        self.clock += 100
        self.stay(seconds=8)
        self.assertEqual(len(self.store.points()), 2)

    def test_damaged_lines_and_a_broken_disk_are_harmless(self):
        parse = self.ns['parse_gga']
        good = gga()
        for line in ('', 'x', '$GNGGA*00', good[:-1], good[:30], good.replace(',4,', ',5,', 1), signed('GNGGA,1,99.9,N,,E,4,1,1,1,M,1,M,1,1')):
            self.assertIsNone(parse(line), line)
        self.assertEqual(parse(signed('GNGGA,1,,,,,0,,,,M,,M,,')), {'quality': 0})
        self.store.configure(1, {'record': True})
        self.store.path = '/proc/none/x'
        self.stay()

    def test_names_settings_and_a_restart(self):
        self.store.configure(1, {'record': True, 'pole': 2})
        for wrong in ({'hold': 0}, {'pole': 'x'}, {'spread': 9}, {'pole': float('nan')}):
            with self.subTest(wrong), self.assertRaises(ValueError):
                self.store.configure(1, wrong)
        self.stay()
        number = self.store.points()[0]['id']
        self.assertTrue(self.store.rename(number, {'name': ' T\n1 ', 'code': 'угол'}))
        self.assertFalse(self.store.rename(999, {'name': 'x'}))
        with self.assertRaises(ValueError):
            self.store.rename(number, {'name': ' '})
        self.store = self.create()
        self.assertEqual(self.store.settings(1)['pole'], 2)
        self.assertEqual((self.store.points()[0]['name'], self.store.points()[0]['code']), ('T1', 'угол'))
        self.store.forget_rover(1)
        self.assertEqual((len(self.store.points()), self.store.settings(1)['record']), (1, False))

    def test_installed_and_wired(self):
        for path in ('ntrip/points.py', 'geo.py'):
            self.assertIn(f'repair_installed_app_file_from_installer "{path}"', SOURCE)
        self.assertEqual(SOURCE.count('/rover_points.sqlite" '), SOURCE.count('/rover_history.sqlite" '))
        self.assertIn('rover_points.take(rover_id, rover_username, base_station_id, text_line)', SOURCE)


class CoordinateTests(unittest.TestCase):
    def setUp(self):
        self.geo = module('geo.py')

    def place(self, system, *position, **more):
        return self.geo['convert'](self.geo['check_system']({'system': system, **more}), *position)

    def test_against_proj(self):
        """Reference values: PROJ 9.8.1, EPSG:5044 and the published zones."""
        for system, x, y in REFERENCE:
            place = self.place(system, 53.35, 83.78, 200.0)
            self.assertAlmostEqual(place[0], x, 3, system)
            self.assertAlmostEqual(place[1], y, 3, system)
            self.assertEqual(place[2], 200.0)
        self.assertIsNone(self.place('wgs84', 53, 83, 0))

    def test_own_zone_equals_the_ready_one_and_the_shift_is_added(self):
        own = self.place('custom', 53.35, 83.78, 200.0, lon0=82 + 28 / 60, x0='-5312900,56', y0=2300000, dx=1, dy=-2, dh=.5)
        ready = self.place('msk22-2', 53.35, 83.78, 200.0)
        for value, other, shift in zip(own, ready, (1, -2, .5)):
            self.assertAlmostEqual(value - other, shift, 6)

    def test_regional_zones(self):
        zones = {key: value for key, value in self.geo['SYSTEMS'].items() if key.startswith('msk')}
        self.assertGreater(len(zones), 200)
        self.assertEqual(len({value['name'] for value in zones.values()}), len(zones))
        for key, value in zones.items():
            with self.subTest(key):
                self.assertTrue(20 < value['lon0'] < 190 and value['region'])
                # Halfway to the next zone, the Y coordinate keeps the number of the zone.
                place = self.place(key, 56.0, value['lon0'] + 1.4, 100.0)
                self.assertEqual(place[1] // 1e6, value['y0'] // 1e6)
                self.assertAlmostEqual(place[1] - value['y0'], 87400, delta=600)
        for key, name, lon0, x0, y0 in (('msk83-7', 'МСК-83, зона 7', 68 + 2 / 60, -6511057.628, 7400000),
                                        ('msk54-4', 'МСК-54, зона 4', 83 + 44 / 60, -5612900.566, 4250000),
                                        ('msk40-1', 'МСК-40', 35 + 29 / 60, -5612900.566, 1250000)):
            self.assertEqual(zones[key]['name'], name)
            for field, value in (('lon0', lon0), ('x0', x0), ('y0', y0)):
                self.assertAlmostEqual(zones[key][field], value, 6)

    def test_wrong_settings(self):
        for wrong in ({'system': 'x'}, {'system': 'custom', 'lon0': 500}, {'system': 'utm', 'dx': 'a'}, {'system': 'utm', 'dh': 1e9},
                      {'system': 'utm', 'dx': 'nan'}):
            with self.subTest(wrong), self.assertRaises(ValueError):
                self.geo['check_system'](wrong)


REFERENCE = (
    ('msk22-1', 609391.9886, 1587201.3333),
    ('msk22-2', 601515.6225, 2387491.9817),
    ('msk22-3', 602036.5216, 3187713.6750),
    ('sk42', 5917216.7961, 14685146.0707),
    ('utm', 5914808.9656, 685033.7828),
)


if __name__ == '__main__':
    unittest.main()
