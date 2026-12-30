"""A plan of the survey on a sheet: the surface, the paper, PDF and DXF."""
import math
from pathlib import Path
import random
import re
import sys
from types import ModuleType
import unittest
from unittest.mock import patch
import zlib

SOURCE = (Path(__file__).resolve().parents[1] / 'gnss-caster-install.sh').read_text(encoding='utf-8')


def module(path, name):
    body = SOURCE.split(f"cat > $APP/{path} << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
    result = ModuleType(name)
    exec(compile(body, path, 'exec'), result.__dict__)
    return result


def row(x, y, h=100.0, **more):
    return {'x': 602000.0 + x, 'y': 2388000.0 + y, 'h': h, 'name': '1', 'kind': '', **more}


class SheetTests(unittest.TestCase):
    def setUp(self):
        packages = {name: ModuleType(name) for name in ('app', 'app.ntrip')}
        for item in packages.values():
            item.__path__ = []
        self.points = module('ntrip/points.py', 'app.ntrip.points')
        with patch.dict(sys.modules, {**packages, 'app.ntrip.points': self.points}):
            self.sheet = module('ntrip/sheet.py', 'app.ntrip.sheet')

    def test_triangles_cover_the_hull_without_overlaps(self):
        random.seed(3)
        cases = {'net': [(i * 10.0, j * 10.0) for i in range(12) for j in range(12)],
                 'random': [(random.uniform(0, 110), random.uniform(0, 110)) for _ in range(300)] + [(0, 0), (0, 110), (110, 0), (110, 110)]}
        for name, places in cases.items():
            with self.subTest(name):
                area = lambda a, b, c: abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
                found = self.sheet.triangles(places)
                self.assertAlmostEqual(sum(area(*(places[i] for i in item)) for item in found), 110 * 110, delta=0.5)
                self.assertEqual({i for item in found for i in item}, set(range(len(places))))
        for few in ([], [(0, 0)], [(0, 0), (1, 1)]):
            self.assertEqual(self.sheet.triangles(few), [])

    def test_contours_lie_on_their_height(self):
        # A cone: contours are circles, closed, each at its own distance from the top.
        rows = [row(0, 0, 110)] + [row(r * math.cos(a / 24 * math.tau), r * math.sin(a / 24 * math.tau), 110 - r / 5) for r in range(5, 41, 5) for a in range(24)]
        points, found = self.sheet.surface(rows)
        lines = self.sheet.contours(points, found, 1.0)
        self.assertEqual([round(line[0]) for line in lines], list(range(103, 110)))
        for height, path, closed in lines:
            self.assertTrue(closed)
            for x, y in path:
                self.assertAlmostEqual(math.hypot(x - 602000, y - 2388000), (110 - height) * 5, delta=0.35)
        # Heights equal to a level, a flat place, an interval that is too small.
        flat = self.sheet.surface([row(i * 5, j * 5, 100) for i in range(4) for j in range(4)])
        self.assertEqual(self.sheet.contours(*flat, 0.5), [])
        with self.assertRaisesRegex(ValueError, 'Too many contours'):
            self.sheet.contours(points, found, 0.01)

    def test_there_is_no_surface_over_empty_ground(self):
        rows = [row(i * 4 + far, j * 4, 100 + i) for far in (0, 500) for i in range(5) for j in range(5)]
        points, found = self.sheet.surface(rows)
        self.assertEqual(len(found), 2 * 32)

    def test_contours_stop_at_buildings(self):
        ring = [(4, -1), (6, -1), (6, 1), (4, 1)]
        self.assertEqual(self.sheet.outside([(0, 0), (10, 0)], False, [ring]), [([(0, 0), (4, 0)], False), ([(6, 0), (10, 0)], False)])
        loop = [(0, 0), (10, 0), (10, 10), (0, 10)]
        parts = self.sheet.outside(loop, True, [ring])
        self.assertEqual(len(parts), 1)
        self.assertAlmostEqual(self.sheet.length(parts[0][0]), 38)
        self.assertEqual(self.sheet.outside(loop, True, []), [(loop, True)])

    def test_the_paper_is_chosen_by_the_size_and_the_scale(self):
        size = lambda wide, high, **more: (lambda d: (d.width, d.height))(self.sheet.build([row(0, 0), row(high, wide)], [], self.sheet.check(more), 'S'))
        self.assertEqual(size(70, 70), (210, 297))
        self.assertEqual(size(150, 60), (420, 297))
        self.assertEqual(size(150, 150), (420, 594))
        self.assertEqual(size(150, 150, scale=1000), (210, 297))
        self.assertEqual(size(150, 150, scale=1000, format='A3')[0] * size(150, 150, scale=1000, format='A3')[1], 420 * 297)
        wide, high = size(700, 800)
        self.assertGreater(high, 1600)      # nothing standard: its own size
        with self.assertRaisesRegex(ValueError, 'does not fit'):
            size(150, 150, format='A4')
        with self.assertRaisesRegex(ValueError, 'does not fit'):
            size(90000, 90000)
        with self.assertRaisesRegex(ValueError, 'No points'):
            self.sheet.build([], [], self.sheet.check({}), 'S')

    def test_settings(self):
        check = self.sheet.check
        self.assertEqual((check({})['scale'], check({'scale': '2000'})['scale'], check({'interval': '0,25'})['interval']), (500, 2000, 0.25))
        self.assertEqual(check({'roles': [['A', 'B']]})['roles'], [['A', 'B']] + [['', '']] * 5)
        self.assertEqual(len(check({'object': 'x' * 999})['object']), 200)
        for wrong in ({'scale': 'x'}, {'scale': 5}, {'scale': 1e9}, {'scale': float('inf')}, {'interval': 'x'}, {'interval': 'nan'}, {'interval': -1},
                      {'format': 'A9'}, {'labels': 'x'}, []):
            with self.subTest(wrong), self.assertRaises(ValueError):
                check(wrong)

    def plan(self, **more):
        rows = [row(5 * i % 71, 11 * i % 97, 100 + i % 7 / 3, name=str(i), kind=kind) for i, kind in
                enumerate([*self.points.POINT_KINDS, *[''] * 40])]
        lines = [({'kind': kind, 'code': 'Гараж', 'closed': n % 2 == 1}, rows[n:n + 4]) for n, kind in enumerate([*self.points.LINE_KINDS, ''])]
        return rows, lines, self.sheet.build(rows, lines, self.sheet.check({'object': 'Дом (12) \\ №1', 'interval': 0.5, **more}), 'МСК-22, зона 2')

    def test_pdf_is_whole(self):
        rows, _, drawing = self.plan()
        body = self.sheet.pdf(drawing, 'План')
        self.assertTrue(body.startswith(b'%PDF-1.5') and body.endswith(b'%%EOF\n'))
        for number, place in enumerate(re.findall(rb'^(\d{10}) 00000 n', body, re.M), 1):
            self.assertTrue(body[int(place):].startswith(b'%d 0 obj' % number))
        self.assertEqual(int(re.search(rb'startxref\n(\d+)', body)[1]), body.index(b'xref\n0 '))
        content = zlib.decompress(body.split(b'4 0 obj', 1)[1].split(b'stream\n', 1)[1].split(b'\nendstream', 1)[0]).decode('ascii')
        self.assertEqual(content.count('BT'), content.count('ET'))
        self.assertNotRegex(content, r'nan|inf|e-\d')
        code = ''.join(f'{self.sheet.GLYPHS[char][0]:04X}' for char in 'Гараж')
        self.assertIn(code, content)

    def test_dxf_keeps_places_and_russian_layers(self):
        rows, lines, drawing = self.plan(scale=1000)
        body = self.sheet.dxf(drawing)
        text = body.decode('cp1251')
        self.assertNotRegex(text, r'@[A-Z]')      # every place of the empty drawing is filled
        cells = text.split('\r\n')
        self.assertIn('Водопровод', cells)
        at = cells.index('*Active')
        self.assertGreater(float(cells[cells.index('12', at) + 1]), 2380000)      # it opens at the plan
        self.assertGreater(float(cells[cells.index('22', at) + 1]), 600000)
        handles = [cells[i + 1] for i in range(0, len(cells) - 1, 2) if cells[i].strip() == '5']
        self.assertEqual(len(handles), len(set(handles)))
        try:
            import ezdxf
            from io import StringIO
        except ImportError:
            return
        plan = ezdxf.read(StringIO(text.replace('\r\n', '\n')))
        report = plan.audit()
        self.assertFalse(report.errors + report.fixes)
        places = [tuple(round(value, 3) for value in point.dxf.location) for point in plan.modelspace().query('POINT')]
        self.assertEqual(places, [(round(item['y'], 3), round(item['x'], 3), round(item['h'], 3)) for item in rows])
        view = plan.viewports.get('*Active')[0].dxf
        page = [corner for corner in (drawing.ground(0, 0), drawing.ground(drawing.width, drawing.height))]
        self.assertAlmostEqual(view.center[0], (page[0][0] + page[1][0]) / 2, 3)
        self.assertGreaterEqual(view.height, page[1][1] - page[0][1])
        water = [line for line in plan.modelspace().query('LWPOLYLINE[layer=="Водопровод"]')]
        self.assertEqual([len(line) for line in water], [4])

    def records(self, data):
        """{handle: (kind, record)} of a DWG; every check sum is counted anew by plain rules."""
        def crc(part, value=0xC0C1):
            for byte in part:
                value ^= byte
                for _ in range(8):
                    value = value >> 1 ^ 0xA001 if value & 1 else value >> 1
            return value
        little = lambda at, size: int.from_bytes(data[at:at + size], 'little')
        self.assertEqual(data[:6], b'AC1015')
        self.assertEqual(crc(data[:0x4f], 0) ^ 0x8461, little(0x4f, 2))
        places = {data[at]: (little(at + 1, 4), little(at + 5, 4)) for at in range(0x19, 0x19 + 54, 9)}
        head, size = places[0]
        self.assertEqual(crc(data[head + 16:head + size - 18]), little(head + size - 18, 2))
        self.assertEqual(sum(places[5]), len(data))
        at, result = places[2][0], {}
        while True:
            length = int.from_bytes(data[at:at + 2], 'big')
            self.assertEqual(crc(data[at:at + length]), int.from_bytes(data[at + length:at + length + 2], 'big'))
            if length == 2:
                self.assertEqual(at + 4, sum(places[2]))
                return result
            self.assertLessEqual(length, 2040)
            spot, stop, number, offset = at + 2, at + length, 0, 0
            while spot < stop:
                for signed in (False, True):
                    value = shift = 0
                    while data[spot] & 128:
                        value, shift, spot = value | (data[spot] & 127) << shift, shift + 7, spot + 1
                    last = data[spot]
                    value |= (last & 63 if signed else last) << shift
                    spot += 1
                    if signed:
                        offset += -value if last & 64 else value
                    else:
                        number += value
                long, skip = little(offset, 2), 2
                if long & 0x8000:
                    long, skip = long & 0x7fff | little(offset + 2, 2) << 15, 4
                body = data[offset + skip:offset + skip + long]
                self.assertEqual(crc(data[offset:offset + skip + long]), little(offset + skip + long, 2))
                # Kinds above 255 are the classes of the empty drawing: they take two bytes.
                result[number] = (body[0] & 63) << 2 | body[1] >> 6 if body[0] >> 6 == 1 else 500, body
            at += length + 2

    def test_dwg_is_whole_and_holds_the_same_things(self):
        settings = self.sheet.check({'interval': 0.5})
        rows, lines, _ = self.plan()
        many = [row(i % 60, i // 60, 100 + i % 9 / 4, name=str(i)) for i in range(3000)]
        for points, ways in ((rows, lines), (many, [])):
            text = self.sheet.make(points, ways, settings, 'S', 'dxf')[0].decode('cp1251').split('\r\n')
            data = self.sheet.make(points, ways, settings, 'S', 'dwg')[0]
            found = self.records(data)
            count = lambda kind: sum(value[0] == kind for value in found.values())
            entities = text[text.index('ENTITIES'):]
            blocks = text[text.index('BLOCKS'):text.index('ENTITIES')]
            for name, kind in (('POINT', 27), ('INSERT', 7), ('LWPOLYLINE', 77), ('TEXT', 1), ('CIRCLE', 18), ('LINE', 19)):
                pairs = [part[i + 1] for part in (entities, blocks) for i in range(1, len(part) - 1, 2) if part[i].strip() == '0']
                self.assertEqual(count(kind), pairs.count(name), name)

    def test_a_power_line_is_signed_with_its_voltage(self):
        rows, lines, _ = self.plan()
        ends = [row(0, 0, 100), row(0, 60, 100), row(4, 62, 100), row(60, 62, 100)]
        for name, words, times in (('ЛЭП', 'ВЛ', 2), ('ЛЭП 10кВ', 'ВЛ 10 кВ', 2), ('ВЛ-0.4 кВ', 'ВЛ 0,4 кВ', 2), ('ЛЭП 12', 'ВЛ', 2)):
            line = {'kind': 'overhead', 'code': name, 'closed': False}
            text = self.sheet.make(ends, [(line, ends)], self.sheet.check({'contours': False}), 'S', 'dxf')[0].decode('cp1251').split('\r\n')
            self.assertEqual(text.count(words), times, name)

    def test_an_old_plan_lies_under_the_survey_and_not_on_the_stamp(self):
        rows = [row(x, y) for x in (0, 50) for y in (0, 50)]
        x, y = rows[0]['x'], rows[0]['y']
        asked = []

        def old(window):
            asked.append(window)
            yield 'line', [(x - 9000, y + 25), (x + 9000, y + 25)]
            yield 'line', [(x + step, y - 9000 if step % 2 else y + 9000) for step in range(-60, 0)]
            for down in range(4):
                yield 'text', x + 20, y + 20, 'Школа\nд. 5', 1.0, 0.3, 1, down
            yield 'text', x + 9000, y, 'далеко', 1.0, 0.0, 0, 0
        for legend in (False, True):
            settings = self.sheet.check({'legend': legend, 'contours': False, 'plans': [1, 'x', True]})
            self.assertEqual(settings['plans'], [1])
            draw = self.sheet.build(rows, [], settings, 'S', old)
            south, north, west, east = asked[-1]
            self.assertTrue(south < x < north and west < y < east)
            own = [item for item in draw.items if item[1] == self.sheet.OLD]
            self.assertEqual(sum(item[0] == 'text' for item in own), 8)
            left, top = draw.width - 5 - 185, 5 + 55 + 24
            for item in own:
                for px, py in item[2] if item[0] == 'line' else [item[2:4]]:
                    self.assertTrue(20 - 1e-6 <= px <= draw.width - 5 + 1e-6 and 5 - 1e-6 <= py <= draw.height - 5 + 1e-6)
                    self.assertFalse(px > left + 1e-6 and py < top - 1e-6)
        for kind in ('pdf', 'dxf', 'dwg'):
            body, _ = self.sheet.make(rows, [], settings, 'S', kind, None, old)
            self.assertNotEqual(body, self.sheet.make(rows, [], settings, 'S', kind)[0])
            if kind == 'dxf':
                self.assertIn('Старый план'.encode('cp1251'), body)
        self.sheet.MOST_OLD = 3
        with self.assertRaisesRegex(ValueError, 'Too many lines of the old plan'):
            self.sheet.build(rows, [], settings, 'S', old)

    def test_every_fourth_contour_is_thick_and_only_it_has_a_height(self):
        rows = [row(x, y, 134.6 + x / 20) for x in range(0, 81, 10) for y in range(0, 81, 10)]
        draw = self.sheet.build(rows, [], self.sheet.check({'labels': 'none'}), 'S')
        lines = {item[-1]: item[4] for item in draw.items if item[0] == 'line' and item[1] == 'Горизонтали' and item[-1] is not None}
        self.assertEqual({height for height, width in lines.items() if width > 0.2}, {136.0, 138.0})
        self.assertIn(136.5, lines)
        self.assertEqual({item[4] for item in draw.items if item[0] == 'text' and item[1] == 'Горизонтали'}, {'136', '138'})

    def test_captions_of_lines_and_points_stand_on_the_plan(self):
        ends = [row(0, 0, 100, note='КК-4'), row(0, 60, 100), row(4, 62, 100)]
        house = [row(20, 20), row(20, 40), row(35, 40), row(35, 20)]
        lines = [({'kind': 'sewer', 'code': 'К', 'closed': False, 'note': 'd-110 ПЭ, -1,8'}, ends),
                 ({'kind': 'building', 'code': '2КЖ', 'closed': True, 'note': 'разрушен'}, house)]
        for labels in ('heights', 'none'):
            draw = self.sheet.build(ends + house, lines, self.sheet.check({'contours': False, 'labels': labels}), 'S')
            texts = {item[4]: item for item in draw.items if item[0] == 'text'}
            self.assertEqual(texts['d-110 ПЭ, -1,8'][1], 'Канализация')
            self.assertEqual((texts['КК-4'][1], texts['разрушен'][1]), ('Подписи', 'Подписи'))
            self.assertLess(texts['разрушен'][3], texts['2КЖ'][3])
        x, y = draw.paper(602000, 2388030)
        self.assertLess(math.hypot(texts['d-110 ПЭ, -1,8'][2] - x, texts['d-110 ПЭ, -1,8'][3] - y), 45)
        self.assertGreater(abs(texts['d-110 ПЭ, -1,8'][3] - y), .5)      # beside the line, not on it
        body, _ = self.sheet.make(ends + house, lines, self.sheet.check({}), 'S', 'dxf')
        self.assertIn('d-110 ПЭ, -1,8'.encode('cp1251'), body)

    def test_the_table_of_signs_has_its_own_place(self):
        rows, lines, _ = self.plan()
        for scale in (200, 500, 1000):
            plain, more = (self.sheet.build(rows, lines, self.sheet.check({'legend': legend, 'scale': scale}), 'S') for legend in (False, True))
            texts = [item for item in more.items if item[0] == 'text']
            head = next(item for item in texts if item[4] == 'Условные обозначения')
            used = {self.sheet.LINE_KINDS[line['kind']][1] for line, _ in lines if line['kind']}
            self.assertLessEqual(used | {'Горизонталь', 'Отметка высоты, м'}, {item[4] for item in texts})
            self.assertGreaterEqual(more.width * more.height, plain.width * plain.height)
            # Nothing of the plan comes into the table.
            count = len(self.sheet.legend_items(rows, lines, self.sheet.check({})))
            n, e = [row['x'] for row in rows], [row['y'] for row in rows]
            k = 1000 / scale
            _, _, (left, top, wide) = self.sheet.layout(more.width, more.height, (max(e) - min(e)) * k + 28, (max(n) - min(n)) * k + 28, count)
            self.assertEqual((head[2], head[3]), (left, top - 6))
            low = top - self.sheet.legend_tall(count, wide)
            self.assertGreater(low, 5)
            for row in rows:
                x, y = more.paper(row['x'], row['y'])
                self.assertFalse(left < x < left + wide and low < y < top, scale)
            for item in more.items:
                if item[0] == 'line' and item[1] == 'Сетка':
                    x, y = item[2][0]
                    self.assertFalse(left < x < left + wide and low < y < top)
        self.assertEqual({item[1] for item in more.items[more.items.index(head):] if item[0] != 'x'}, {'Рамка'})

    def test_dwg_codes(self):
        bits = self.sheet._Bits()
        for value in (0, 256, 7, 300):
            bits.short(value)
        self.assertEqual(bits.bytes(), int('10' '11' '01' '00000111' '00' '00101100' '00000001', 2).to_bytes(4, 'big'))
        for value, former, size in ((1.5, 1.5, 2), (2388000.25, 2388000.2500001, 34), (2388000.25, 2388100.5, 50), (1.0, 2e9, 66)):
            bits = self.sheet._Bits()
            bits.changed(value, former)
            self.assertEqual(bits.size, size)

    def test_a_font_of_a_person(self):
        data = self.sheet.current_font().data
        font = self.sheet.read_font(data)
        self.assertEqual((font.capital, font.family, font.glyph('Ж')), (700, 'Survey Narrow', self.sheet.GLYPHS['Ж']))
        rows, lines, _ = self.plan()
        body, _ = self.sheet.make(rows, lines, self.sheet.check({}), 'S', 'pdf', font)
        self.assertEqual(body, self.sheet.make(rows, lines, self.sheet.check({}), 'S', 'pdf')[0])
        random.seed(5)
        for wrong in (b'', b'x' * 99, data[:2000], b'\0\1\0\0' + b'\xff' * 300):
            with self.assertRaisesRegex(ValueError, 'Invalid font'):
                self.sheet.read_font(wrong)
        for _ in range(200):
            spoiled = bytearray(data)
            for _ in range(20):
                spoiled[random.randrange(1500)] = random.randrange(256)
            try:
                self.sheet.read_font(bytes(spoiled))
            except ValueError:
                pass

    def test_the_font_is_written_as_windows_knows_it(self):
        rows, lines, _ = self.plan()
        make = lambda **more: self.sheet.make(rows, lines, self.sheet.check(more), 'S', 'dxf')[0].decode('cp1251').split('\r\n')
        cells = make()
        at = next(i for i, cell in enumerate(cells) if cell == '1001' and cells[i + 1] == 'ACAD')
        self.assertEqual(cells[at + 1:at + 6], ['ACAD', '1000', 'D431', '1071', '16777250'])
        self.assertIn('Arial', make(font='Arial'))
        self.assertEqual(self.sheet.check({'font': ' '})['font'], 'D431')

    def test_labels_do_not_cover_one_another(self):
        rows = [row(i % 20, i // 20, 100 + i / 50, name=str(i)) for i in range(400)]
        drawing = self.sheet.build(rows, [], self.sheet.check({'contours': False}), 'S')
        self.assertGreater(drawing.skipped, 100)
        boxes = [(x, y, x + self.sheet.text_width(words, size), y + size) for kind, layer, x, y, words, size, *_ in
                 (item for item in drawing.items if item[0] == 'text') if layer == 'Высоты']
        self.assertEqual(len(boxes) + drawing.skipped, 400)
        for i, a in enumerate(boxes):
            for b in boxes[:i]:
                self.assertFalse(a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1])

    def test_strokes_of_a_slope_go_down(self):
        rows = [row(i * 5, j * 5, 100 + i) for i in range(10) for j in range(10)]     # higher to the north
        edge = [rows[50], rows[59]]
        for way, down in ((edge, -1), (edge[::-1], -1)):
            drawing = self.sheet.build(rows, [({'kind': 'slope', 'code': '', 'closed': False}, way)], self.sheet.check({}), 'S')
            strokes = [item[2] for item in drawing.items if item[0] == 'line' and item[1] == 'Откос'][1:]
            self.assertTrue(strokes and all((path[1][1] - path[0][1]) * down > 0 for path in strokes))

    def test_installed_and_wired(self):
        self.assertIn('repair_installed_app_file_from_installer "ntrip/sheet.py"', SOURCE)


if __name__ == '__main__':
    unittest.main()
