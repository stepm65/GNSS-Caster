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
        self.points = [{'id': i, 'started': 100 + i, 'rover': 'r', 'survey_id': 1, 'name': name} for i, name in ((1, '15'), (2, '15'), (3, '../a:b'))]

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
        alive = self.points
        with self.assertRaisesRegex(ValueError, 'Too many photos: '):
            self.store.add(self.points[1], JPEG, lambda: alive)
        self.assertEqual(len(self.store.of(self.points)[1]), 20)
        self.store.add(self.points[1], JPEG, lambda: alive[1:])     # those of a deleted point give their place
        self.assertEqual(list(self.store.of(self.points)), [2])

    def caster(self, name):
        (self.folder / name).mkdir()
        other = self.ns['Photos']()
        other.init_app(NS(config={'INSTANCE_DIR': str(self.folder / name)}))
        return other

    def test_parcels_carry_new_photos_to_another_caster(self):
        parcel, other = self.folder / 'parcel', self.caster('other')
        self.assertEqual((self.store.pack('a', parcel), self.store.waiting('a'), self.store.link(self.points)), ([], (0, 0), 0))
        for i, point in enumerate(self.points):
            self.store.add(point, JPEG + bytes([i]))
        self.store.pack.__globals__['MAX_PARCEL'] = 210      # two photos
        sizes = []
        while found := self.store.pack('a', parcel):
            sizes.append(found)
            self.store.mark_sent('a', found)
            self.assertEqual((other.unpack(parcel, 'a'), other.unpack(parcel, 'a')), ((len(found), 0), (0, len(found))))       # again: nothing is doubled
            parcel.unlink()
        self.assertEqual(sizes, [[1, 2], [3]])
        self.assertEqual((self.store.waiting('a'), self.store.waiting('b'), other.waiting('a')), ((3, 0), (3, 3), (3, 0)))
        self.assertEqual(other.of(self.points), self.store.of(self.points))
        with closing(sqlite3.connect(parcel)) as db, db:
            db.execute('CREATE TABLE photo (point_id INTEGER, started INTEGER, taken INTEGER, body BLOB)')
            db.execute("INSERT INTO photo VALUES (1, 2, 3, '<svg>')")
        with self.assertRaisesRegex(ValueError, 'Invalid photo'):
            other.unpack(parcel)

    def test_a_photo_finds_its_point_by_the_rover_and_the_second(self):
        parcel, other = self.folder / 'parcel', self.caster('other')
        pair = [{'id': 1, 'started': 100, 'rover': 'a'}, {'id': 2, 'started': 100, 'rover': 'b'}]
        for point in pair:
            self.store.add(point, JPEG)         # the same picture, the same second
        # The other caster had points of its own: these two have other numbers there.
        there = [{'id': 1, 'started': 7, 'rover': 'a'}, {'id': 8, 'started': 100, 'rover': 'b'}, {'id': 9, 'started': 100, 'rover': 'a'}]
        other.add(there[0], JPEG)
        self.store.pack('a', parcel)
        self.assertEqual(other.unpack(parcel, 'a'), (2, 0))
        self.assertEqual(other.of(there), {1: [1], 9: [2], 8: [3]})
        self.assertEqual(other.link(there[:1]), 2)
        self.assertEqual(other.waiting('a'), (3, 1))        # its own photo still waits

    def test_photos_of_old_versions_are_joined(self):
        with closing(sqlite3.connect(self.folder / 'photos.sqlite')) as db, db:
            db.execute('CREATE TABLE photo (id INTEGER PRIMARY KEY AUTOINCREMENT, point_id INTEGER NOT NULL, started INTEGER NOT NULL, taken INTEGER NOT NULL, size INTEGER NOT NULL, body BLOB NOT NULL)')
            db.executemany('INSERT INTO photo(point_id, started, taken, size, body) VALUES (?,?,5,100,?)', [(1, 101, JPEG), (2, 102, JPEG), (50, 3, JPEG)])
        self.assertEqual(self.store.of(self.points), {1: [1], 2: [2]})
        self.store.mark_sent('a', until=1)
        self.assertEqual(self.store.waiting('a'), (3, 2))
        self.assertEqual(self.store.link(self.points), 1)
        self.assertEqual(self.store.of([{**self.points[0], 'id': 77}]), {77: [1]})
        # A parcel of 3.28 has no rover: what is here already is not doubled.
        parcel = self.folder / 'parcel'
        with closing(sqlite3.connect(parcel)) as db, db:
            db.execute('CREATE TABLE photo (point_id INTEGER, started INTEGER, taken INTEGER, body BLOB)')
            db.executemany('INSERT INTO photo VALUES (?,?,5,?)', [(2, 102, JPEG), (3, 103, JPEG)])
        self.assertEqual(self.store.unpack(parcel, 'a'), (1, 1))
        self.assertEqual((self.store.of(self.points), self.store.waiting('a')), ({1: [1], 2: [2], 3: [4]}, (4, 1)))

    def test_an_archive_has_safe_and_different_names(self):
        for point in self.points:
            self.store.add(point, JPEG)
        out = io.BytesIO()
        self.assertEqual(self.store.archive(self.points, out, {1: 'Дом 12/2'}), 3)
        names = zipfile.ZipFile(out).namelist()
        self.assertEqual(names, ['Дом 12_2/15_1.jpg', 'Дом 12_2/15_2_1.jpg', 'Дом 12_2/a_b_1.jpg'])


if __name__ == '__main__':
    unittest.main()
