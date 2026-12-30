import builtins
import re
import symtable
import unittest
from pathlib import Path

SOURCE = (Path(__file__).resolve().parents[1] / 'gnss-caster-install.sh').read_text(encoding='utf-8')
MODULES = re.findall(r"^cat > \$APP/(\S+\.py) << '?EOF'?\n(.*?)\nEOF\n", SOURCE, re.S | re.M)


class NameTests(unittest.TestCase):
    def test_every_name_of_a_module_is_known(self):
        """A forgotten import shows up only when the line runs: find it before."""
        self.assertGreater(len(MODULES), 12)
        for name, text in MODULES:
            top = symtable.symtable(text, name, 'exec')
            known = {item.get_name() for item in top.get_symbols() if item.is_assigned() or item.is_imported() or item.is_namespace()}
            known |= set(dir(builtins)) | {'__file__', '__name__'}
            missing, tables = set(), [top]
            while tables:
                table = tables.pop()
                tables += table.get_children()
                for item in table.get_symbols():
                    if item.is_global() and item.is_declared_global() and item.is_assigned():
                        known.add(item.get_name())
                    elif item.is_referenced() and (item.is_global() or table is top):
                        missing.add(item.get_name())
            with self.subTest(module=name):
                self.assertEqual(missing - known, set())


if __name__ == '__main__':
    unittest.main()
