"""Volumes of earthworks against figures whose volume is known."""
import math
import random
import unittest

from test_rover_points import module

NORTH, EAST = 602000.0, 2388000.0
place = lambda x, y, h: (NORTH + x, EAST + y, h)
SQUARE = [place(0, 0, 0), place(10, 0, 0), place(10, 10, 0), place(0, 10, 0)]


def triangles():
    source = module.__globals__['SOURCE'].split('def triangles(points):', 1)[1].split('\ndef ', 1)[0]
    names = {'math': math}
    exec('def triangles(points):' + source, names)
    return names['triangles']


class VolumeTests(unittest.TestCase):
    def setUp(self):
        self.ns, self.net = module('ntrip/volume.py'), triangles()

    def count(self, points, lines=(), **more):
        return self.ns['volume'](points, list(lines), self.net, **more)

    def check(self, found, above, below, area):
        for key, value in (('above', above), ('below', below), ('area', area)):
            self.assertAlmostEqual(found[key], value, places=5, msg=key)

    def test_figures(self):
        self.check(self.count([*SQUARE, place(5, 5, 3)], level=0), 100, 0, 100)
        self.check(self.count([*SQUARE, place(5, 5, 3)], edge=SQUARE), 100, 0, 100)
        ground = [place(x, y, 0.1 * x) for x in range(0, 21, 4) for y in range(0, 21, 4)]
        self.check(self.count(ground, level=1), 100, 100, 400)
        # A pit with a flat bottom: its edges are followed though the points are few.
        top = [place(0, 0, 100), place(20, 0, 100), place(20, 20, 100), place(0, 20, 100)]
        bottom = [place(5, 5, 97), place(15, 5, 97), place(15, 15, 97), place(5, 15, 97)]
        self.check(self.count(top + bottom, [bottom + bottom[:1]], edge=top), 0, 700, 400)

    def test_two_objects_and_a_bent_edge(self):
        before = [place(x, y, 100 + 0.1 * x) for x in range(-10, 31, 5) for y in range(-10, 31, 5)]
        after = [place(x, y, 101 + 0.1 * x) for x in range(0, 21, 4) for y in range(0, 21, 4)]
        self.check(self.count(after, other=(before, [])), 400, 0, 400)
        corner = [place(x, y, 2) for x, y in ((0, 0), (10, 0), (10, 4), (4, 4), (4, 10), (0, 10))]
        flat = [place(x, y, 2) for x in range(-2, 13, 2) for y in range(-2, 13, 2)]
        for edge in (corner, corner[::-1]):
            self.check(self.count(flat, level=0, edge=edge), 128, 0, 64)
        self.assertGreater(self.count(after, other=(before, []))['rare'], 4)

    def test_refusals(self):
        bow = [SQUARE[0], SQUARE[1], SQUARE[3], SQUARE[2]]
        far = [place(1000 + x, y, 0) for x, y in ((0, 0), (10, 0), (0, 10))]
        for asked, words in (({'points': SQUARE[:2], 'level': 0}, 'No points'), ({'points': SQUARE, 'edge': bow}, 'cross each other'), ({'points': SQUARE}, 'Invalid request'),
                             ({'points': SQUARE, 'edge': SQUARE[:2]}, 'three points'), ({'points': SQUARE, 'other': (far, [])}, 'No points in common'),
                             ({'points': [place(i % 90, i // 90, 0) for i in range(6100)], 'level': 0}, 'Too many points for a volume')):
            with self.subTest(words), self.assertRaisesRegex(ValueError, words):
                self.count(**asked)

    def test_chosen_sides_are_in_the_net_and_nothing_is_lost(self):
        size = lambda mesh: sum(abs(mesh.turn(*face)) for face in mesh.faces())
        for seed in range(60):
            chance = random.Random(seed)
            corners = [(chance.uniform(0, 50), chance.uniform(0, 50), 0.0) for _ in range(40)] if seed % 3 else [(x * 2.0, y * 2.0, 0.0) for x in range(6) for y in range(6)]
            mesh = self.ns['Mesh'](corners, self.net(corners))
            whole = size(mesh)
            a, b = chance.sample(range(len(corners)), 2)
            mesh.fix(a, b)
            self.assertAlmostEqual(size(mesh), whole, places=6)
            self.assertTrue(all(len(ends) <= 2 for ends in mesh.third.values()))
            if not any(abs(mesh.turn(a, b, i)) < 1 for i in range(len(corners)) if i not in (a, b)):
                self.assertIn(mesh.key(a, b), mesh.third)


if __name__ == '__main__':
    unittest.main()
