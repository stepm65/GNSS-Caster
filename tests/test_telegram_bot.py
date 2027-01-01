"""The Telegram bot and the watch over power and Wi-Fi: no network, no caster."""
from contextlib import nullcontext
import json
import sys
import tempfile
import time
from types import ModuleType, SimpleNamespace as NS
import unittest
from unittest.mock import Mock, patch

from test_security_regressions import SOURCE


def module(name):
    return SOURCE.split(f"cat > $APP/{name}.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]


ROVER = {
    'rover_id': 3, 'rover': 'r <1>', 'online': True, 'fresh': True, 'base': 'B', 'distance': 67.2, 'x': 1.0, 'y': 2.0, 'h': 3.0,
    'fix': {'quality': 4, 'satellites': 28, 'age': 1.0, 'hdop': 0.6}, 'problem': '', 'standing': None,
    'settings': {'record': False, 'pole': 2.0}}
POINT = {
    'id': 9, 'rover_id': 3, 'name': '15', 'code': 'a&b', 'started': 1_800_000_000, 'ended': 1_800_000_020, 'spread': 0.006, 'readings': 9, 'satellites': 28,
    'pole': 2.0, 'rover': 'r', 'survey_id': 4, 'lat': 53.1, 'lon': 83.2, 'x': 611222.2, 'y': 2333444.9, 'h': 136.5, 'distance': None, 'visit': None}


class BotTests(unittest.TestCase):
    def setUp(self):
        self.calls, self.answers, self.saved, self.updates = [], {}, {}, []
        self.settings = {'token': 't', 'chat_id': '5', 'admin_id': '5', 'enabled': True, 'commands_enabled': True, 'language': 'en',
                         'points': True, 'muted_until': 0, 'events': {}}
        notify = ModuleType('app.notify')
        exec(compile(module('notify'), 'notify.py', 'exec'), notify.__dict__)
        notify.load_settings = lambda app: {**self.settings, 'events': dict(self.settings['events'])}
        notify._call = self.call
        notify._set_setting = self.save
        self.notify = notify
        self.objects = [{'id': 4, 'name': 'Shed <1>', 'code': '', 'now': [('r1', 'x<1>')], 'started': 1_800_000_000, 'ended': 1_800_000_900, 'points': 11,
                         'rovers': ['r'], 'distance': 120.0},
                        {'id': 3, 'name': '', 'code': 'c', 'now': [], 'started': 1_800_000_000, 'ended': 1_800_000_900, 'points': 1, 'rovers': [], 'distance': None}]
        self.before = {'state': 'bad', 'items': [{'what': 'station', 'state': 'bad', 'en': 'B <1>: down', 'ru': 'B <1>: нет'}]}
        self.tie = 's#1'
        self.seen = {'swap': 'nyxh', 'options': ['nyxh'], 'flat': 1, 'twins': 0, 'far': {'name': 'Z', 'metres': 5000}, 'count': 3, 'exists': False,
                     'rows': [{'name': 'К<1>', 'x': 1.0, 'y': 2.0, 'h': None, 'code': '45'}]}
        self.survey = NS(live=lambda: [ROVER], points=lambda **asked: ([POINT], {}), count=lambda *since, **asked: 1,
                         surveys=lambda number=None, limit=9: [item for item in self.objects if number in (None, item['id'])][:limit],
                         begin=Mock(return_value=4), begin_from=Mock(return_value=4), change=Mock(return_value=True), set_code=Mock(), set_kind=Mock(), go_on=Mock(),
                         begin_line=Mock(return_value='Fence 2'), lines_of=lambda i: [('a&b', 9), ('Wall', 8)], point=lambda i: (POINT if i == 9 else None, {}),
                         configure=Mock(return_value={'pole': 2.086}), rename=Mock(), file=Mock(), targets=lambda: self.lists, seek=lambda key: self.targets.get(key), gaps=lambda number: self.gaps, before=lambda: self.before, load_targets=Mock(return_value=(2, 3)), preview_targets=Mock(side_effect=lambda name, text, layout=None: {**self.seen, 'layout': layout or 'nxyh'}), agree_targets=Mock(return_value=True), tie=lambda: self.tie, photo=Mock(return_value=1), drop=Mock(return_value=True), bring_back=Mock(return_value=True), rest=Mock(return_value=True), resume=Mock(return_value=1500), day=lambda since, until: self.day)
        self.lists, self.targets, self.gaps = [], {}, []
        self.day = {'points': 12, 'rovers': [{'rover': 'r <1>', 'first': 1_800_000_000, 'last': 1_800_020_000, 'points': 12, 'seconds': 14400, 'fixed': 13900, 'metres': 5320}],
                    'objects': [{**self.objects[0], 'today': 11, 'drawn': 2}, {**self.objects[1], 'today': 1, 'drawn': 0}]}
        app = ModuleType('app')
        app.notify, app.geo = notify, NS(title=lambda system: 'MSK')
        app.__path__ = []
        ntrip = ModuleType('app.ntrip')
        ntrip.__path__ = []
        points = ModuleType('app.ntrip.points')
        exec(compile(SOURCE.split("cat > $APP/ntrip/points.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0], 'points.py', 'exec'), points.__dict__)
        stakeout = ModuleType('app.ntrip.stakeout')
        exec(compile(SOURCE.split("cat > $APP/ntrip/stakeout.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0], 'stakeout.py', 'exec'), stakeout.__dict__)
        self.journal = Mock()
        fakes = {
            'app.ntrip.stakeout': stakeout, 'app': app, 'app.ntrip': ntrip, 'app.ntrip.points': points, 'app.notify': notify, 'app.geo': app.geo, 'app.version': NS(__version__='9.9.9'),
            'app.bluetooth': NS(), 'app.bluetooth.core': NS(bluetooth_manager=NS(
                get_readiness=lambda: {'ready': True, 'stations': [{'name': 'B', 'ready': True, 'satellites': 32, 'issues': []}], 'issues': []},
                get_status=lambda: {'stations': []})),
            'app.quality': NS(quality_monitor=NS(journal=self.journal, day_availability=lambda: {})),
            'app.health': NS(host_health=NS(status=lambda: {'power': {'weak': True, 'low': False, 'supported': True, 'last': 0},
                                                            'wifi': {'weak': False, 'signal': None}}))}
        patcher = patch.dict(sys.modules, fakes)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.ns = {'__name__': 'bot'}
        exec(compile(module('bot'), 'bot.py', 'exec'), self.ns)
        self.helper = self.ns['_helper'] = Mock(return_value=NS(returncode=0, stderr=''))
        self.bot = self.ns['Bot'](NS(app_context=nullcontext, extensions={'survey': self.survey}))
        self.offer_keys, self.bot.offer_keys = self.bot.offer_keys, Mock()
        self.number = 0

    def call(self, token, method, params, timeout=15):
        self.calls.append((method, params))
        if method == 'getUpdates' and params['timeout']:
            batch, self.updates = self.updates, []
            return {'ok': True, 'result': batch}
        return self.answers.get(method, {'ok': True, 'result': {}})

    def save(self, app, key, value):
        self.saved[key] = value
        target = {'telegram_enabled': 'enabled', 'telegram_muted_until': 'muted_until'}.get(key)
        if target:
            self.settings[target] = value == 'true' if target == 'enabled' else int(value)
        else:
            self.settings['events'][key] = value == 'true'

    def give(self, update):
        self.number += 1
        self.calls.clear()
        self.updates.append({'update_id': self.number, **update})
        self.assertTrue(self.bot.poll(self.settings))
        return [call for call in self.calls if call[0] != 'getUpdates' and call[0] != 'setMyCommands']

    def tap(self, path, kind='private', person=7, chat=5):
        return self.give({'callback_query': {'id': 'q', 'data': path, 'from': {'id': person, 'username': 'ann'},
                                             'message': {'message_id': 4, 'chat': {'id': chat, 'type': kind}}}})

    def say(self, text, kind='private', person=7, chat=5, age=0):
        return self.give({'message': {'text': text, 'from': {'id': person}, 'chat': {'id': chat, 'type': kind}, 'date': int(time.time()) - age}})

    def test_every_screen_opens_in_both_languages_and_fits_telegram(self):
        for language in ('en', 'ru'):
            self.settings['language'] = language
            for path in ('home', 'before', 'stations', 'rovers', 'rover:3', 'points', 'points:7:0', 'points:o3:0', 'objects', 'pick', 'point:9', 'report', 'report:3', 'server', 'events', 'mute',
                         'ask:reboot', 'help', 'ready', 'status', 'restart'):
                with self.subTest(path, language=language):
                    answer, shown = self.tap(path)
                    self.assertEqual((answer[0], shown[0]), ('answerCallbackQuery', 'editMessageText'))
                    self.assertEqual(shown[1]['message_id'], 4)
                    for row in json.loads(shown[1]['reply_markup'])['inline_keyboard']:
                        for button in row:
                            self.assertLessEqual(len(button.get('callback_data', '').encode()), 64)
                    self.assertEqual(bool(set('абвгдежзиклмнопрстуя') & set(shown[1]['text'].lower())), language == 'ru', shown[1]['text'])
        self.assertIn('r &lt;1&gt;', self.tap('rover:3')[1][1]['text'])
        self.assertIn('a&amp;b', self.tap('point:9')[1][1]['text'])
        self.assertIn('Weak power', self.tap('home')[1][1]['text'].replace('Слабое питание', 'Weak power'))

    def test_the_message_changes_in_place_or_is_sent_anew(self):
        self.answers['editMessageText'] = {'ok': False, 'description': 'Bad Request: message is not modified'}
        self.assertEqual([m for m, _ in self.tap('home')], ['answerCallbackQuery', 'editMessageText'])
        self.answers['editMessageText'] = {'ok': False, 'description': 'Bad Request: message to edit not found'}
        self.assertEqual(self.tap('home')[-1][0], 'sendMessage')

    def test_strangers_old_commands_and_junk(self):
        self.assertEqual(self.say('/status', chat=6), [])
        self.assertEqual(self.tap('power:reboot', chat=6), [])
        self.assertEqual(self.say('/reboot_confirm', age=3600), [])
        self.assertEqual(self.say('hello'), [])
        for path in ('', 'x', 'rover:x', 'rover:99', 'record:', 'record:x:1', 'quiet:x', 'event:zzz', 'file:exe:1', 'point:1', 'points:z:z'):
            with self.subTest(path):
                self.tap(path)
        self.helper.assert_not_called()
        self.assertEqual(self.saved, {})

    def test_power_asks_first_and_is_never_done_twice(self):
        self.tap('reboot')
        self.helper.assert_not_called()
        self.assertIn('ask', self.ns['ALIASES']['power:reboot'])
        self.tap('power:reboot')        # a button of an earlier version only asks
        self.tap('power:reboot:123456789abc')
        self.helper.assert_not_called()
        button = self.permit('reboot')
        self.tap(button, person=8)
        self.tap(button.replace('reboot', 'restart'))
        self.helper.assert_not_called()
        self.tap(button)
        self.helper.assert_called_once_with(['reboot-host'])
        self.assertEqual(sum(method == 'getUpdates' and params['timeout'] == 0 for method, params in self.calls), 1)
        # Pressed twice, or delivered again: to this process and to the next.
        self.tap(button)
        self.bot = self.ns['Bot'](self.bot.app)
        self.tap(button)
        self.helper.assert_called_once()

    def test_coordinates_are_copied_by_a_tap(self):
        copy = self.notify.copy_place('\U0001f4cd Точка 3 записана\n602651.880 2388137.031 200.125')
        mark = json.loads(copy['entities'])[0]
        text = '\U0001f4cd Точка 3 записана\n602651.880 2388137.031 200.125'.encode('utf-16-le')
        self.assertEqual(text[mark['offset'] * 2:(mark['offset'] + mark['length']) * 2].decode('utf-16-le'), '602651.880 2388137.031 200.125')
        buttons = json.loads(copy['reply_markup'])['inline_keyboard'][0]
        self.assertEqual([(b['text'], b['copy_text']['text']) for b in buttons],
                         [('📋 X Y H', '602651.880 2388137.031 200.125'), ('📋 X', '602651.880'), ('📋 Y', '2388137.031'), ('📋 H', '200.125')])
        degrees = json.loads(self.notify.copy_place('p\n-53.12345678 83.12345678 200.125')['reply_markup'])
        self.assertEqual(degrees['inline_keyboard'][0][1]['text'], '📋 B')
        self.assertEqual(self.notify.copy_place('no numbers'), {})

    def ask_and_say(self, path, text, kind='private', person=7, chat=5):
        self.tap(path, kind, person, chat)
        return self.say(text, kind, person, chat)

    def test_objects_are_begun_named_and_divided_in_the_chat(self):
        shown = self.ask_and_say('new', ' House   12 ')
        self.survey.begin.assert_called_once_with('House 12', ROVER['rover_id'])
        self.assertIn('House 12 has begun', shown[-1][1]['text'])
        self.assertIn('Recording of points of r <1> is off', shown[-1][1]['text'])
        self.assertIn('New object', shown[-1][1]['reply_markup'])
        self.say('/new Yard 5: north')
        self.survey.begin.assert_called_with('Yard 5: north', ROVER['rover_id'])
        self.ask_and_say('new', '-')
        self.survey.begin.assert_called_with('', ROVER['rover_id'])
        self.ask_and_say('from:9', 'Garage')
        self.survey.begin_from.assert_called_once_with(9, 'Garage')
        self.ask_and_say('title:4', 'Barn')
        self.survey.change.assert_called_once_with(4, {'name': 'Barn'})
        self.ask_and_say('code:9', 'fence')
        self.survey.set_code.assert_called_once_with([9], 'fence')
        self.survey.change.assert_called_with(4, {'code': 'fence', 'rover': 3})
        self.assertIn('object begun: House 12', str(self.journal.call_args_list))
        self.survey.begin.side_effect = ValueError
        self.assertIn('does not fit', str(self.ask_and_say('new', 'x' * 99)))

    def test_a_big_button_asks_for_a_name_and_that_is_all(self):
        self.settings.update(chat_id='-6', crew=True, language='ru', token='42:x')
        self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 77}}
        def write(text, person=9, **more):
            return self.give({'message': {'message_id': 30, 'text': text, 'date': int(time.time()), 'chat': {'id': -6, 'type': 'supergroup'},
                                          'from': {'id': person, 'first_name': 'Иван <b>'}, **more}})
        (method, asked), = write('🆕 Новый объект', reply_to_message={'message_id': 12})
        self.assertEqual(method, 'sendMessage')
        self.assertIn('<a href="tg://user?id=9">Иван &lt;b&gt;</a>, Как назвать', asked['text'])
        self.assertEqual(json.loads(asked['reply_markup']), {'force_reply': True, 'selective': True})
        self.assertEqual(json.loads(asked['reply_parameters'])['message_id'], 30)
        self.assertEqual(write('Дом 3', 10, reply_to_message={'message_id': 77}), [])       # somebody else
        (_, done), = write('Дом 12', reply_to_message={'message_id': 77})
        self.survey.begin.assert_called_once_with('Дом 12', ROVER['rover_id'])
        self.assertIn('Объект «Дом 12» начат', done['text'])
        self.assertEqual(json.loads(done['reply_markup'])['keyboard'][0], [{'text': '🆕 Новый объект'}])
        question = {'message_id': 77, 'from': {'id': 42}, 'text': '✍️ Иван, Как назвать'}
        self.assertIn('устарел', write('Дом 14', reply_to_message=question)[0][1]['text'])
        self.assertEqual(write('Дом 14', reply_to_message={**question, 'from': {'id': 43}}), [])
        self.survey.begin.assert_called_once()
        self.assertIn('Объекты', write('🏠 Объекты')[0][1]['text'])
        self.settings['points'] = False
        self.assertEqual(write('🆕 Новый объект'), [])

    def test_big_buttons_are_given_once_and_taken_back(self):
        def offered():
            self.calls.clear()
            self.offer_keys({**self.settings, 'keys': self.saved.get('telegram_keys', '')})
            return [(params['chat_id'], 'remove' if 'remove_keyboard' in params['reply_markup'] else 'give') for _, params in self.calls]
        self.settings.update(token='42:x', chat_id='-6', crew=False, points=False)
        self.assertEqual(offered(), [])
        self.settings['points'] = True
        self.assertEqual(offered(), [('5', 'give')])
        self.settings['crew'] = True
        self.answers['sendMessage'] = {'ok': False, 'error_code': None}
        self.assertEqual(offered(), [('-6', 'give')])       # no network: tried again
        self.answers['sendMessage'] = {'ok': True}
        self.assertEqual(offered(), [('-6', 'give')])
        self.assertEqual(offered(), [])
        self.settings['language'] = 'ru'
        self.assertEqual(offered(), [('-6', 'give'), ('5', 'give')])
        self.settings['crew'] = False
        self.answers['sendMessage'] = {'ok': False, 'error_code': 403}
        self.assertEqual(offered(), [('-6', 'remove')])
        self.assertEqual(offered(), [])

    def test_several_rovers_are_asked_whose_object_it_is(self):
        self.survey.live = lambda: [ROVER, {**ROVER, 'rover_id': 8, 'online': False}]
        self.ask_and_say('new', 'Only one is connected')
        self.survey.begin.assert_called_once_with('Only one is connected', 3)
        self.survey.begin.reset_mock()
        self.survey.live = lambda: [ROVER, {**ROVER, 'rover_id': 8, 'rover': 'second'}]
        self.assertIn('new:8', str(self.tap('new')[-1][1]['reply_markup']))
        self.ask_and_say('new:8', 'A')
        self.survey.begin.assert_called_once_with('A', 8)

    def test_a_crew_keeps_its_objects_and_nothing_else(self):
        self.settings.update(chat_id='6', crew=False)
        self.assertEqual(self.tap('points', 'group', 9, 6), [])
        self.settings['crew'] = True
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.answers['sendMessage'] = {'ok': True, 'result': {}}
        self.assertIn('new', str(self.tap('home', 'group', 9, 6)[-1][1]['reply_markup']))
        self.ask_and_say('new', 'House', 'group', 9, 6)
        self.survey.begin.assert_called_once()
        for path in ('server', 'events', 'quiet:60', 'record:3:0', 'ask:restart', 'backup', 'stations', 'rover:3'):
            answer = self.tap(path, 'group', 9, 6)
            self.assertEqual([method for method, _ in answer], ['answerCallbackQuery'], path)
            self.assertIn('administrator', answer[0][1]['text'])
        self.assertEqual(self.say('/restart', 'group', 9, 6), [])
        self.helper.assert_not_called()
        self.survey.configure.assert_not_called()
        self.settings['points'] = False
        self.assertIn('switched off', str(self.tap('new', 'group', 9, 6)))

    def test_a_crew_deletes_a_wrong_point_and_brings_it_back(self):
        self.settings.update(chat_id='6', crew=True)
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        tap = lambda path: str(self.tap(path, 'group', 9, 6))
        self.assertIn('erase:9', tap('drop:9'))
        self.survey.drop.assert_not_called()
        old, POINT['started'] = POINT['started'], time.time() - 90000
        self.addCleanup(POINT.update, started=old)
        self.assertIn('administrator', tap('erase:9'))
        self.survey.drop.assert_not_called()
        POINT['started'] = time.time() - 60
        self.assertIn('undo:9', tap('erase:9'))
        self.survey.drop.assert_called_once_with(9)
        self.assertIn('is back', tap('undo:9'))
        self.assertIn('point 15 brought back', str(self.journal.call_args_list))
        self.survey.bring_back.return_value = False
        self.assertIn('no longer', tap('undo:9'))

    def test_a_crew_finds_the_pole_height_away_from_the_first_screen(self):
        self.settings.update(chat_id='6', crew=True)
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.answers['sendMessage'] = {'ok': True, 'result': {}}
        first = str(self.tap('crew', 'group', 9, 6))
        self.assertNotIn('pole', first.lower())
        self.assertIn('more', first)
        self.assertIn('pole:3', str(self.tap('more', 'group', 9, 6)))
        self.ask_and_say('pole:3', '2.1', 'group', 9, 6)
        self.survey.configure.assert_called_once_with(3, {'pole': '2.1'})

    def test_a_line_is_ended_or_continued_with_one_tap_under_a_point(self):
        hint, buttons = self.ns['line_hint'], self.notify.point_buttons
        row = {**POINT, 'code': 'Fence: 1', 'line': 'Fence: 1'}
        self.assertEqual(buttons('9' + hint(row), False)[0][0]['callback_data'], 'stop:9')
        self.assertEqual(hint({**row, 'line': ''}), '')
        shown = buttons('9' + hint({**row, 'code': '', 'former': ('Fence: 1', 7)}), True)
        self.assertEqual(shown[0][0], {'text': '➕ Продолжить: Fence: 1', 'callback_data': 'goon:9:7'})
        self.assertEqual([[button['callback_data'] for button in line] for line in shown[1:]],
                         [['line:9', 'kind:9', 'name:9'], ['photo:9', 'drop:9'], ['from:9']])
        self.assertEqual(len(buttons('9' + hint({**row, 'code': '', 'former': None}), True)), 3)

    def test_the_bot_leads_to_a_point(self):
        self.settings.update(chat_id='-6', crew=True)
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 70}}
        tap = lambda path, person=9: self.tap(path, 'group', person, -6)
        self.assertIn('no points of a project', str(tap('stake')))
        done = {'name': '9', 'dx': 0.012, 'dy': -0.004, 'dh': None}
        self.lists = [{'id': 1, 'name': 'Other', 'same': False, 'check': False, 'targets': []},
                      {'id': 2, 'name': 'House <1>', 'same': True, 'check': False, 'targets': [
                          {'id': 5, 'name': 'A1', 'x': 1.0, 'y': 2.0, 'h': None, 'done': done}, {'id': 6, 'name': 'far', 'x': 1501.0, 'y': 2.0, 'h': 2.0, 'done': None},
                          {'id': 7, 'name': 'near', 'x': 3.0, 'y': 2.0, 'h': 2.0, 'done': None}]}]
        shown = json.loads(tap('stake')[-1][1]['reply_markup'])['inline_keyboard']
        self.assertEqual([key['text'] for key in shown[0]], ['near · 2.00 m', 'far · 1.5 km', '✅ A1'])
        # ROVER stands at 1, 2, its height is 3 with a pole of 2.
        self.targets = {'t7': {'name': 'near', 'x': 3.0, 'y': 2.0, 'h': 2.0}, 'p9': {'name': '15', 'x': 1.01, 'y': 2.0, 'h': 1.0}}
        self.assertIn('not found', str(tap('seek:t6')))
        sent = tap('seek:t7')[0][1]
        self.assertIn('⬆️ <b>2.00 m</b> north', sent['text'])
        self.assertIn('fill up 1.00 m', sent['text'])
        self.assertIn('halt', sent['reply_markup'])
        now, moved = time.monotonic(), dict(ROVER)
        self.survey.live = lambda: [moved]
        renew = lambda at: (self.calls.clear(), self.bot.lead(at), [params['text'] for method, params in self.calls if method == 'editMessageText'])[2]
        self.assertEqual(renew(now), [])            # too early
        self.assertEqual(renew(now + 5), [])        # nothing has changed
        moved['x'] = 2.99
        self.assertIn('On the spot</b>, 1.0 cm', renew(now + 10)[0])
        moved.update(y=2.5, fix={**ROVER['fix'], 'quality': 5}, interval=5)
        text, = renew(now + 15)
        self.assertIn('⬅️ <b>0.50 m</b> west', text)
        self.assertIn('No FIX', text)
        self.assertIn('every 5 s', text)
        # Telegram asks to wait.
        moved['y'] = 3.0
        self.answers['editMessageText'] = {'ok': False, 'error_code': 429, 'parameters': {'retry_after': 30}}
        self.assertEqual(len(renew(now + 20)), 1)
        self.assertEqual(renew(now + 40), [])
        del self.answers['editMessageText']
        self.assertEqual(len(renew(now + 55)), 1)
        # Another person does not stop it, the same one does.
        self.assertIn('another person', str(tap('halt', 8)))
        self.assertIn('Stopped', str(tap('halt')))
        moved['y'] = 4.0
        self.assertEqual(renew(now + 70), [])
        # A point that was measured before; it ends by itself.
        tap('seek:p9')
        self.assertIn('Stopped after', renew(time.monotonic() + 1300)[0])
        self.assertEqual(self.bot.guides, {})
        # A deleted message is left alone.
        tap('seek:p9')
        moved['y'] = 9.0
        self.answers['editMessageText'] = {'ok': False, 'error_code': 400, 'description': 'message to edit not found'}
        renew(time.monotonic() + 10)
        self.assertEqual(self.bot.guides, {})
        # Two rovers: whose way is it?
        self.survey.live = lambda: [moved, {**moved, 'rover_id': 4, 'rover': 'second'}]
        self.assertIn('seek:p9:4', str(tap('seek:p9')))
        self.assertEqual(self.bot.guides, {})
        self.assertIn('second', str(tap('seek:p9:4')))
        self.survey.live = lambda: []
        self.assertIn('No rover', str(tap('seek:p9')))

    def test_a_point_on_a_target_tells_its_difference(self):
        target = {'name': 'A1', 'dx': 0.012, 'dy': -0.004, 'dh': 0.02}
        for more, words in (({}, 'Вынос A1: разница X +1.2, Y -0.4, H +2.0 см'), ({'dh': None}, 'Вынос A1: разница X +1.2, Y -0.4 см')):
            message = self.ns['point_message']({**POINT, 'target': {**target, **more}})
            self.assertIn(words, self.notify.translate_bot(message.partition('\n#point')[0], 'ru'))

    def test_an_object_is_checked_before_the_crew_leaves(self):
        self.assertIn('Nothing to correct', str(self.tap('check:4')))
        self.gaps = [('well', [f'w{i}' for i in range(20)]), ('open', ['<дом>'])]
        text = str(self.tap('check:4'))
        self.assertIn('Wells without a caption</b>: 20', text)
        self.assertIn('w14 …', text)
        self.assertIn('&lt;дом&gt;', text)
        self.assertIn('check:', str(self.tap('points:o4:0')))

    def test_a_list_of_points_comes_as_a_file_or_a_text(self):
        self.settings.update(chat_id='-6', crew=True, token='77:x')
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 50}}
        self.notify.fetch_file = fetch = Mock(return_value='К1 1 2 3'.encode('cp1251'))
        file = {'file_id': 'f', 'file_name': 'Дом 12.txt', 'file_size': 90}
        send = lambda answer=50, **more: self.give({'message': {'from': {'id': 9}, 'chat': {'id': -6, 'type': 'group'}, 'date': time.time(),
                                                                **({'reply_to_message': {'message_id': answer, 'from': {'id': 77}}} if answer else {}), **more}})
        self.assertEqual(send(document=file), [])       # nobody has asked
        self.assertIn('load', str(self.tap('stake', 'group', 9, -6)))
        self.assertIn('TXT or CSV', str(self.tap('load', 'group', 9, -6)))
        self.assertEqual((send(None, document=file), send(49, document=file)), ([], []))
        self.assertIn('is needed', str(send(document={**file, 'file_name': 'plan.dwg'})))
        self.survey.load_targets.assert_not_called()
        understood = self.survey.preview_targets.side_effect
        self.survey.preview_targets.side_effect = ValueError('No points in the list')
        self.assertIn('No points in the list', str(send(document=file)))
        self.survey.preview_targets.side_effect = understood
        tap = lambda path, person=9: str(self.tap(path, 'group', person, -6))
        # Nothing is loaded before a person says that the lines are understood.
        text = str(send(document=file))
        self.assertIn('К&lt;1&gt;', text)
        self.assertIn('H —', text)
        self.assertIn('Point Z is 5.0 km away', text)
        self.assertIn('Without a height: 1', text)
        self.assertIn('put:ok', text)
        self.survey.load_targets.assert_not_called()
        self.assertIn('no longer waiting', tap('put:ok', 8))        # another person
        tap('put:swap')
        self.assertIn('Points loaded: 3', tap('put:ok'))
        self.survey.load_targets.assert_called_once_with('Дом 12', 'К1 1 2 3', 'nyxh', None)
        self.assertIn('points of a project Дом 12', str(self.journal.call_args_list))
        self.assertIn('no longer waiting', tap('put:ok'))           # twice
        # There is a list with this name: it is not replaced in silence.
        self.seen = {**self.seen, 'exists': True}
        tap('load')
        text = str(send(text='К1 1 2 3\nК2 4 5 6'))
        self.assertIn('put:both', text)
        self.assertIn('put:replace', text)
        self.assertNotIn('put:ok', text)
        tap('put:ok')
        self.assertEqual(self.survey.load_targets.call_count, 1)
        tap('put:both')
        self.assertEqual(self.survey.load_targets.call_args.args, (self.survey.load_targets.call_args.args[0], 'К1 1 2 3\nК2 4 5 6', 'nxyh', 'both'))
        tap('load')
        send(text='К1 1 2 3')
        tap('put:no')
        self.assertEqual(self.survey.load_targets.call_count, 2)
        self.assertEqual(self.bot.drafts, {})

    def test_the_crew_checks_everything_before_it_leaves(self):
        self.settings.update(chat_id='-6', crew=True, token='77:x', language='ru')
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.assertIn('before', str(self.tap('crew', 'group', 9, -6)))
        text = str(self.tap('before', 'group', 9, -6))
        self.assertIn('Выезжать рано', text)
        self.assertIn('B &lt;1&gt;: нет', text)

    def test_a_list_waits_for_a_check_after_another_tie(self):
        self.settings.update(chat_id='-6', crew=True, token='77:x')
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.lists = [{'id': 2, 'name': 'House', 'same': False, 'check': True, 'targets': []}]
        text = str(self.tap('stake', 'group', 9, -6))
        self.assertIn('administrator confirms', text)
        self.assertNotIn('agree', text)
        self.tap('agree:2', 'group', 9, -6)
        self.survey.agree_targets.assert_not_called()
        self.assertIn('agree:2', str(self.tap('stake')))
        self.tap('agree:2')
        self.survey.agree_targets.assert_called_once_with(2)

    def test_the_bot_leads_along_a_line(self):
        self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 70}}
        targets = [{'id': i, 'name': f'L{i}', 'x': 0.0, 'y': 1.0 * i, 'h': None, 'done': None} for i in range(1, 31)]
        self.lists = [{'id': 2, 'name': 'Axis', 'same': True, 'check': False, 'targets': targets}]
        self.assertIn('way:2', str(self.tap('stake')))
        text = str(self.tap('way:2'))
        self.assertIn('seek:l1-30', text)
        self.assertIn('way:2:0:1', text)            # the next page
        self.assertIn('seek:l5-9', str(self.tap('way:2:5')))
        self.assertIn('not found', str(self.tap('way:9')))
        self.targets = {'l5-9': {'name': 'L5 – L9', 'line': [[0.0, 2.0, 0.0], [40.0, 2.0, 4.0]]}}
        text = self.tap('seek:l5-9')[0][1]
        self.assertIn('from the beginning <b>1.00 m</b> of 40.00 m', text['text'])
        self.assertIn('On the line', text['text'])
        self.assertIn('step:10', text['reply_markup'])
        self.survey.live = lambda: [{**ROVER, 'x': 8.0, 'y': 1.0}]
        self.tap('step:10')
        self.calls.clear()
        self.bot.lead(time.monotonic() + 10)
        text, = [params['text'] for method, params in self.calls if method == 'editMessageText']
        self.assertIn('<b>1.00 m</b>, you are to the left of it', text)
        self.assertIn('Stake <b>10 m</b>', text)
        self.assertIn('2.24 m', text)
        self.tap('halt')
        self.assertIn('is over', str(self.tap('step:5')))
        self.assertIn('seek:w9', str(self.tap('line:9')))

    def test_guidance_ends_with_its_chat_its_tie_and_its_list(self):
        def start():
            self.calls.clear()
            self.bot.guides.clear()
            self.settings.update(chat_id='-6', crew=True, token='77:x', points=True, commands_enabled=True)
            self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
            self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 70}}
            self.targets, self.tie = {'t7': {'name': 'near', 'x': 3.0, 'y': 2.0, 'h': 2.0}}, 's#1'
            self.survey.live = lambda: [dict(ROVER)]
            self.tap('seek:t7', 'group', 9, -6)
            self.assertEqual(len(self.bot.guides), 1)
            self.survey.live = lambda: [{**ROVER, 'x': 2.5}]
            self.calls.clear()
        for change in ({'chat_id': '-7'}, {'token': '78:y'}, {'points': False}, {'crew': False}, {'commands_enabled': False}):
            with self.subTest(change):
                start()
                self.settings.update(change)
                self.bot.lead(time.monotonic() + 10)
                self.assertEqual((self.calls, self.bot.guides), ([], {}))       # not a word to the old chat
        for name, change in (('tie', lambda: setattr(self, 'tie', 's#2')), ('deleted', self.forget), ('replaced', lambda: setattr(self, 'targets', {'t7': {'name': 'near', 'x': 9.0, 'y': 2.0, 'h': 2.0}}))):
            with self.subTest(name):
                start()
                change()
                self.bot.lead(time.monotonic() + 10)
                text, = [params['text'] for method, params in self.calls if method == 'editMessageText']
                self.assertIn('Do not use the last numbers', text)
                self.assertNotIn('north', text)
                self.assertEqual(self.bot.guides, {})

    def forget(self):
        self.targets = {}

    def test_a_photo_is_an_answer_to_a_point(self):
        self.settings.update(chat_id='6', crew=True, token='77:x')
        self.notify.fetch_file = fetch = Mock(return_value=b'jpeg')
        sizes = [{'file_id': 'small', 'width': 90, 'height': 60}, {'file_id': 'good', 'width': 1280, 'height': 960}, {'file_id': 'huge', 'width': 2560, 'height': 1920}]
        keys = {'inline_keyboard': self.notify.point_buttons('9', True)}
        told = {'message_id': 40, 'from': {'id': 77}, 'reply_markup': keys}
        send = lambda person=9, chat=6, **more: self.give({'message': {'photo': sizes, 'from': {'id': person}, 'chat': {'id': chat, 'type': 'group'}, 'date': 1, **more}})
        # A photo of a talk, or an answer to a person with a copy of the buttons, is not for the bot.
        self.assertEqual((send(), send(reply_to_message={**told, 'from': {'id': 5}})), ([], []))
        self.assertEqual(send(chat=8, reply_to_message=told), [])
        self.survey.photo.assert_not_called()
        self.assertIn('kept at point 15', str(send(reply_to_message=told)))
        fetch.assert_called_once_with('77:x', 'good', 5_000_000)
        self.survey.photo.assert_called_once_with(9, b'jpeg')
        self.assertIn('photo of point 15', str(self.journal.call_args_list))
        # Several together: one answer.
        self.assertEqual([len(send(reply_to_message=told, media_group_id='g')) for _ in range(3)], [1, 0, 0])
        self.assertEqual(self.survey.photo.call_count, 4)
        # The question of the bot.
        self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 50}}
        self.assertIn('Send a photo', str(self.tap('photo:9', 'group', 9, 6)))
        self.assertEqual(send(), [])
        self.assertIn('kept', str(send(reply_to_message={'message_id': 50, 'from': {'id': 77}})))
        self.assertIn('kept', str(send(reply_to_message={'message_id': 50, 'from': {'id': 77}})))
        self.survey.photo.side_effect = ValueError('Too many photos at one point')
        self.assertIn('Too many photos', str(send(reply_to_message=told)))
        self.settings['people'] = {'111'}
        self.assertIn('not in the list', str(send(reply_to_message=told)))
        self.settings.update(people=set(), points=False)
        self.assertIn('switched off', str(send(reply_to_message=told)))

    def test_a_file_is_taken_only_by_a_plain_path(self):
        for path in ('../../x.jpg', 'photos/a b.jpg', 'http://x/y.jpg', '', None):
            self.answers['getFile'] = {'ok': True, 'result': {'file_path': path}}
            with self.assertRaises(OSError):
                self.notify.fetch_file('t', 'f', 10)
        self.answers['getFile'] = {'ok': True, 'result': {'file_path': 'photos/file_1.jpg'}}
        with patch.object(self.notify.urllib.request, 'urlopen') as opened:
            opened.return_value.__enter__.return_value.read.return_value = b'12345678901'
            with self.assertRaises(ValueError):
                self.notify.fetch_file('t', 'f', 10)
            self.assertEqual(self.notify.fetch_file('t', 'f', 11), b'12345678901')

    def test_a_break_and_the_return(self):
        self.settings.update(chat_id='-6', crew=True)
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        say = lambda text: self.say(text, 'group', 21, -6)[0][1]['text']
        self.assertIn('No rover records points', say('⏸ Break'))
        first = {**ROVER, 'rover': 'r1', 'settings': {'record': True, 'pole': 2.0}}
        rovers = [first]
        self.survey.live = lambda: rovers
        self.assertIn('⏸ r1: a break.', say('⏸ Break'))
        self.survey.rest.assert_called_once_with(3)
        self.assertIn('No rover has a break', say('▶️ Go on'))
        rovers[:] = [{**first, 'rest': 1_800_000_000}]
        self.assertIn('already', say('/rest'))
        self.assertIn('⏸ break since', str(self.tap('crew', 'group', 21, -6)))
        answer = say('▶️ Go on')
        self.assertIn('the break lasted 25 min', answer)
        self.assertIn('line “x<1>”', answer)
        self.survey.resume.assert_called_once_with(3)
        self.assertIn('break of rover r1 ended', str(self.journal.call_args_list))
        # A new object ends the break too.
        self.ask_and_say('new', 'House 12')
        self.assertEqual(self.survey.resume.call_count, 2)
        # Two rovers: the bot asks whose it is.
        rovers[:] = [first, {**first, 'rover_id': 4, 'rover': 's'}]
        shown = self.say('⏸ Break', 'group', 21, -6)[-1][1]['reply_markup']
        self.assertTrue(all(path in shown for path in ('rest:3', 'rest:4', 'rest:0')))
        self.tap('rest:4', 'group', 21, -6)
        self.survey.rest.assert_called_with(4)
        self.tap('rest:0', 'group', 21, -6)
        self.assertEqual(self.survey.rest.call_count, 4)
        # Forgotten: the chat of the crew is asked, once the rover works on a new place.
        remind = self.ns['forgotten_break']
        self.assertFalse(remind(self.bot, 3))
        rovers[:] = [{**first, 'rest': 1_800_000_000}]
        self.calls.clear()
        self.assertTrue(remind(self.bot, 3))
        self.assertEqual(self.calls[0][1]['chat_id'], '-6')
        self.assertIn('work:3', self.calls[0][1]['reply_markup'])

    def test_only_the_named_people_of_a_crew_press_buttons(self):
        self.settings.update(chat_id='-6', crew=True)
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.tap('mark:9:tree', 'group', 21, -6)
        self.survey.set_kind.assert_called_once()
        self.settings['people'] = {'21'}
        self.tap('mark:9:bush', 'group', 21, -6)
        self.assertEqual(self.survey.set_kind.call_count, 2)
        answer = next(call[1] for call in self.tap('mark:9:pole', 'group', 22, -6) if call[0] == 'answerCallbackQuery')
        self.assertIn('your number: 22', answer['text'])
        self.assertEqual((answer['show_alert'], self.survey.set_kind.call_count), ('true', 2))
        self.assertIn('Points: ', str(self.tap('points', 'group', 22, -6)))      # to look is not to change
        self.assertEqual(list(self.ns['seen_people']), ['21', '22'])
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'administrator'}}
        self.tap('mark:9:pole', 'group', 23, -6)
        self.assertEqual(self.survey.set_kind.call_count, 3)

    def test_the_report_of_the_day_comes_once_in_the_evening(self):
        text = self.tap('report')[1][1]['text']
        for part in ('<b>r &lt;1&gt;</b>: ', 'connected 4 h', 'walked 5.3 km', 'FIX 97 %', 'points: 12', '<b>Shed &lt;1&gt;</b>: points: 11, lines: 2', 'Total points: 12'):
            self.assertIn(part, text)
        sent = []
        self.notify.send = lambda app, text, **more: sent.append((text, more['event']))
        app = NS(app_context=nullcontext, extensions={'survey': self.survey})
        tell, evening = self.ns['tell_day'], time.mktime((2027, 1, 15, 20, 5, 0, 0, 0, -1))
        self.settings.update(shift_hour=20, shift_sent='')
        self.assertFalse(tell(app, evening - 3600))
        self.assertTrue(tell(app, evening))
        self.assertEqual((sent[0][1], self.saved['telegram_shift_sent']), ('notify_shift', '2027-01-15'))
        self.assertIn('🛰 r <1>: ', sent[0][0])      # plain text: the outbox sends it without marks
        self.settings['shift_sent'] = '2027-01-15'
        self.assertFalse(tell(app, evening + 600))
        self.day = {'points': 0, 'rovers': [], 'objects': []}
        self.assertFalse(tell(app, evening + 86400))
        self.assertIn('Nothing was measured', self.tap('report:2')[1][1]['text'])
        for off in ({'points': False}, {'enabled': False}, {'events': {'notify_shift': False}}):
            self.settings.update({'points': True, 'enabled': True, 'events': {}, 'shift_sent': '', **off})
            self.assertFalse(tell(app, evening))
        self.assertEqual(len(sent), 1)

    def test_kinds_are_chosen_by_buttons(self):
        paths = lambda: [button['callback_data'] for row in json.loads(self.calls[-1][1]['reply_markup'])['inline_keyboard'] for button in row]
        self.tap('line:9')
        self.assertIn('Now: <b>a&amp;b</b>', self.calls[-1][1]['text'])
        self.assertTrue({'draw:9:fence', 'draw:9:water', 'goon:9:8', 'code:9', 'stop:9', 'stop:9:out', 'point:9'} <= set(paths()))
        self.assertNotIn('goon:9:9', paths())
        self.assertLessEqual(max(len(path) for path in paths()), 64)
        self.tap('draw:9:fence')
        self.survey.begin_line.assert_called_once_with(9, 'fence', 'Fence')
        self.assertIn('line of new points: Fence 2', str(self.journal.call_args_list))
        self.tap('goon:9:9')
        self.survey.go_on.assert_called_once_with(9, 'a&b')
        self.tap('stop:9')
        self.survey.set_code.assert_not_called()
        self.survey.change.assert_called_with(4, {'code': '', 'rover': 3})
        self.tap('stop:9:out')
        self.survey.set_code.assert_called_once_with([9], '')
        # What is written on the plan, as the crew knows it on the spot.
        self.assertIn('about:9', (self.tap('line:9'), paths())[1])
        self.ask_and_say('about:9', ' d-110  PE, -1.8 ')
        self.survey.change.assert_called_with(4, {'notes': {'a&b': 'd-110 PE, -1.8'}})
        self.ask_and_say('about:9', '-')
        self.survey.change.assert_called_with(4, {'notes': {'a&b': ''}})
        self.ask_and_say('note:9', 'top of the pipe')
        self.survey.rename.assert_called_with(9, {'note': 'top of the pipe'})
        self.tap('kind:9')
        self.assertTrue({'mark:9:well_water', 'mark:9:tree', 'mark:9:'} <= set(paths()))
        self.tap('mark:9:tree')
        self.survey.set_kind.assert_called_once_with([9], 'tree')
        self.assertIn('point 15 is: Tree', str(self.journal.call_args_list))
        self.survey.set_kind.side_effect = ValueError
        self.tap('mark:9:bad')
        self.assertIn('not possible', str(self.calls[-1]))

    def test_a_message_about_a_point_has_buttons_when_they_are_answered(self):
        message = self.ns['point_message']({**POINT, 'object': 'House', 'visit': None})
        self.assertTrue(message.endswith('#point:9'))
        outbox = self.notify.NotificationOutbox.__new__(self.notify.NotificationOutbox)
        outbox.now = lambda: 0
        for crew, admin, rows in ((False, '5', 4), (True, '1', 4), (False, '1', 1)):
            self.calls.clear()
            outbox.deliver({'event': 'notify_point', 'text': message, 'created': 0, 'occurred': 0},
                           {**self.settings, 'crew': crew, 'admin_id': admin})
            sent = self.calls[-1][1]
            self.assertNotIn('#point', sent['text'])
            self.assertIn('Object: House', sent['text'])
            keys = json.loads(sent['reply_markup'])['inline_keyboard']
            self.assertEqual(len(keys), rows)
            if rows > 1:
                self.assertEqual([row[0]['callback_data'] for row in keys[1:]], ['line:9', 'photo:9', 'from:9'])

    def test_a_permit_expires(self):
        button = self.permit('restart')
        with patch.object(self.ns['time'], 'monotonic', return_value=time.monotonic() + 121):
            self.tap(button)
        self.helper.assert_not_called()

    def permit(self, action, *args):
        rows = json.loads(self.tap(f'ask:{action}', *args)[-1][1]['reply_markup'])['inline_keyboard']
        return rows[0][0]['callback_data']

    def test_a_refusal_of_the_guard_is_explained(self):
        for said, told in (('ERROR: Disconnect all rovers before maintenance', 'a rover is receiving'),
                           ('ERROR: Finish field work mode before maintenance', 'field work is on')):
            self.helper.return_value = NS(returncode=1, stderr=said)
            self.assertIn(told, str(self.tap(self.permit('restart'))))

    def test_an_answer_needs_the_right_that_the_question_had(self):
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'administrator'}}
        self.answers['sendMessage'] = {'ok': True, 'result': {'message_id': 77}}
        def ask():
            self.bot.admins.clear()
            self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'administrator'}}
            self.tap('name:9', 'group')
        def say(text, reply=None):
            message = {'message_id': 9, 'text': text, 'date': int(time.time()), 'from': {'id': 7, 'username': 'ann'},
                       'chat': {'id': 5, 'type': 'group'}}
            return self.give({'message': {**message, **({'reply_to_message': {'message_id': reply}} if reply else {})}})
        ask()
        say('we go home')               # a talk is not an answer
        self.survey.rename.assert_not_called()
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        self.assertIn('Only administrators', str(say('15', 77)))    # at once, without the minute of the cache
        self.settings['points'] = True
        ask()
        self.settings['points'] = False
        self.assertIn('switched off', str(say('15', 77)))
        self.survey.rename.assert_not_called()
        self.settings['points'] = True
        ask()
        say('15, corner', 77)
        self.survey.rename.assert_called_once_with(9, {'name': '15', 'code': ' corner'})

    def test_a_large_pack_is_read_in_parts(self):
        asked = []
        def call(token, method, params, timeout=15):
            if method == 'getUpdates':
                asked.append(params['limit'])
                return {'ok': False, 'description': self.notify.TOO_LARGE} if params['limit'] > 4 else {'ok': True, 'result': []}
            return {'ok': True, 'result': {}}
        self.notify._call = call
        while self.bot.poll(self.settings) and asked[-1] > 4:
            pass
        self.assertEqual(asked, [20, 10, 5, 2])
        self.bot.poll(self.settings)
        self.assertEqual(asked[-1], 20)

    def test_in_a_group_only_its_administrators_change_things(self):
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'member'}}
        for path in ('power:restart', 'backup', 'event:backup', 'quiet:off', 'record:3:1', 'pole:3', 'name:9'):
            for kind in ('supergroup', 'channel'):
                with self.subTest(path, kind=kind):
                    answer = self.tap(path, kind)[-1]
                    self.assertEqual((answer[0], answer[1]['show_alert']), ('answerCallbackQuery', 'true'))
        self.answers['getChatMember'] = {'ok': False}
        self.tap('power:restart', 'group', person=8)
        self.tap('power:restart', 'group', person='')
        self.helper.assert_not_called()
        self.survey.configure.assert_not_called()
        self.assertEqual((self.saved, self.bot.waiting), ({}, {}))
        self.assertIn('Ready', self.tap('home', 'group')[-1][1]['text'])
        self.answers['getChatMember'] = {'ok': True, 'result': {'status': 'creator'}}
        self.tap(self.permit('restart', 'group', 9), 'group', person=9)
        self.helper.assert_called_once_with(['restart-service'])

    def test_points_stay_closed_until_allowed(self):
        self.settings['points'] = False
        for path in ('points', 'point:9', 'map:9', 'file:kml:0', 'name:9', 'home', 'rover:3', 'help'):
            sent = json.dumps(self.tap(path))
            for secret in ('611222', '53.1', '2333444', 'a&'):
                self.assertNotIn(secret, sent, path)
        self.survey.file.assert_not_called()

    def test_questions_and_answers(self):
        self.tap('pole:3')
        self.assertTrue(json.loads(self.calls[-2][1]['reply_markup'])['force_reply'])
        self.say('2,086', person=8)     # somebody else in the same chat
        self.survey.configure.assert_not_called()
        self.survey.configure.side_effect = ValueError
        self.say('two')
        self.survey.configure.side_effect = None
        self.say('2,086 m')
        self.assertEqual(self.survey.configure.call_args.args, (3, {'pole': '2,086'}))
        self.tap('name:9')
        self.say('16, corner')
        self.assertEqual(self.survey.rename.call_args.args, (9, {'name': '16', 'code': ' corner'}))
        self.tap('name:9')
        self.say('/status')             # a command drops the question
        self.assertEqual(self.say('17'), [])

    def test_quiet_hours(self):
        self.tap('quiet:60')
        self.assertAlmostEqual(self.settings['muted_until'], time.time() + 3600, delta=5)
        enabled = self.notify.NotificationOutbox.enabled
        self.assertFalse(enabled(self.settings, 'notify_station_up'))
        for urgent in ('notify_station_silent', 'notify_station_error', 'notify_power', 'notify_security', 'notify_backup'):
            self.assertTrue(enabled(self.settings, urgent))
        self.tap('quiet:0')
        self.assertTrue(enabled(self.settings, 'notify_station_up'))
        self.tap('quiet:off')
        self.assertFalse(enabled(self.settings, 'notify_power'))
        self.tap('quiet:morning')
        self.assertEqual(time.localtime(self.settings['muted_until']).tm_hour, 8)
        self.assertTrue(self.settings['enabled'])

    def test_installed_and_wired(self):
        for name in ('bot', 'health'):
            self.assertIn(f'repair_installed_app_file_from_installer "{name}.py"', SOURCE)
        self.assertEqual(SOURCE.count("('telegram_points', 'false',"), 2)
        for key in ('notify_power', 'notify_wifi', 'notify_point', 'notify_shift'):
            self.assertEqual(SOURCE.count(f"('{key}', 'true',"), 2)


