"""Points of a project: reading a list, the way to a point, what is set out."""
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
        parse, a = self.ns['parse'], [('1', 602010.25, 2388015.4, 135.2), ('2', 602011.0, 2388016.0, 135.0)]
        for text in ('1 602010.25 2388015.40 135.20\n2 602011 2388016 135',
                     '\ufeffИмя;X;Y;H\r\n1;602010,25;2388015,40;135,20\r\n2;602011;2388016;135;угол\r\n\r\n',
                     '1,602010.25,2388015.40,135.20,fence\n2,602011,2388016,135,',
                     '1\t2388015.40\t602010.25\t135.20\n2\t2388016\t602011\t135',
                     '1,fence,2388015.40,602010.25,135.20\n2,,2388016,602011,135',
                     '602010.25 2388015.40 135.20\n602011 2388016 135',
                     '2388015,40 602010,25 135,20\n2388016 602011 135'):
            with self.subTest(text):
                self.assertEqual(parse(text, PLACES), a)
        self.assertEqual(parse('К-1; 602010; 2388015', PLACES), [('К-1', 602010.0, 2388015.0, None)])
        self.assertEqual(parse('1 602010 2388015 130'), [('1', 602010.0, 2388015.0, 130.0)])
        for text, words in (('', 'No points'), ('hello', 'No points'), ('1 602010 2388015 130\nhello', 'Invalid line'), ('1 5000000 14000000 130', 'far from the work'),
                            ('1 602010 2388015 130\n' * 5001, 'Too many'), ('x' * 1_000_001, 'Too many')):
            with self.assertRaisesRegex(ValueError, words):
                parse(text, PLACES)

    def test_the_way_to_a_point(self):
        go = self.ns['aim']({'x': 103.0, 'y': 196.0, 'h': 50.0}, 100.0, 200.0, 49.5)
        self.assertEqual((go['north'], go['east'], go['way'], go['up']), (3.0, -4.0, 5.0, 0.5))
        self.assertAlmostEqual(go['turn'], 306.87, places=2)
        self.assertIsNone(self.ns['aim']({'x': 1, 'y': 1, 'h': None}, 0, 0, 3)['up'])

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
        again = self.store.load('Дом', [('9', 1.0, 2.0, 3.0)], 's')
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
