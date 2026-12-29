"""Boundaries from the files of Rosreestr: the store and the way from the plane to the map."""
import json
import math
from pathlib import Path
import tempfile
from types import SimpleNamespace as NS
import unittest

from test_rover_points import module
from test_security_regressions import SOURCE


def parcel(number='22:01:010101:5', x=602000.0, y=2388000.0, size=20.0, **more):
    ring = [[x, y], [x, y + size], [x + size, y + size], [x + size, y], [x, y]]
    return {'kind': 'land', 'number': number, 'area': size * size, 'purpose': 'Дом', 'address': 'ул. Садовая', 'accuracy': 0.1, 'rings': [ring], **more}


class CadastreTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ns = module('ntrip/cadastre.py')
        self.store = self.ns['Cadastre']()
        self.store.init_app(NS(config={'INSTANCE_DIR': folder.name}))
        self.folder = Path(folder.name)

    def load(self, items, name='22:01:010101', formed='2026-12-01', **more):
        return self.store.load({'name': name, 'formed': formed, 'system': 'МСК-22, зона 2', 'items': items, 'last': True, **more})

    def test_nothing_is_made_until_a_file_is_loaded(self):
        self.assertEqual((self.store.plans(), self.store.near(1, 1, 100)), ([], []))
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_a_file_comes_in_parts_and_a_newer_one_replaces_it(self):
        number = self.load([parcel()], last=False)
        self.assertEqual((self.store.plans(), self.store.near(602000, 2388000, 100)), ([], []))      # not whole yet
        self.assertEqual(self.store.load({'plan': number, 'items': [parcel('22:01:010101:6', 602030)], 'last': True}), number)
        plan, = self.store.plans()
        self.assertEqual((plan['name'], plan['formed'], plan['objects'], plan['x']), ('22:01:010101', '2026-12-01', 2, 602025))
        with self.assertRaises(ValueError):
            self.store.load({'plan': number, 'items': [parcel()], 'last': True})       # finished already
        self.load([parcel('22:01:010101:7')], formed='2026-12-20')
        self.assertEqual([(item['number'], item['formed']) for item in self.store.near(602000, 2388000, 100)], [('22:01:010101:7', '2026-12-20')])
        self.load([parcel('22:01:010102:1', 700000)], name='22:01:010102')
        self.assertEqual(len(self.store.plans()), 2)
        self.assertTrue(self.store.remove(self.store.plans()[0]['id']))
        self.assertFalse(self.store.remove(999))
        self.assertEqual(self.store.near(602000, 2388000, 100), [])

    def test_only_what_is_near_and_small_things_first(self):
        self.load([parcel('zone', 601000, 2387000, 3000, kind='zone'), parcel('far', 610000), parcel('near')])
        self.assertEqual([item['number'] for item in self.store.near(602010, 2388010, 50)], ['near', 'zone'])
        self.assertEqual([item['number'] for item in self.store.near(602010, 2388010, 50, 1)], ['near'])

    def test_wrong_boundaries_change_nothing(self):
        wrong = ({'kind': 'x'}, {'rings': []}, {'rings': [[[1, 2]]]}, {'rings': [[[1, 2], [3, 'x']]]}, {'rings': [[[1, 2], [3, math.inf]]]},
                 {'rings': [[[1, 2], [3, 1e9]]]}, {'rings': 'ab'}, {'rings': [[1, 2], [3, 4]]}, {'rings': [[[0, 0]] * 30000]})
        for change in wrong:
            with self.subTest(str(change)[:40]), self.assertRaises(ValueError):
                self.load([parcel(), {**parcel(), **change}])
        for more in ({'items': 'x'}, {'items': []}, {'name': ''}, {'formed': 'yesterday'}):
            with self.subTest(more), self.assertRaises(ValueError):
                self.store.load({'name': 'a', 'formed': '', 'system': '', 'items': [parcel()], 'last': True, **more})
        self.assertEqual(self.store.plans(), [])

    def test_texts_are_cleaned_and_amounts_checked(self):
        self.load([parcel(address=' ул.\n Мира\x00 ' + 'x' * 900, area='abc', accuracy=-1)])
        item, = self.store.near(602000, 2388000, 50)
        self.assertTrue(item['address'].startswith('ул. Мира xxx'))
        self.assertEqual((len(item['address']), item['area'], item['accuracy']), (400, None, None))

    def test_the_way_back_from_the_plane_is_exact_for_every_system(self):
        geo = module('geo.py')
        fit = {'north': 602000.0, 'east': 2388000.0, 'dx': 0.4, 'dy': -1.2, 'dh': 0.1, 'scale': 2e-5, 'turn': 3e-5, 'tilt_north': 0, 'tilt_east': 0}
        shift = {'dx': 0.5, 'dy': -1.25, 'dh': 0.0}
        for config in ({'system': 'msk22-2', **shift}, {'system': 'msk22-2', **shift, 'fit': fit}, {'system': 'sk42', **shift}, {'system': 'utm', **shift}):
            find = geo['locator'](config, 53.36, 83.79)
            for lat, lon in ((53.36, 83.79), (53.373, 83.812), (53.347, 83.768)):
                x, y = geo['convert'](config, lat, lon, 0.0)[:2]
                back = find(x, y)
                self.assertLess(abs(back[0] - lat) * 111320, 1e-4, config)
                self.assertLess(abs(back[1] - lon) * 66450, 1e-4, config)

    def test_corners_are_counted_once_for_a_system(self):
        self.load([parcel()])
        item, asked = self.store.near(602000, 2388000, 50)[0], []
        find = lambda x, y: (asked.append(1) or 53.0, 83.0)
        first = self.store.placed(item, 'a', find)
        self.assertEqual(first[0][0], (602000.0, 2388000.0, 53.0, 83.0))
        self.store.placed(item, 'a', find)
        self.assertEqual(len(asked), 5)
        self.store.placed(item, 'b', find)
        self.assertEqual(len(asked), 10)

    def test_it_is_installed_and_wired(self):
        for part in ('from app.ntrip.cadastre import cadastre\n        cadastre.init_app(app)', 'repair_installed_app_file_from_installer "ntrip/cadastre.py"'):
            self.assertIn(part, SOURCE)


if __name__ == '__main__':
    unittest.main()