class HealthTests(unittest.TestCase):
    def setUp(self):
        self.ns = {'__name__': 'health'}
        exec(compile(module('health'), 'health.py', 'exec'), self.ns)
        self.health = self.ns['HostHealth']()

    def test_weak_power_is_told_once_and_ends_after_an_hour(self):
        judge = self.health.judge_power
        self.assertEqual([judge(low, at) for at, low in enumerate((True, False, True, False))], [''] * 4)
        self.assertEqual([judge(True, 10), judge(True, 12), judge(True, 14)], ['weak', '', ''])
        self.assertEqual(self.health.power['reason'], 'drops')
        self.assertEqual([judge(False, 3000), judge(False, 3700), judge(False, 9000)], ['', 'fine', ''])
        self.assertEqual(self.health.power['drops'], 3)

    def test_a_voltage_that_stays_low_is_told_by_its_own_name(self):
        judge = self.health.judge_power
        self.assertEqual([judge(True, at) for at in range(0, 12, 2)], [''] * 4 + ['weak', ''])
        self.assertEqual((self.health.power['reason'], self.health.power['drops']), ('low', 1))

    def test_a_silent_sensor_is_not_a_recovery(self):
        judge = self.health.judge_power
        for at in range(0, 12, 2):
            judge(True, at)
        self.assertEqual({judge(None, at) for at in range(12, 9000, 100)}, {''})
        self.assertTrue(self.health.power['weak'])
        self.assertEqual([judge(False, 9100), judge(False, 12000), judge(False, 12700)], ['', '', 'fine'])

    def test_rare_dips_and_no_sensor(self):
        self.assertEqual({self.health.judge_power(at % 700 == 0, at) for at in range(0, 7000, 2)}, {''})
        self.health.judge_power(None, 8000)
        self.assertIs(self.health.power['supported'], False)

    def history(self):
        """Health with a real history file and a clock that the test moves."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        quality = {'__name__': 'quality'}
        exec(compile(module('quality'), 'quality.py', 'exec'), quality)
        monitor = quality['QualityMonitor']()
        monitor.init_app(NS(config={'INSTANCE_DIR': folder.name}))
        packages = {'app': NS(quality=NS(quality_monitor=monitor)), 'app.quality': NS(quality_monitor=monitor)}
        item = patch.dict('sys.modules', packages)
        item.start()
        self.addCleanup(item.stop)
        self.wall = 1_800_000_000 // 3600 * 3600
        self.ns['time'] = NS(time=lambda: self.wall)
        return monitor

    def look(self, low, seconds, start=0):
        before = self.health.power['drops']
        self.health.judge_power(low, start + seconds)
        self.wall += 2
        self.health.remember(low, self.health.power['drops'] - before, start + seconds)

    def test_drops_are_kept_by_the_hour(self):
        self.history()
        for at in range(0, 1200, 2):
            self.look(at in (100, 102, 400), at)
        now = self.health.history(1)
        self.assertEqual([(row['drops'], row['low'], row['seen']) for row in now], [(2, 6, 1198)])
        self.assertEqual(now[0]['last'], self.wall - (1198 - 400))
        # A new process continues the same hour from the file.
        self.health.save()
        self.health = self.ns['HostHealth']()
        self.look(True, 50000)
        self.assertEqual([row['drops'] for row in self.health.history(1)], [3])
        self.wall += 3 * 86400
        self.assertEqual(self.health.history(1), [])
        self.assertEqual(len(self.health.history(7)), 1)
        self.wall += 100 * 86400
        self.look(False, 60000)
        self.health.save()
        self.assertEqual(len(self.health.history(90)), 1)

    def test_the_card_is_written_rarely_and_a_failure_loses_nothing(self):
        monitor = self.history()
        saves, real = [], monitor._attempt
        monitor._attempt = lambda action, fallback=None: saves.append(1) or fallback
        for at in range(0, 3000, 2):
            self.look(at == 700, at)
        self.assertLess(len(saves), 45)
        monitor._attempt = real
        self.assertEqual([row['drops'] for row in self.health.history(1)], [1])
        self.health.save()
        self.assertFalse(self.health._hours)

    def test_no_history_without_a_sensor_or_a_clock(self):
        self.history()
        self.look(None, 0)
        self.wall = 1000
        self.look(True, 2)
        self.assertFalse(self.health._hours)

    def test_wifi_needs_five_minutes_and_a_margin(self):
        judge = self.health.judge_wifi
        told = [judge(('wlan0', -90 if at % 100 else -60), at) for at in range(0, 900, 10)]
        self.assertEqual(set(told), {''})  # Jumps are not a weak link.
        told = [judge(('wlan0', -80), at) for at in range(1000, 1700, 10)]
        self.assertEqual([x for x in told if x], ['weak'])
        self.assertEqual({judge(('wlan0', -72), at) for at in range(2000, 3000, 10)}, {''})
        self.assertEqual([x for x in (judge(('wlan0', -65), at) for at in range(3000, 3400, 10)) if x], ['fine'])

    def test_reading_the_machine(self):
        files = {
            '/proc/net/route': 'Iface Destination Gateway Flags RefCnt Use Metric Mask\n'
                               'eth0 00000000 0100A8C0 0003 0 0 {} 00000000 0 0 0\nwlan0 00000000 0100A8C0 0003 0 0 600 00000000 0 0 0\n',
            '/proc/net/wireless': 'a\nb\n wlan0: 0000   30.  -78.  -256        0\n'}
        for metric, expected in ((100, None), (700, ('wlan0', -78))):
            self.ns['_read'] = lambda path: files.get(path, '').format(metric) or None
            self.assertEqual(self.ns['read_wifi'](), expected)
        self.ns['_read'] = lambda path: None
        self.assertIsNone(self.ns['read_wifi']())
        for alarm, expected in (('1\n', True), ('0\n', False)):
            sensor = {'/sys/class/hwmon/hwmon1/name': 'rpi_volt\n', '/sys/class/hwmon/hwmon1/in0_lcrit_alarm': alarm}
            self.ns.update(_read=sensor.get, glob=NS(glob=lambda pattern: [p for p in sensor if p.endswith('name') and 'hwmon' in pattern]))
            self.assertIs(self.ns['read_low_voltage'](), expected)
        self.ns.update(_read=lambda path: '0x50005\n', glob=NS(glob=lambda pattern: ['x'] if 'throttled' in pattern else []))
        self.assertIs(self.ns['read_low_voltage'](), True)
        self.ns['glob'] = NS(glob=lambda pattern: [])
        self.assertIsNone(self.ns['read_low_voltage']())


if __name__ == '__main__':
    unittest.main()
