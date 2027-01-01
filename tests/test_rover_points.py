"""Points a rover stood on and their plane coordinates."""
import json
import logging
import math
import os
from pathlib import Path
import random
import tempfile
from types import SimpleNamespace
import time
import unittest
from unittest.mock import patch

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

    @staticmethod
    def surpad(second, north=0.0, quality=4):
        """The line SurPad and its variants (UniFix, SurvX) send every five seconds."""
        lat, lon = 53.36 + north / 111320, 83.79 + second * 1e-10
        return signed(f'GPGGA,1200{second % 60:02d},{int(lat):02d}{lat % 1 * 60:.8f},N,{int(lon):03d}{lon % 1 * 60:.8f},E,'
                      f'{quality},030,0.6,134.581,M,0.00,M,1,1') + '\r\n'

    def test_surpad_sends_rarely_and_repeats_itself_when_the_receiver_is_lost(self):
        self.store.configure(1, {'record': True, 'pole': 2.086})
        for second in range(0, 20, 5):
            self.store.take(1, 'rover1', 7, self.surpad(second).strip())
            self.clock += 5
        point, = self.store.points()
        self.assertEqual((point['readings'], point['alt'], point['geoid']), (3, 134.581, 0))
        self.assertEqual(self.store.live(1, True)['fix']['quality'], 4)
        for _ in range(12):  # Walking away without Bluetooth: the same line again and again.
            self.store.take(1, 'rover1', 7, self.surpad(20, north=50).strip())
            self.clock += 5
        self.assertEqual(len(self.store.points()), 1)
        self.assertEqual(self.store.live(1, True)['problem'], 'no_position')

    def test_damaged_lines_and_a_broken_disk_are_harmless(self):
        parse = self.ns['parse_gga']
        good = gga()
        for line in ('', 'x', '$GNGGA*00', good[:-1], good[:30], good.replace(',4,', ',5,', 1), signed('GNGGA,1,99.9,N,,E,4,1,1,1,M,1,M,1,1')):
            self.assertIsNone(parse(line), line)
        self.assertEqual(parse(signed('GNGGA,1,,,,,0,,,,M,,M,,')), {'quality': 0})
        self.store.configure(1, {'record': True})
        self.store.path = '/proc/none/x'
        self.stay()

    def test_both_coordinates_must_be_fine(self):
        parse = self.ns['parse_gga']
        line = gga().split('*')[0][1:].split(',')
        def fix(**fields):
            return parse(signed(','.join(fields.get(f'f{i}', value) for i, value in enumerate(line))))
        self.assertEqual(fix()['decimals'], 8)
        self.assertEqual(fix(f4=line[4][:-7])['decimals'], 1)
        self.assertEqual(fix(f2=line[2][:-3])['decimals'], 5)
        for wrong in ({'f3': ''}, {'f3': 'X'}, {'f5': 'N'}, {'f10': 'F'}):
            self.assertIsNone(fix(**wrong), wrong)
        self.assertIsNone(fix(f13='')['age'])
        self.assertIsNone(fix(f13='-1')['age'])

    def test_unknown_age_stays_unknown_and_heights_have_their_spread(self):
        self.store.configure(1, {'record': True})
        for second in range(20):
            self.stay(seconds=1, alt=200.0 + 0.01 * (second % 2), age='')
        self.store.gone(1)
        point = self.store.points()[0]
        self.assertIsNone(point['age'])
        self.assertAlmostEqual(point['spread_h'], 0.005, places=4)
        self.assertLess(point['spread'], 0.01)

    def test_a_file_of_an_earlier_version_is_extended(self):
        import sqlite3
        self.store.configure(1, {'record': True})
        with sqlite3.connect(self.store.path) as db:
            db.execute('ALTER TABLE point DROP COLUMN spread_h')
        db.close()
        self.store = self.create()
        self.stay()
        self.assertIsNotNone(self.store.points()[0]['spread_h'])

    def test_all_points_can_be_read_in_parts_and_counted(self):
        with self.store._database() as db:
            db.executemany("INSERT INTO point(rover_id,rover,name,started,ended,lat,lon,alt,geoid,pole,readings,spread)"
                           " VALUES (?,'r',?,?,1,1,1,1,1,1,3,0)", [(i % 2, str(i), 100 + i // 3) for i in range(1000)])
        parts = [row['id'] for skip in range(0, 1000, 70) for row in self.store.points(limit=70, skip=skip)]
        self.assertEqual((len(parts), len(set(parts))), (1000, 1000))
        self.assertEqual((self.store.count(), self.store.count(rover_id=1), self.store.count(400)), (1000, 500, 100))

    # -- objects and lines ------------------------------------------------
    def put(self, *rows):
        """(name, code, started, north) as points of rover 1 without an object."""
        with self.store._database() as db:
            db.executemany("INSERT INTO point(rover_id,rover,name,code,started,ended,lat,lon,alt,geoid,pole,readings,spread)"
                           " VALUES (1,'r',?,?,?,?,?,83,200,0,2,9,0.01)",
                           [(name, code, at, at + 20, 53 + north / 111320) for name, code, at, north in rows])
        self.store = self.create()

    def add(self, at, north, rover=1):
        """A new point as the caster saves it; returns its object."""
        with self.store._database() as db:
            place = {'lat': 53 + north / 111320, 'lon': 83.0}
            number = self.store._object_for(db, rover, at, place, 50.0)
            db.execute("INSERT INTO point(rover_id,rover,name,started,ended,lat,lon,alt,geoid,pole,readings,spread,survey_id)"
                       " VALUES (?,'r','x',?,?,?,83,1,1,1,3,0,?)", (rover, at, at + 10, place['lat'], number))
            return number

    def test_old_points_are_sorted_by_place_and_time(self):
        day = 86400 * 20000 + 40000
        self.put(('1', '', day, 0), ('2', '', day + 600, 40), ('3', '', day + 900, 900), ('4', '', day + 1200, 20), ('5', '', day + 9 * 86400, 0))
        self.assertEqual([(item['points'], item['started'] - day) for item in self.store.surveys()], [(1, 9 * 86400), (3, 0), (1, 900)])
        self.assertEqual(self.create().surveys(), self.store.surveys())

    def test_a_new_place_is_a_new_object_and_a_return_is_the_old_one(self):
        now = int(self.ns['time'].time()) - 4000
        house = self.add(now, 0)
        self.assertEqual(self.add(now + 60, 45), house)
        self.assertEqual(self.add(now + 120, 90), house)        # from point to point, as along a road
        far = self.add(now + 180, 500)
        self.assertNotEqual(far, house)
        self.assertEqual(self.add(now + 240, 10), house)
        self.assertEqual(self.add(now + 250, 510, rover=2), far)     # another rover on the same place helps

    def test_an_object_begun_by_a_person_takes_everything(self):
        now = int(self.ns['time'].time())
        auto = self.add(now - 100, 0)
        first = self.store.begin_survey(' House   1 ')
        second = self.store.begin_survey('House 2', 1)
        self.assertEqual(self.store.surveys(number=second)[0]['name'], 'House 2')
        self.assertEqual(self.add(now + 5, 10), second)          # next door, though the first place is near
        self.assertEqual(self.add(now + 6, 9000), second)
        self.assertEqual(self.add(now + 7, 0, rover=2), first)   # begun for every rover
        self.store.begin_survey('House 3', 1)
        self.store.begin_survey('House 4', 1)                    # the unused one is replaced
        self.assertEqual({item['name'] for item in self.store.surveys() if not item['points']}, {'House 4'})
        self.assertEqual({item['id'] for item in self.store.surveys() if item['points']}, {auto, first, second})
        with self.assertRaises(ValueError):
            self.store.begin_survey('x' * 61)

    def test_a_forgotten_beginning_is_put_right_from_a_point(self):
        now = int(self.ns['time'].time()) - 1000
        old = [self.add(now + i, i) for i in range(5)]
        ids = [row['id'] for row in self.store.points()][::-1]
        new = self.store.begin_from(ids[2], 'House 2')
        self.assertEqual({item['id']: item['points'] for item in self.store.surveys()}, {old[0]: 2, new: 3})
        self.assertEqual(self.add(now + 50, 0), new)
        self.assertEqual(self.store.begin_from(ids[2], 'House 2b'), new)     # already the first point
        self.assertEqual(self.store.survey(new)['name'], 'House 2b')

    def test_points_are_moved_and_objects_joined_and_found(self):
        now = int(self.ns['time'].time()) - 1000
        a, b = self.add(now, 0), self.add(now + 10, 900)
        first, second = [row['id'] for row in self.store.points()][::-1]
        self.store.change_survey(a, {'name': 'Склад Мира', 'code': 'забор'})
        self.store.set_code([second], 'Дорога')
        self.store.rename(second, {'name': '77'})
        for search, found in (('мира', [a]), ('ДОРОГА', [b]), ('77', [b]), ('7', []), ('', [b, a])):
            self.assertEqual([item['id'] for item in self.store.surveys(search)], found, search)
        self.assertEqual([item['id'] for item in self.store.surveys(since=now + 15)], [b])
        self.assertEqual([item['id'] for item in self.store.surveys(until=now + 5)], [a])
        self.assertEqual(self.store.surveys(rover_id=2), [])
        number = self.store.move([second], None, 'New')
        self.assertEqual([item['name'] for item in self.store.surveys()], ['New', 'Склад Мира'])     # the empty one is gone
        self.store.join_surveys([number], a)
        self.assertEqual([(item['id'], item['points']) for item in self.store.surveys()], [(a, 2)])
        self.assertEqual((self.store.count(surveys=[a]), self.store.count(ids=[first]), self.store.count(codes=['Дорога'])), (2, 1, 1))
        for wrong in (lambda: self.store.join_surveys([a], a), lambda: self.store.move([first], 999), lambda: self.store.move([999])):
            with self.assertRaises(ValueError):
                wrong()

    def test_points_of_every_object_have_their_own_numbers_and_line(self):
        self.store.configure(1, {'record': True})
        self.stay()
        self.store.gone(1)
        self.store.begin_from(self.store.points()[0]['id'], 'A')
        self.store.change_survey(self.store.surveys()[0]['id'], {'code': 'fence'})
        self.assertEqual((self.store.points()[0]['name'], self.store.points()[0]['code']), ('1', ''))
        self.stay()
        self.store.gone(1)
        self.assertEqual((self.store.points()[0]['name'], self.store.points()[0]['code']), ('2', 'fence'))

    def test_a_deleted_point_comes_back_and_its_number_is_not_given_again(self):
        self.store.configure(1, {'record': True})
        self.stay()
        first = self.store.points()[0]
        self.assertTrue(self.store.drop(first['id']))
        self.assertEqual((self.store.points(), self.store.surveys()), ([], []))
        self.stay()     # still on the same place: nothing new
        self.assertEqual(self.store.points(), [])
        self.walk(0, 10, 10)
        self.stay(10)
        second = self.store.points()[0]
        self.assertGreater(second['id'], first['id'])
        self.assertTrue(self.store.bring_back(first['id']))
        self.assertFalse(self.store.bring_back(first['id']))
        self.assertEqual({row['id'] for row in self.store.points()}, {first['id'], second['id']})
        self.assertFalse(self.store.drop(999))

    def test_what_is_not_finished_is_told(self):
        place = lambda n, e, name, code='', **more: {'id': int(name), 'started': int(name), 'name': name, 'code': code, 'rover': 'r', 'rover_id': 1, 'survey_id': 1,
                                                     'lat': 55 + n / 111320, 'lon': 83 + e / 63850, 'alt': 200.0, 'pole': 0.0, 'spread': 0.005, 'spread_h': 0.01, 'kind': '', 'note': '', **more}
        far = lambda a, b: math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 63850)
        rows = [place(0, 0, '1', 'забор'), place(0, 20, '2', 'дом'), place(0, 30, '3', 'дом'), place(9, 30, '4', 'дом'),
                place(20, 0, '5', 'вода'), place(20, 9, '6', 'вода', kind='well_water'), place(30, 0, '7', 'ЛЭП'), place(30, 50, '8', 'ЛЭП'),
                place(40, 0, '9', spread=0.03), place(40, 20, '10'), place(40.01, 20.01, '11'), place(40, 20, '12', alt=203.0), place(50, 0, '13', kind='well', note='КК-1')]
        survey = {'id': 1, 'lines': dict(self.store.LINES)}
        tell = lambda: self.ns['gaps'](rows, self.ns['survey_lines'](rows, [survey], far), [survey, {'id': 2, 'lines': survey['lines']}], far)
        self.assertEqual(tell(), {1: [('single', ['забор']), ('open', ['дом']), ('pipe', ['вода']), ('voltage', ['ЛЭП']), ('well', ['6']), ('spread', ['9']), ('twins', ['10 = 11'])]})
        survey['lines'] = {**survey['lines'], 'closed': ['дом'], 'notes': {'вода': 'd-110', 'ЛЭП': '10'}}
        rows = [row for row in rows if row['name'] not in ('1', '6', '9', '11')]
        rows.append(place(20, 30, '14', 'вода'))
        self.assertEqual(tell(), {})

    def test_a_position_every_five_seconds_is_usual(self):
        self.store.configure(1, {'record': True})
        self.stay(step=6)
        self.assertEqual(self.store.live(1, True)['problem'], '')

    def test_the_line_before_a_point(self):
        self.store.configure(1, {'record': True})
        for at in (0, 10, 20):
            self.walk(at - 10, at, 10)
            self.stay(at)
        ids = sorted(row['id'] for row in self.store.points())
        self.assertIsNone(self.store.line_before(ids[2]))
        self.store.begin_line(ids[0], 'fence', 'Fence')
        self.assertEqual(self.store.line_before(ids[2]), ('Fence', ids[0]))
        self.store.begin_line(ids[1], 'building', 'House')     # a closed one is finished
        self.assertEqual(self.store.line_before(ids[2]), ('Fence', ids[0]))
        self.assertIsNone(self.store.line_before(ids[0]))

    def test_a_break_stops_the_points_until_the_return(self):
        self.store.configure(1, {'record': True, 'apart': 100000})
        self.stay()
        self.assertEqual((self.store.rest(1), self.store.rest(1)), (True, False))
        self.assertTrue(self.store.live(1, True)['rest'])
        self.stay(north=3, seconds=60)      # the pole leans on a fence near by
        self.assertEqual((len(self.store.points()), self.store.forgotten.qsize()), (1, 0))
        self.assertEqual(self.store.ways(0, 1 << 40)[1]['seconds']['fixed'] < 30, True)
        self.stay(north=60, seconds=30)     # and now the work goes on, but nobody said so
        self.assertEqual((len(self.store.points()), self.store.forgotten.get_nowait()), (1, 1))
        self.stay(north=80, seconds=30)
        self.assertEqual(self.store.forgotten.qsize(), 0)      # not at every point
        # A restart does not end it.
        again = self.create()
        self.assertEqual(again.resting(1), self.store.resting(1))
        self.assertEqual(self.store.resume(2), None)
        self.assertGreaterEqual(self.store.resume(1), 1)
        self.stay(north=90)
        self.assertEqual(len(self.store.points()), 2)
        now = int(self.ns['time'].time())
        self.assertEqual((self.store.resting(1), list(self.store.rests(now - 100, now + 100)), self.store.rests(now + 50, now + 100)), (0, [1], {}))
        # Forgotten in the evening: by the morning it is over by itself.
        self.store._all_rests().append({'rover_id': 1, 'since': now - 13 * 3600, 'until': None})
        self.assertEqual(self.store.resting(1), 0)
        for text in ('{', '[1]', '[{"rover_id": "x", "since": 1}]', 'null'):
            Path(self.store._rest_file()).write_text(text)
            self.assertEqual(self.create().resting(1), 0, text)

    def test_every_rover_draws_its_own_line(self):
        """Two crews on one object: what one begins does not catch the points of the other."""
        for rover in (1, 2):
            self.store.configure(rover, {'record': True, 'apart': 100000})
        self.store.begin_survey('School')

        def point(rover, north):
            for _ in range(12):
                self.store.take(rover, f'rover{rover}', 7, gga(north + random.gauss(0, .002)))
                self.clock += 1
            self.store.gone(rover)
            return max(self.store.points(), key=lambda row: row['id'])

        first, second = point(1, 0), point(2, 40)
        self.assertEqual(first['survey_id'], second['survey_id'])
        self.assertEqual(self.store.begin_line(first['id'], 'fence', 'Забор'), 'Забор')
        self.assertEqual(self.store.begin_line(second['id'], 'fence', 'Забор'), 'Забор 2')
        self.assertEqual([point(1, 5)['code'], point(2, 45)['code'], point(1, 10)['code']], ['Забор', 'Забор 2', 'Забор'])
        number = first['survey_id']
        self.assertEqual(self.store.survey(number)['now'], [('rover1', 'Забор'), ('rover2', 'Забор 2')])
        self.store.change_survey(number, {'code': '', 'rover': 1})
        self.assertEqual([point(1, 15)['code'], point(2, 50)['code']], ['', 'Забор 2'])
        self.store.change_survey(number, {'code': 'road'})      # for everybody
        self.assertEqual([point(1, 20)['code'], point(2, 55)['code']], ['road', 'road'])

    def test_ways_tell_where_a_rover_stood_and_lost_its_solution(self):
        """20 m in 20 s, five minutes on the spot, 10 m with a float solution, an hour of silence."""
        rows, at = [], 1_800_000_000
        for i in range(20):
            rows.append((1, at + i, 53 + i / 111320, 83.0, 1, 4))
        for i in range(6):
            rows.append((1, at + 20 + 60 * i, 53 + 20 / 111320, 83.0, 1, 4))
        for i in range(1, 11):
            rows.append((1, at + 320 + i, 53 + (20 + i) / 111320, 83.0, 1, 5))
        rows += [(1, at + 4000, 53 + 30 / 111320, 83.0, 1, 1), (2, at + 5, 53.0, 83.0, 1, 4)]
        with self.store._database() as db:
            db.executemany('INSERT INTO track VALUES (?,?,?,?,?,?)', rows)
        ways = self.store.ways(at - 10, at + 9000)
        self.assertEqual(sorted(ways), [1, 2])
        way = ways[1]
        self.assertEqual((way['seconds'], way['metres'], way['cell']), ({'fixed': 321, 'float': 9, 'other': 0}, 30, 2.0))
        lat, lon, longest = way['heat'][-1]
        self.assertAlmostEqual((lat - 53) * 111320, 20, delta=1.1)
        self.assertGreaterEqual(longest, 300)
        self.assertEqual(sum(item[2] for item in way['heat']), 330)
        self.assertEqual({item[3] for item in way['items']}, {0, 1, 2})
        self.assertEqual(list(self.store.ways(at, at + 9000, [2])), [2])
        self.assertEqual(self.store.ways(at + 5000, at + 9000), {})
        # A long way is thinned, but not where the solution was lost; squares grow instead of being cut.
        store = type(self.store)
        with patch.object(store, 'MAX_WAY', 6), patch.object(store, 'MAX_CELLS', 5):
            way = self.store.ways(at, at + 9000, [1])[1]
        self.assertLessEqual(len(way['items']), 6)
        self.assertIn(1, {item[3] for item in way['items']})
        self.assertEqual((way['cell'] > 2, sum(item[2] for item in way['heat'])), (True, 330))

    def test_lines_join_objects_and_near_points(self):
        self.put(('1', '', 100, 0), ('2', '', 110, 10), ('a', 'house', 120, 0), ('3', '', 130, 200), ('b', 'house', 140, 60),
                 ('4', '', 150, 210), ('c', 'house', 160, 30), ('p', 'tree', 170, 0), ('q', 'tree', 180, 9))
        number = self.store.surveys()[0]['id']
        self.store.join_surveys([item['id'] for item in self.store.surveys()][1:], number)
        far = lambda a, b: abs(a[0] - b[0]) * 111320
        def lines():
            rows = self.store.points()
            names = {row['id']: row['name'] for row in rows}
            return {(line['code'], ''.join(names[i] for i in line['ids'])): line
                    for line in self.ns['survey_lines'](rows, self.store.surveys(), far)}
        self.assertEqual(set(lines()), {('house', 'abc'), ('tree', 'pq')})
        self.store.change_survey(number, {'near': 50})
        self.assertEqual(set(lines()), {('', '12'), ('', '34'), ('house', 'abc'), ('tree', 'pq')})
        self.assertAlmostEqual(lines()['house', 'abc']['length'], 90, 3)
        self.store.change_survey(number, {'closed': ['house'], 'apart': ['tree'], 'near': 0})
        self.assertEqual(set(lines()), {('house', 'abc')})
        self.assertAlmostEqual(lines()['house', 'abc']['length'], 120, 3)
        self.store.change_survey(number, {'near': 100000})
        self.assertIn(('', '1234'), lines())
        self.assertEqual(self.store.surveys()[0]['lines']['closed'], ['house'])
        for wrong in ({'near': -1}, {'near': 'x'}, {'closed': 'house'}, {'name': 'x' * 61}):
            with self.assertRaises(ValueError):
                self.store.change_survey(number, wrong)

    def test_drawn_lines_keep_their_order_and_follow_the_points(self):
        now = int(self.ns['time'].time()) - 1000
        a = self.add(now, 0)
        for i in range(1, 4):
            self.assertEqual(self.add(now + i, i), a)
        one, two, three, four = [row['id'] for row in self.store.points()][::-1]
        far = lambda first, second: abs(first[0] - second[0]) * 111320
        def lines():
            return [(line['code'], line['ids'], line['closed'], line.get('drawn')) for line in
                    self.ns['survey_lines'](self.store.points(), self.store.surveys(), far)]
        self.assertEqual(self.store.draw_line(a, {'name': 'Fence', 'ids': [three, one, two]}), 1)
        self.assertEqual(self.store.draw_line(a, {'name': 'House', 'ids': [one, four, three], 'closed': True}), 2)     # a corner in two lines
        self.assertEqual(lines(), [('Fence', [three, one, two], False, 1), ('House', [one, four, three], True, 2)])
        self.assertEqual(self.store.draw_line(a, {'id': 1, 'name': 'Wall', 'ids': [one, two], 'closed': True}), 1)
        self.assertEqual(lines()[0], ('Wall', [one, two], False, 1))
        # Other settings of the object do not lose them, nor does a new start.
        self.store.change_survey(a, {'near': 5, 'closed': ['x'], 'name': 'N'})
        self.store = self.create()
        self.assertEqual([line[3] for line in lines() if line[3]], [1, 2])
        self.store.change_survey(a, {'near': 0})
        b = self.store.move([one, two], None, 'B')
        self.assertEqual({(line['survey_id'], line['code']) for line in self.ns['survey_lines'](self.store.points(), self.store.surveys(), far)},
                         {(b, 'Wall'), (a, 'House')})
        self.store.join_surveys([b], a)
        self.assertEqual({line[0]: line[1] for line in lines()}, {'House': [one, four, three], 'Wall': [one, two]})
        number = next(line[3] for line in lines() if line[0] == 'Wall')
        self.assertTrue(self.store.erase_line(a, number))
        self.assertFalse(self.store.erase_line(a, number))
        self.store.set_code([one, two], 'gate')
        self.store.draw_line(a, {'name': 'Gate', 'ids': [two, one], 'instead': 'gate'})
        self.assertEqual([line[0] for line in lines()], ['House', 'Gate'])
        self.store.remove([one])
        self.assertEqual(lines(), [('House', [four, three], False, 2)])
        other = self.add(now + 20, 900)
        alien = self.store.points()[0]['id']
        for wrong in ({'name': '', 'ids': [two, three]}, {'name': 'x', 'ids': [two]}, {'name': 'x', 'ids': [two, alien]}, {'name': 'x', 'ids': 'ab'}):
            with self.assertRaises(ValueError):
                self.store.draw_line(a, wrong)
        self.assertNotEqual(other, a)

    def test_kinds_of_lines_and_points(self):
        now = int(self.ns['time'].time()) - 1000
        a = self.add(now, 0)
        for i in range(1, 6):
            self.add(now + i, i)
        ids = [row['id'] for row in self.store.points()][::-1]
        far = lambda first, second: abs(first[0] - second[0]) * 111320
        def lines():
            return {line['code']: (line['kind'], line['ids'], line['closed']) for line in
                    self.ns['survey_lines'](self.store.points(), self.store.surveys(), far)}
        # Buttons of the bot: a tap begins, a second tap on the same point changes nothing.
        self.assertEqual([self.store.begin_line(ids[0], 'fence', 'Забор') for _ in range(2)], ['Забор', 'Забор'])
        self.assertEqual((self.store.survey(a)['code'], self.store.survey(a)['now']), ('', [('r', 'Забор')]))
        self.store.go_on(ids[1], 'Забор')
        self.assertEqual(self.store.begin_line(ids[2], 'fence', 'Забор'), 'Забор 2')
        self.store.go_on(ids[3], 'Забор 2')
        self.assertEqual(self.store.lines_of_object(ids[0]), [('Забор 2', ids[3]), ('Забор', ids[1])])
        self.assertEqual(lines(), {'Забор': ('fence', ids[:2], False), 'Забор 2': ('fence', ids[2:4], False)})
        # Chosen by a person beats the name; the name helps where nothing was chosen.
        self.store.change_survey(a, {'kinds': {'Забор 2': 'gas', 'Забор': None}})
        self.assertEqual([lines()[name][0] for name in ('Забор', 'Забор 2')], ['fence', 'gas'])
        self.store.change_survey(a, {'kinds': {'Забор 2': ''}, 'near': 3})
        self.assertEqual(lines()['Забор 2'][0], '')
        self.assertEqual([self.ns['line_kind'](name) for name in ('забор 7', 'Вода-2', 'заборчик', '', '12', 'ВОЛС')], ['fence', 'water', '', '', '', 'comm'])
        # What is written about lines and points stays with them.
        self.store.change_survey(a, {'notes': {'Забор 2': ' ПЭ  d-110 '}})
        number = self.store.draw_line(a, {'name': 'x', 'ids': ids[:2], 'note': 'сталь'})
        self.store.draw_line(a, {'id': number, 'name': 'x', 'ids': ids[:3], 'kind': 'gas'})
        notes = lambda: {line['code']: line['note'] for line in self.ns['survey_lines'](self.store.points(), self.store.surveys(), far) if line['code']}
        self.assertEqual(notes(), {'Забор': '', 'Забор 2': 'ПЭ d-110', 'x': 'сталь'})
        self.store.draw_line(a, {'id': number, 'name': 'x', 'ids': ids[:3], 'note': ''})
        self.store.change_survey(a, {'notes': {'Забор 2': ''}})
        self.assertEqual(set(notes().values()), {''})
        self.store.erase_line(a, number)
        self.store.rename(ids[5], {'note': 'верх трубы'})
        self.assertEqual([row['note'] for row in self.store.points()][:2], ['верх трубы', None])
        # A building is closed at once, and all of it goes to another object with its points.
        for number in ids[:3]:
            self.store.set_code([number], '')
        self.store.begin_line(ids[0], 'building', 'Здание')
        for number in ids[1:3]:
            self.store.go_on(number, 'Здание')
        self.assertEqual(lines()['Здание'], ('building', ids[:3], True))
        self.store.change_survey(a, {'kinds': {'Здание': 'curb'}})
        b = self.store.move(ids[:3], None, 'B')
        self.assertEqual((self.store.survey(b)['lines']['kinds'], lines()['Здание'][::2]), ({'Здание': 'curb'}, ('curb', True)))
        # A drawn line.
        line = self.store.draw_line(b, {'name': 'L', 'ids': ids[:2], 'kind': 'water'})
        self.store.draw_line(b, {'id': line, 'name': 'M', 'ids': ids[:2]})      # an older page does not know of kinds
        self.assertEqual(lines()['M'][0], 'water')
        self.assertEqual(self.store.set_kind(ids[:2], 'tree'), 2)
        self.assertEqual([self.store.point(number)['kind'] for number in ids[:3]], ['tree', 'tree', None])
        self.store.set_kind(ids[:1], '')
        self.assertIsNone(self.store.point(ids[0])['kind'])
        for wrong in (lambda: self.store.set_kind(ids, 'fence'), lambda: self.store.begin_line(ids[0], 'tree', 'x'),
                      lambda: self.store.change_survey(b, {'kinds': {'a': 'x'}}), lambda: self.store.change_survey(b, {'kinds': []}),
                      lambda: self.store.draw_line(b, {'name': 'L', 'ids': ids[:2], 'kind': 'tree'}), lambda: self.store.begin_line(999, 'fence', 'x')):
            with self.assertRaises(ValueError):
                wrong()

    def test_the_lists_of_kinds_are_whole(self):
        view, layers = self.ns['kinds_view'](), set()
        for item in (*self.ns['LINE_KINDS'].values(), *self.ns['POINT_KINDS'].values()):
            self.assertRegex(item[2], r'^[A-Z]+$')      # a layer of AutoCAD R12
            self.assertEqual(len(item[4]), 2)
        self.assertFalse(self.ns['LINE_KINDS'].keys() & self.ns['POINT_KINDS'].keys())
        # The tests of the cabinet draw with the same lists.
        self.assertEqual(json.loads((Path(__file__).resolve().parents[1]/'frontend/tests/kinds.json').read_text(encoding='utf-8')), json.loads(json.dumps(view)))
        self.assertEqual([len(view['lines']), len(view['points'])], [len(self.ns['LINE_KINDS']), len(self.ns['POINT_KINDS'])])

    def test_dxf_has_layers_and_signs_of_kinds(self):
        kinds = list(self.ns['POINT_KINDS'])
        rows = [{'id': i, 'name': str(i), 'code': '', 'x': 100.0 + 9 * i, 'y': 200.0, 'h': 5.0, 'kind': kind} for i, kind in enumerate([*kinds, None])]
        text = self.ns['points_dxf'](rows, [({'closed': False, 'kind': kind}, rows[:3]) for kind in ('water', 'cable', '')])
        cells = text.split('\r\n')
        self.assertEqual((cells.count('INSERT'), cells.count('BLOCK'), cells.count('ENDBLK')), (len(kinds),) * 3)
        at = cells.index('*ACTIVE')      # the drawing opens at its points
        self.assertEqual([float(cells[cells.index(code, at) + 1]) for code in ('12', '22')], [200.0, (rows[0]['x'] + rows[-1]['x']) / 2])
        self.assertEqual(self.ns['points_dxf']([], []).count('VPORT'), 0)
        self.assertEqual(cells.count('В'), 2)       # a letter over each long side
        try:
            import ezdxf
        except ImportError:
            return
        from io import StringIO
        drawing = ezdxf.read(StringIO(text.replace('\r\n', '\n')))
        self.assertFalse(drawing.audit().errors)
        self.assertEqual([line.dxf.layer for line in drawing.modelspace().query('POLYLINE')], ['VODOPROVOD', 'ELEKTROKABEL', 'LINES'])

    def test_the_area_of_a_closed_object(self):
        corner = lambda i, x, y: {'id': i, 'rover_id': 1, 'code': 'h', 'started': i, 'lat': 53, 'lon': 83, 'alt': 1, 'pole': 0, 'x': x, 'y': y, 'survey_id': 5}
        rows = [corner(1, 1000, 5000), corner(2, 1000, 5010), corner(3, 1020, 5010), corner(4, 1020, 5000)]
        survey = {'id': 5, 'lines': {'near': 0, 'closed': ['h'], 'apart': []}}
        self.assertAlmostEqual(self.ns['survey_lines'](rows, [survey], lambda a, b: 1.0)[0]['area'], 200)

    def test_dxf_is_read_by_a_cad_library(self):
        rows = [{'id': i, 'name': f'т{i}', 'code': 'дом', 'x': 100.0 + i, 'y': 200.0, 'h': 5.0} for i in range(3)]
        text = self.ns['points_dxf'](rows, [({'closed': True}, rows + rows[:1]), ({'closed': False}, rows)])
        cells = text.split('\r\n')
        self.assertEqual((cells.count('POINT'), cells.count('POLYLINE'), cells.count('VERTEX'), cells.count('SEQEND')), (3, 2, 6, 2))
        try:
            import ezdxf
        except ImportError:
            return
        from io import StringIO
        drawing = ezdxf.read(StringIO(text.replace('\r\n', '\n')))
        self.assertFalse(drawing.audit().errors)
        lines = drawing.modelspace().query('POLYLINE')
        self.assertEqual([(line.is_closed, line.is_3d_polyline, len(line.vertices)) for line in lines], [(True, True, 3), (False, True, 3)])
        self.assertEqual(tuple(lines[1].vertices[2].dxf.location), (200.0, 102.0, 5.0))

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
        self.assertEqual(SOURCE.count('chmod 660 "$INSTANCE_DIR/rover_points.sqlite" '), SOURCE.count('chmod 660 "$INSTANCE_DIR/rover_history.sqlite" '))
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

    def marks(self, turn=3.4e-5, slope=2e-5):
        """Marks of an invented place whose true system is shifted, turned and tilted."""
        config = self.geo['check_system']({'system': 'msk54-2'})
        rows = []
        for i, (north, east) in enumerate(((0, 0), (2500, 300), (-1800, 900), (400, -2600), (1500, 2200), (-900, -1700))):
            lat, lon, alt = 55 + north / 111300, 77.5 + east / 63900, 130 + i
            x, y, h = self.geo['convert'](config, lat, lon, alt)
            rows.append((f'P{i}', lat, lon, alt, x + 3.4 - turn * east, y - 1.2 + turn * north, h + 2 + slope * north))
        return config, rows

    def test_several_marks(self):
        config, rows = self.marks()
        text = 'name;B;L;H;N;E;h\n' + '\n'.join(';'.join([r[0], *(f'{v:.10f}' for v in r[1:])]) for r in rows)
        marks = self.geo['read_marks'](config, text)
        tied = self.geo['check_system']({**config, 'marks': marks})
        for error in self.geo['mark_errors'](tied):
            self.assertLess(max(abs(error[key]) for key in ('dx', 'dy', 'dh')), 0.002)
        self.assertAlmostEqual(tied['fit']['turn'], 3.4e-5, 7)
        # The saved settings give the same tie when they are read again.
        self.assertEqual(self.geo['check_system'](tied), tied)
        # A wrong mark is seen, and leaving it out repairs the rest.
        marks[2]['x'] += 1
        errors = self.geo['mark_errors'](self.geo['check_system']({**config, 'marks': marks}))
        self.assertGreater(abs(errors[2]['dx']), 0.5)
        marks[2]['used'] = False
        errors = self.geo['mark_errors'](self.geo['check_system']({**config, 'marks': marks}))
        self.assertLess(max(abs(e['dx']) for e in errors if e['used']), 0.002)
        self.assertAlmostEqual(errors[2]['dx'], -1, 2)

    def test_forms_of_the_list(self):
        config, rows = self.marks()
        expected = self.geo['read_marks'](config, '\n'.join(';'.join(map(repr, r)).replace("'", '') for r in rows))
        for separator, comma in ((',', '.'), ('\t', ','), (' ', '.'), (';', ',')):
            for order in ((0, 1, 2, 3, 4, 5, 6), (0, 4, 5, 6, 1, 2, 3), (0, 5, 4, 6, 1, 2, 3)):
                text = '\n'.join(separator.join(str(r[i]) for i in order).replace('.', comma) for r in rows)
                with self.subTest(separator=separator, order=order):
                    self.assertEqual(self.geo['read_marks'](config, text), expected)
        degrees = lambda v: f"{int(v)}\u00b0{int(v % 1 * 60)}'{v % 1 * 60 % 1 * 60:.8f}\""
        text = '\n'.join(';'.join([r[0], degrees(r[1]), degrees(r[2]), *map(str, r[3:])]) for r in rows)
        self.assertAlmostEqual(self.geo['read_marks'](config, text)[1]['lat'], rows[1][1], 9)
        # The localization file of SurPad: name, N, E, h, B, L, H and a comma at the end.
        for angle in (repr, lambda v: degrees(v).replace("'", '\u2032').replace('"', '\u2033').replace(' ', ''),
                      lambda v: degrees(v).replace('\u00b0', 'd').replace("'", 'm').replace('"', 's'),
                      lambda v: degrees(v).replace('\u00b0', ':').replace("'", ':').replace('"', '')):
            text = '\r\n'.join(','.join([r[0], *map(str, r[4:7]), angle(r[1]), angle(r[2]), str(r[3]), '']) for r in rows)
            self.assertAlmostEqual(self.geo['read_marks'](config, text)[1]['lon'], rows[1][2], 9)

    def test_few_or_wrong_marks(self):
        config, rows = self.marks()
        text = '\n'.join(';'.join(map(str, r)) for r in rows)
        marks = self.geo['read_marks'](config, text)
        for part in (marks[:1], marks[:2], [{**marks[0], 'name': str(i), 'lat': marks[0]['lat'] + i * 1e-5,
                                             'x': marks[0]['x'] + i * 1.113} for i in range(5)]):
            fit = self.geo['check_system']({**config, 'marks': part})['fit']
            self.assertEqual((fit['turn'], fit['scale'], fit['tilt_north']), (0, 0, 0))
        for wrong in ('', 'x;1;2', text + '\n' + text, text.replace('P1;', 'P0;'), text + '\nZ;1;2;3;4;5;6'):
            with self.subTest(wrong[-30:]), self.assertRaises(ValueError):
                self.geo['read_marks'](config, wrong)
        with self.assertRaises(ValueError):
            self.geo['read_marks'](self.geo['check_system']({'system': 'msk54-3'}), text)
        for marks_ in ('x', [{}], [{**marks[0], 'lat': float('nan')}], [{**marks[0], 'x': marks[0]['x'] + 300}],
                       [{**marks[0], 'used': False}], [{**marks[0], 'name': str(i)} for i in range(201)]):
            with self.subTest(str(marks_)[:40]), self.assertRaises(ValueError):
                self.geo['check_system']({**config, 'marks': marks_})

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
