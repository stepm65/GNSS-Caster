"""What is told before a crew leaves."""
import sys
from types import ModuleType, SimpleNamespace as NS
import unittest
from unittest.mock import patch

from test_rover_points import module

ROVER = {'rover': 'r1', 'online': True, 'problem': '', 'rest': 0, 'settings': {'record': True, 'pole': 2.0}}
GOOD = {'report': {'stations': [{'name': 'B', 'ready': True, 'issues': []}], 'issues': []}, 'rovers': [ROVER],
        'system': {'system': 'msk22-2', 'dx': 1.0}, 'title': 'MSK', 'lists': [], 'facts': {'power': {'weak': False, 'low': False}, 'wifi': {'weak': False}, 'backup': 3600}, 'free': 9e9,
        'settings': {'token': 't', 'chat_id': '5', 'commands_enabled': True, 'enabled': True, 'points': True, 'events': {}, 'muted_until': 0}, 'now': 1000}


class ReadyTests(unittest.TestCase):
    def judge(self, **change):
        app = ModuleType('app')
        app.notify = NS(translate_bot=lambda text, language: 'ru:' + text)
        problems = NS(PROBLEMS={key: (key, key) for key in ('no_position', 'no_solution', 'coarse', 'not_fixed', 'old_corrections', 'rare')})
        with patch.dict(sys.modules, {'app': app, 'app.bot': problems, 'app.notify': app.notify}):
            found = module('ready.py')['judge'](**{**GOOD, **change}, clock=lambda at: f'<{at}>')
        return found['state'], {(item['what'], item['state']) for item in found['items'] if item['state'] not in ('ok',)}, found['items']

    def test_everything_is_in_order(self):
        state, strange, items = self.judge()
        self.assertEqual((state, strange), ('ok', set()))
        self.assertEqual({item['what'] for item in items}, {'station', 'rover', 'record', 'plane', 'telegram', 'space', 'backup'})
        self.assertIn('2.000', str(items))

    def test_each_trouble_is_told(self):
        rover = lambda **more: [{**ROVER, **more}]
        down = {'name': 'C', 'ready': False, 'issues': ['receiver is not connected']}
        for change, state, line in (
                ({'report': {'stations': [down], 'issues': []}}, 'bad', ('station', 'bad')),
                ({'report': {'stations': [*GOOD['report']['stations'], down], 'issues': []}}, 'warn', ('station', 'warn')),
                ({'report': {'stations': [], 'issues': ['No active base station is configured']}}, 'bad', ('station', 'bad')),
                ({'rovers': []}, 'warn', ('rover', 'warn')),
                ({'rovers': rover(online=False, problem='offline')}, 'warn', ('rover', 'warn')),
                ({'rovers': rover(online=False, problem='offline', settings={'record': False, 'pole': 2})}, 'warn', ('record', 'warn')),
                ({'rovers': rover(problem='not_fixed')}, 'warn', ('rover', 'warn')),
                ({'rovers': rover(problem='no_position')}, 'bad', ('rover', 'bad')),
                ({'rovers': rover(rest=7)}, 'warn', ('record', 'warn')),
                ({'rovers': rover(settings={'record': False, 'pole': 2})}, 'warn', ('record', 'warn')),
                ({'rovers': rover(settings={'record': True, 'pole': 0})}, 'warn', ('record', 'warn')),
                ({'system': {'system': 'wgs84'}}, 'warn', ('plane', 'warn')),
                ({'system': {'system': 'msk22-2', 'dx': 0.0}}, 'ok', ('plane', 'note')),
                ({'lists': [{'name': 'L', 'check': True}]}, 'warn', ('lists', 'warn')),
                ({'free': 5e8}, 'bad', ('space', 'bad')),
                ({'free': 2e9}, 'warn', ('space', 'warn')),
                ({'facts': {}}, 'warn', ('backup', 'warn')),
                ({'facts': {'backup': 9 * 86400}}, 'warn', ('backup', 'warn')),
                ({'facts': {**GOOD['facts'], 'power': {'weak': True}}}, 'warn', ('power', 'warn')),
                ({'facts': {**GOOD['facts'], 'celsius': 80}}, 'warn', ('heat', 'warn')),
                ({'settings': {**GOOD['settings'], 'enabled': False}}, 'warn', ('telegram', 'warn')),
                ({'settings': {**GOOD['settings'], 'points': False}}, 'warn', ('telegram', 'warn')),
                ({'settings': {**GOOD['settings'], 'muted_until': 2000}}, 'warn', ('telegram', 'warn'))):
            with self.subTest(change):
                told, strange, items = self.judge(**change)
                self.assertEqual(told, state)
                self.assertIn(line, strange)
                self.assertEqual(items[0]['state'], state if state != 'ok' else 'ok')     # the worst is first
        # Telegram is not used: nothing about it.
        self.assertNotIn('telegram', str(self.judge(settings={**GOOD['settings'], 'token': ''})[2]))


if __name__ == '__main__':
    unittest.main()
