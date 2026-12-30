"""Old plans of AutoCAD under the points: the store and the zone they are in."""
import json
import math
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace as NS, ModuleType
import unittest
from unittest.mock import patch

from test_rover_points import module


def part(**more):
    return {'paths': [[0, 7, 0, [0, 0, 10_000, 0, 10_000, 5_000]], [1, '#a52a00', 1, [1, 2, 3, 4, 5, 6]]],
            'texts': [[0, 256, 'Школа\nд. 5', -500, 700, 860, 2558, 0, 3]], **more}


class DrawingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        geo = ModuleType('app.geo')
        geo.__dict__.update(module('geo.py'))
        app = ModuleType('app')
        app.geo = self.geo = geo
        patcher = patch.dict(sys.modules, {'app': app, 'app.geo': geo})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.ns = module('ntrip/drawings.py')
        self.store = self.ns['Drawings']()
        self.store.init_app(NS(config={'INSTANCE_DIR': folder.name}))
        self.folder = Path(folder.name)

    def load(self, name='old.dwg', last=True, **more):
        return self.store.load({'name': name, 'layers': ['0', 'Слой1'], 'x': 602000, 'y': 2388000, 'last': last, **part(), **more})

    def test_what_is_near_a_window_goes_to_the_sheet(self):
        self.load()
        plan, = self.store.drawings()
        found = list(self.store.near(plan, (601995, 602020, 2387990, 2388010)))
        self.assertEqual([item[0] for item in found], ['line', 'line', 'text'])
        self.assertEqual(found[0][1][-1], (602010, 2388005))
        self.assertEqual(found[1][1][0], found[1][1][-1])      # closed
        self.assertEqual(found[2][3:5], ('Школа\nд. 5', 0.86))
        self.assertEqual(list(self.store.near(plan, (0, 10, 0, 10))), [])
        # Another plane: turned by a quarter.
        turned = list(self.store.near(plan, (601995, 602020, 2387990, 2388010), lambda n, e: (e, -n)))
        self.assertAlmostEqual(turned[2][5] - found[2][5], math.pi / 2)

    def test_nine_places_are_enough_for_another_zone(self):
        convert, locator = self.geo.convert, self.geo.locator
        here, there = ({'system': name, 'dx': 0.0, 'dy': 0.0, 'dh': 0.0} for name in ('msk22-2', 'msk22-1'))
        x, y = convert(here, 53.4, 83.8, 200.0)[:2]
        back = locator(here, 53.4, 83.8, 200.0)
        exact = lambda n, e: convert(there, *back(n, e), 200.0)[:2]
        place = self.ns['quick'](exact, (x - 1000, x + 1000, y - 1000, y + 1000))
        for dn, de in ((-700, 300), (512, -913), (999, 999)):
            self.assertLess(math.dist(place(x + dn, y + de), exact(x + dn, y + de)), 0.002)

    def test_a_plan_comes_in_parts_and_a_newer_one_replaces_it(self):
        self.assertEqual((self.store.drawings(), list(self.folder.iterdir())), ([], []))
        number = self.load(last=False)
        self.assertEqual(self.store.drawings(), [])     # not whole yet
        self.store.load({'drawing': number, 'paths': [[1, 1, 0, [-20_000, 0, 0, 30_000]]], 'last': True}, lambda x, y: f'{x:.0f} {y:.0f}')
        item, = self.store.drawings()
        self.assertEqual((item['points'], item['edges'], item['system']), (9, [601980, 602010, 2388000, 2388030], '601995 2388015'))
        body = json.loads(self.store.body(number))
        self.assertEqual((len(body), body[0], body[1]['paths']), (2, {'paths': part()['paths'], 'texts': part()['texts']}, [[1, 1, 0, [-20_000, 0, 0, 30_000]]]))
        self.assertNotEqual(self.load(), number)
        self.assertEqual(len(self.store.drawings()), 1)
        with self.assertRaises(ValueError):
            self.store.load({'drawing': number, **part()})      # it is finished and gone
        self.assertTrue(self.store.set_system(self.store.drawings()[0]['id'], 'msk22-1'))
        self.assertTrue(self.store.remove(self.store.drawings()[0]['id']))
        self.assertEqual((self.store.drawings(), self.store.remove(5)), ([], False))

    def test_wrong_things_are_refused_whole(self):
        for wrong in ({'name': ''}, {'layers': []}, {'layers': 'ab'}, {'x': 1e9}, {'x': 'nan'}, {'paths': [], 'texts': []},
                      {'paths': [[2, 7, 0, [0, 0]]]}, {'paths': [[0, 300, 0, [0, 0]]]}, {'paths': [[0, 'red', 0, [0, 0]]]}, {'paths': [[0, 7, 0, [0]]]},
                      {'paths': [[0, 7, 0, [0, .5]]]}, {'paths': [[0, 7, 0, [0, 10**12]]]}, {'paths': [[0, 7]]}, {'paths': 5},
                      {'texts': [[0, 7, 'a', 0, 0, 0, 0, 0, 0]]}, {'texts': [[0, 7, 'a', 0, 0, 100, 0, 4, 0]]}):
            with self.subTest(wrong), self.assertRaises(ValueError):
                self.load(**wrong)
        self.assertEqual(self.store.drawings(), [])
        self.ns['MAX_POINTS'] = 6
        with self.assertRaisesRegex(ValueError, 'Too many lines'):
            self.load()
        text = json.loads(self.ns['check_part']({'texts': [[0, 7, 'a\x00\tb\n<c>', 0, 0, 1, 0, 0, 0]]}, 1)[0])['texts'][0][2]
        self.assertEqual(text, 'a b\n<c>')

    def test_the_zone_is_found_by_the_base(self):
        choose, geo = self.ns['choose_system'], self.geo
        base = (52.6, 82.0, 200.0)       # zone 1 of the Altai region ends near here
        system = geo.check_system({'system': 'msk22-2'})
        for name, found in (('msk22-2', ''), ('msk22-1', 'msk22-1'), ('msk54-3', 'msk54-3')):
            x, y = geo.convert(geo.check_system({'system': name}), *base)[:2]
            name, away = choose(system, x + 900, y - 1200, [base])
            self.assertEqual(name, found)
            self.assertAlmostEqual(away, 1500, delta=1)
        name, away = choose(system, 100.0, 200.0, [base])       # a plan with its own zero
        self.assertEqual((name, away > 1e5), ('', True))
        self.assertEqual(choose(system, 1, 1, []), ('', None))

    def test_nine_places_put_the_whole_plan_on_the_map(self):
        """What the browser does with the grid, against the exact way back."""
        geo = self.geo
        system = geo.check_system({'system': 'msk22-2'})
        find = geo.locator(system, 53.3, 83.7, 200.0)
        south, west, size = 640000.0, 2380000.0, 6000.0
        grid = [find(south + i * size / 2, west + j * size / 2) for i in range(3) for j in range(3)]
        weights = lambda t: ((1 - t) * (1 - 2 * t), 4 * t * (1 - t), t * (2 * t - 1))
        worst = 0
        for i in range(8):
            for j in range(8):
                a, b = weights(i / 7), weights(j / 7)
                lat, lon = (sum(a[k // 3] * b[k % 3] * grid[k][n] for k in range(9)) for n in (0, 1))
                x, y = geo.convert(system, lat, lon, 200.0)[:2]
                worst = max(worst, math.hypot(x - south - i * size / 7, y - west - j * size / 7))
        self.assertLess(worst, 0.01)


if __name__ == '__main__':
    unittest.main()
