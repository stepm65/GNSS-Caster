"""Points of a project: reading a list, the way to a point, what is set out."""
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace as NS
import unittest

from test_rover_points import module

PLACES = [(602000.0, 2388000.0)]


class StakeoutTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.ns = module('ntrip/stakeout.py')
        self.store = self.ns['Targets']()
        self.store.init_app(NS(config={'INSTANCE_DIR': folder.name}))

    def test_lists_of_many_programs_are_read(self):
        a = [('1', 602010.25, 2388015.4, 135.2), ('2', 602011.0, 2388016.0, 135.0)]
        for text in ('1 602010.25 2388015.40 135.20\n2 602011 2388016 135',
                     '\ufeffИмя;X;Y;H\r\n1;602010,25;2388015,40;135,20\r\n2;602011;2388016;135;угол\r\n\r\n',
                     '1,602010.25,2388015.40,135.20,fence\n2,602011,2388016,135,',
                     '1\t2388015.40\t602010.25\t135.20\n2\t2388016\t602011\t135',
                     '1,fence,2388015.40,602010.25,135.20\n2,,2388016,602011,135',
                     '602010.25 2388015.40 135.20\n602011 2388016 135',
                     'Код;Имя;East;North;Z\nугол;1;2388015.40;602010.25;135.20\n;2;2388016;602011;135',
                     '2388015,40 602010,25 135,20\n2388016 602011 135'):
            with self.subTest(text):
                self.assertEqual([item[:4] for item in self.read(text, PLACES)['items']], a)
        self.assertEqual(self.read('К-1; 602010; 2388015', PLACES)['items'], [('К-1', 602010.0, 2388015.0, None, '')])
        self.assertEqual(self.read('1 602010 2388015 130')['items'], [('1', 602010.0, 2388015.0, 130.0, '')])
        self.assertEqual(self.read('К1 1 2 3\nК2 4 5 6')['items'][0], ('К1', 1.0, 2.0, 3.0, ''))     # a plane of a small object
        for text, words in (('', 'No points'), ('hello', 'No points'), ('1 602010 2388015 130\nhello', 'Invalid line'), ('1 5000000 14000000 130', 'far from the work'),
                            ('1 602010 2388015 130\n' * 5001, 'Too many'), ('x' * 1_000_001, 'Too many')):
            with self.assertRaisesRegex(ValueError, words):
                self.read(text, PLACES)

    def read(self, *args):
        return self.ns['read_list'](*args)

    def test_a_cell_never_takes_the_place_of_another(self):
        # The height is not given, the code is a number.
        for places in (PLACES, ()):
            self.assertEqual(self.read('1;602010;2388015;;45', places)['items'], [('1', 602010.0, 2388015.0, None, '45')])
            self.assertEqual(self.read('1;602010;2388015;;45', places)['flat'], 1)
            for text in ('1;602010;abc;135', '1;602010;;135', '1;602010;2388015;abc', '1;602010;2388015;130\n2;602011;23 88016;131'):
                with self.subTest(text), self.assertRaisesRegex(ValueError, 'Invalid line|far from'):
                    self.read(text, places)
        # Without a name.
        self.assertEqual(self.read('602010 2388015 135\n602020 2388020 136')['items'][1], ('2', 602020.0, 2388020.0, 136.0, ''))
        # One point with a typo is told.
        good = '\n'.join(f'{i};{602000 + i};2388000;100' for i in range(5))
        self.assertIsNone(self.read(good, PLACES)['far'])
        self.assertEqual(self.read(good + '\n9;602900;2388000;100', PLACES)['far']['name'], '9')
        with self.assertRaisesRegex(ValueError, 'Invalid line of a list: 9;'):
            self.read(good + '\n9;802000;2388000;100', PLACES)
        found = self.read('1 602010 2388015 130\n1 602011 2388016 130', PLACES)
        self.assertEqual((found['layout'], found['twins'], found['swap']), ('nxyh', 1, None))
        # Nothing tells which number is X: a person does.
        found = self.read('1 1000 2000 130')
        self.assertEqual((found['layout'], found['swap']), ('nxyh', 'nyxh'))
        self.assertEqual(self.read('1 1000 2000 130', (), 'nyxh')['items'][0][1:3], (2000.0, 1000.0))
        with self.assertRaisesRegex(ValueError, 'Invalid request'):
            self.read('1 1000 2000 130', (), 'other')

    def test_the_way_to_a_point(self):
        go = self.ns['aim']({'x': 103.0, 'y': 196.0, 'h': 50.0}, 100.0, 200.0, 49.5)
        self.assertEqual((go['north'], go['east'], go['way'], go['up']), (3.0, -4.0, 5.0, 0.5))
        self.assertAlmostEqual(go['turn'], 306.87, places=2)
        self.assertIsNone(self.ns['aim']({'x': 1, 'y': 1, 'h': None}, 0, 0, 3)['up'])

    def test_a_place_by_a_line(self):
        for case in json.loads((Path(__file__).parent / 'lines.json').read_text()):      # the page counts the same
            with self.subTest(case):
                go = self.ns['along']([tuple(p) for p in case['line']], *case['place'], case['step'])
                for key in ('way', 'station', 'length'):
                    self.assertAlmostEqual(go[key], case[key], places=4)
                self.assertEqual(go['side'], case['side'])
                self.assertEqual(None if go['up'] is None else round(go['up'], 6), case['up'])
                if 'stake' in case:
                    self.assertEqual(go['stake']['station'], case['stake'])
                    self.assertAlmostEqual(go['stake']['way'], case['stakeWay'], places=3)
                else:
                    self.assertIsNone(go['stake'])
        with self.assertRaisesRegex(ValueError, 'Invalid line'):
            self.ns['along']([(1, 1, 1), (1, 1, 1)], 0, 0)

    def test_the_latest_point_near_a_target_tells_how_it_is_set_out(self):
        targets = [{'id': 1, 'x': 100.0, 'y': 200.0, 'h': 50.0, 'loaded': 10}, {'id': 2, 'x': 100.7, 'y': 200.0, 'h': None, 'loaded': 10}]
        row = lambda number, started, x, y=200.0: {'id': number, 'name': str(number), 'rover': 'r', 'started': started, 'x': x, 'y': y, 'h': 50.01}
        done = self.ns['settle'](targets, [row(5, 20, 100.3), row(6, 30, 99.99), row(7, 5, 100.0), row(8, 40, 100.6), row(9, 50, 105.0), {**row(1, 60, None), 'x': None}])
        self.assertEqual((done[1]['point'], done[2]['point']), (6, 8))
        self.assertAlmostEqual(done[1]['dx'], -0.01)
        self.assertAlmostEqual(done[1]['dh'], 0.01)
        self.assertIsNone(done[2]['dh'])

    def test_lists_are_kept_replaced_and_deleted(self):
        self.assertEqual((self.store.lists(), self.store.target(1), self.store.remove(1), list(self.folder.iterdir())), ([], None, False, []))
        first = self.store.load(' Дом ', [('1', 1.0, 2.0, None), ('2', 3.0, 4.0, 5.0)], 's')
        other = self.store.load('Склад', [('1', 1.0, 2.0, None)], 's')
        with self.assertRaisesRegex(ValueError, 'there is one'):
            self.store.load('Дом', [('9', 1.0, 2.0, 3.0)], 's')
        self.assertEqual(len(self.store.lists(first)), 1)
        both = self.store.load('Дом', [('8', 1.0, 2.0, 3.0)], 's', 'both')
        self.assertEqual((self.store.lists(both)[0]['name'], self.store.has('Дом (2)'), self.store.has('Гараж')), ('Дом (2)', True, False))
        self.store.remove(both)
        again = self.store.load('Дом', [('9', 1.0, 2.0, 3.0)], 's', 'replace')
        self.assertTrue(self.store.agree(again, 's#1') and self.store.agree(again, 's'))
        self.assertFalse(self.store.agree(999, 's'))
        self.assertEqual([(item['id'], item['name'], len(item['targets'])) for item in self.store.lists()], [(again, 'Дом', 1), (other, 'Склад', 1)])
        self.assertNotEqual(first, again)
        target, own = self.store.target(self.store.lists(again)[0]['targets'][0]['id'])
        self.assertEqual((target['name'], own['system']), ('9', 's'))
        self.assertTrue(self.store.remove(again))
        self.assertIsNone(self.store.target(target['id']))
        with self.assertRaisesRegex(ValueError, 'Invalid name'):
            self.store.load(' ', [], 's')


if __name__ == '__main__':
    unittest.main()
