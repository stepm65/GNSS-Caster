"""Photos of points."""
from contextlib import closing
import io
import sqlite3
from pathlib import Path
import tempfile
from types import SimpleNamespace as NS
import unittest
import zipfile

from test_rover_points import module

JPEG = b'\xff\xd8\xff\xe0' + b'x' * 96


class PhotoTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ns = module('ntrip/photos.py')
        self.store = self.ns['Photos']()
        self.store.init_app(NS(config={'INSTANCE_DIR': folder.name}))
        self.folder = Path(folder.name)
        self.points = [{'id': i, 'started': 100 + i, 'survey_id': 1, 'name': name} for i, name in ((1, '15'), (2, '15'), (3, '../a:b'))]

    def test_a_photo_belongs_to_its_point_only(self):
        self.assertEqual((self.store.of(self.points), self.store.body(1), self.store.remove(1)), ({}, None, False))
        self.assertEqual(list(self.folder.iterdir()), [])
        self.assertEqual([self.store.add(self.points[0], JPEG) for _ in range(2)], [1, 2])
        self.assertEqual(self.store.of(self.points), {1: [1, 2]})
        self.assertEqual(self.store.body(1), JPEG)
        # Another point got this number after a restore.
        self.assertEqual(self.store.of([{**self.points[0], 'started': 5}]), {})
        self.assertTrue(self.store.remove(1))
        self.assertEqual(self.store.of(self.points), {1: [2]})

    def test_limits(self):
        for wrong in (b'', b'<svg/>', JPEG + b'x' * 5_000_000):
            with self.assertRaisesRegex(ValueError, 'Invalid photo'):
                self.store.add(self.points[0], wrong)
        for _ in range(20):
            self.store.add(self.points[0], JPEG)
        with self.assertRaisesRegex(ValueError, 'at one point'):
            self.store.add(self.points[0], JPEG)
        self.ns['MAX_TOTAL'] = 2050
        self.store.__class__.add.__globals__['MAX_TOTAL'] = 2050
        alive = {(p['id'], p['started']) for p in self.points}
        with self.assertRaisesRegex(ValueError, 'Too many photos: '):
            self.store.add(self.points[1], JPEG, lambda: alive)
        self.assertEqual(len(self.store.of(self.points)[1]), 20)
        self.store.add(self.points[1], JPEG, lambda: alive - {(1, 101)})     # those of a deleted point give their place
        self.assertEqual(list(self.store.of(self.points)), [2])

    def test_parcels_carry_new_photos_to_another_caster(self):
        parcel, other = self.folder / 'parcel', self.ns['Photos']()
        self.assertEqual((self.store.pack(0, parcel), self.store.waiting(0), self.store.latest()), (None, (0, 0), 0))
        (self.folder / 'other').mkdir()
        other.init_app(NS(config={'INSTANCE_DIR': str(self.folder / 'other')}))
        for i, point in enumerate(self.points):
            self.store.add(point, JPEG + bytes([i]))
        self.ns['MAX_PARCEL'] = self.store.pack.__globals__['MAX_PARCEL'] = 210      # two photos
        after, sizes = 0, []
        while found := self.store.pack(after, parcel):
            sizes.append(found)
            after = found[1]
            self.assertEqual(other.unpack(parcel), found[1] - found[0] + 1)
            self.assertEqual(other.unpack(parcel), 0)       # again: nothing is doubled
            parcel.unlink()
        self.assertEqual(sizes, [(1, 2), (3, 3)])
        self.assertEqual((self.store.waiting(2), self.store.waiting(3)), ((3, 1), (3, 0)))
        self.assertEqual(other.of(self.points), self.store.of(self.points))
        with closing(sqlite3.connect(parcel)) as db, db:
            db.execute('CREATE TABLE photo (point_id INTEGER, started INTEGER, taken INTEGER, body BLOB)')
            db.execute("INSERT INTO photo VALUES (1, 2, 3, '<svg>')")
        with self.assertRaisesRegex(ValueError, 'Invalid photo'):
            other.unpack(parcel)

    def test_an_archive_has_safe_and_different_names(self):
        for point in self.points:
            self.store.add(point, JPEG)
        out = io.BytesIO()
        self.assertEqual(self.store.archive(self.points, out, {1: 'Дом 12/2'}), 3)
        names = zipfile.ZipFile(out).namelist()
        self.assertEqual(names, ['Дом 12_2/15_1.jpg', 'Дом 12_2/15_2_1.jpg', 'Дом 12_2/a_b_1.jpg'])


if __name__ == '__main__':
    unittest.main()
