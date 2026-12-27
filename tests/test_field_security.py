"""Port 2101, sourcetable, Bluetooth agent and cabinet sessions (3.7)."""
import base64
from contextlib import contextmanager
import ast
import hashlib
import logging
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import tempfile
import threading
import time
from types import SimpleNamespace as NS
import unittest

from test_ntrip_regressions import SOURCE, embedded_class, server_type


def embedded_functions(module, names, namespace):
    body = SOURCE.split(f"cat > $APP/{module} << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
    nodes = [n for n in ast.parse(body).body
             if (isinstance(n, ast.FunctionDef) and n.name in names)
             or (isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') in names)]
    exec(compile(ast.Module(body=nodes, type_ignores=[]), module, 'exec'), namespace)
    return namespace


class SourcetableTests(unittest.TestCase):
    def record(self, seen, denied=(), **mountpoint):
        manager = NS(get_stats=lambda base: {'message_types_seen': dict.fromkeys(seen, 1)},
                     is_message_allowed=lambda number, mp: number not in denied)
        ns = embedded_functions('ntrip/core.py', {'sourcetable_field', 'sourcetable_record', 'OBSERVATION_RANGES'},
                                {'stream_manager': manager, 'logger': logging.getLogger('test')})
        values = dict(id=1, base_id=1, name='BASE88', description='Main',
                      base_station=NS(manual_lat=55.028134, manual_lon=82.921298))
        return ns['sourcetable_record'](NS(**{**values, **mountpoint}), 'RUS').split(';')

    def test_describes_what_is_really_sent(self):
        fields = self.record([1006, 1033, 1077, 1087, 1127], denied=[1127])
        self.assertEqual(len(fields), 19)
        self.assertEqual(fields[4], '1006,1033,1077,1087')
        self.assertEqual(fields[6], 'GPS+GLO')
        self.assertEqual(fields[11], '1')  # nmea: the rover is asked for its position
        self.assertEqual(fields[12], '0')  # solution: a single base

    def test_exact_antenna_position_is_not_published(self):
        self.assertEqual(self.record([])[9:11], ['55.03', '82.92'])

    def test_cyrillic_and_separators_do_not_break_the_table(self):
        fields = self.record([], description='База; крыша\r\nSTR;X')
        self.assertEqual(len(fields), 19)
        ';'.join(fields).encode('ascii')
        self.assertEqual(self.record([], description='База')[13], 'GNSS-Caster')


class PendingConnectionTests(unittest.TestCase):
    def setUp(self):
        cls, _ = server_type()
        self.server = cls()
        self.server.running = True
        self.server._handle_client = lambda *args: None

    def connect(self, ip, limit=100):
        left, right = socket.socketpair()
        self.addCleanup(left.close); self.addCleanup(right.close)
        return self.server._start_client(left, (ip, 1), limit)

    def test_one_address_cannot_take_all_slots(self):
        self.assertEqual([self.connect('1.1.1.1') for _ in range(10)], [True] * 8 + [False] * 2)
        self.assertTrue(self.connect('2.2.2.2'))

    def test_strangers_together_leave_room_for_rovers(self):
        accepted = sum(self.connect(f'10.0.0.{n}') for n in range(100))
        self.assertEqual(accepted, 50)

    def test_signed_in_rovers_behind_one_address_are_not_counted(self):
        for _ in range(8):
            self.connect('1.1.1.1')
        for info in self.server.connections.values():
            info['authenticated'] = True
        self.assertTrue(self.connect('1.1.1.1'))


class RefusalTests(unittest.TestCase):
    def test_refusal_is_answered_and_counted(self):
        cls, _ = server_type()
        server = cls()
        client, peer = socket.socketpair()
        self.addCleanup(peer.close)
        server._refuse_login(client, '1.1.1.1')
        reply = peer.recv(500)
        self.assertTrue(reply.startswith(b'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic'))
        self.assertEqual(len(server.auth_ip_failures['1.1.1.1']['failures']), 1)
        self.assertEqual(server.stats['failed_auth'], 1)

    def test_only_login_errors_lead_to_blocking(self):
        body = SOURCE.split('                # Check expiration\n', 1)[1].split('# Snapshot scalars', 1)[0]
        self.assertNotIn('_record_auth_ip_failure', body)
        self.assertNotIn('_refuse_login', body)


class PairingAgentTests(unittest.TestCase):
    def agent(self, **kwargs):
        class Interface:
            def __init__(self, name): pass
        body = SOURCE.split("cat > $APP/bluetooth/core.py << 'EOF'\n", 1)[1].split('\nEOF\n', 1)[0]
        node = next(n for n in ast.parse(body).body if isinstance(n, ast.ClassDef) and n.name == 'PairingAgent')
        keep = {'__init__', '_device_mac_from_path', '_is_device_allowed'}
        node.body = [n for n in node.body if getattr(n, 'name', '') in keep]
        ns = {'ServiceInterface': Interface}
        exec(compile(ast.Module(body=[node], type_ignores=[]), 'agent', 'exec'), ns)
        return ns['PairingAgent'](**kwargs)

    def test_only_the_chosen_receiver_is_answered(self):
        mine, other = '/org/bluez/hci0/dev_AA_BB_CC_DD_EE_88', '/org/bluez/hci0/dev_11_22_33_44_55_66'
        agent = self.agent(target='aa:bb:cc:dd:ee:88')
        self.assertTrue(agent._is_device_allowed(mine))
        self.assertFalse(agent._is_device_allowed(other))
        self.assertFalse(self.agent()._is_device_allowed(mine))
        strict = dict(auto_accept=False, target='AA:BB:CC:DD:EE:88')
        self.assertFalse(self.agent(**strict)._is_device_allowed(mine))
        self.assertTrue(self.agent(allowed_devices=['AA:BB:CC:DD:EE:88'], **strict)._is_device_allowed(mine))

    def test_pin_is_not_logged_and_pairing_is_closed_again(self):
        self.assertNotIn('else pin_code}', SOURCE)
        pairing = SOURCE.split('await self._set_pairable(bus, True)', 1)[1]
        self.assertIn('finally:\n                await self._set_pairable(bus, False)', pairing[:700])


class SessionRegistryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'sessions.sqlite'
        ns = dict(os=os, sqlite3=sqlite3, time=time, secrets=secrets, hashlib=hashlib,
                  contextmanager=contextmanager, threading=threading, logger=logging.getLogger('test'))
        self.registry = embedded_class('web/factory.py', 'SessionRegistry', ns)(str(self.path))

    def test_identifier_is_not_stored_and_ending_a_session_works(self):
        first = self.registry.create(1, 0, '10.0.0.1', 'Firefox')
        second = self.registry.create(1, 0, '10.0.0.2', 'Chrome')
        self.assertNotIn(first.encode(), self.path.read_bytes())
        self.assertTrue(self.registry.is_known(first, 1))
        self.assertFalse(self.registry.is_known(first, 2))
        self.assertEqual(self.registry.remove(self.registry.key(first), admin_id=2), 0)
        self.assertEqual(self.registry.remove_others(second, 1), 1)
        self.assertFalse(self.registry.is_known(first, 1))
        self.assertTrue(self.registry.is_known(second, 1))

    def test_nothing_is_created_before_the_first_sign_in(self):
        # Installer steps build the application as root; the service must own the file.
        self.assertFalse(self.path.exists())

    @unittest.skipUnless(hasattr(os, 'geteuid') and os.geteuid() == 0, 'needs root to change the user')
    def test_file_left_unreadable_for_the_service_is_replaced(self):
        self.registry.create(1, 0, 'a', '')
        self.path.chmod(0o600)
        self.path.parent.chmod(0o777)
        child = os.fork()
        if child == 0:
            code = 1
            try:
                os.setgid(65534); os.setuid(65534)
                self.registry._ready = False
                session = self.registry.create(1, 0, 'b', '')
                code = 0 if self.registry.is_known(session, 1) else 2
            finally:
                os._exit(code)
        self.assertEqual(os.waitstatus_to_exitcode(os.waitpid(child, 0)[1]), 0)

    def test_repair_keeps_the_file_accessible(self):
        self.assertEqual(SOURCE.count('/sessions.sqlite" '), 3)

    def test_list_hides_idle_revoked_and_foreign_sessions(self):
        mine, other = self.registry.create(1, 3, 'a', ''), self.registry.create(2, 0, 'b', '')
        self.assertEqual({r['admin_id'] for r in self.registry.rows({1: 3, 2: 0}, 3600)}, {1, 2})
        self.assertEqual([r['ip'] for r in self.registry.rows({1: 3, 2: 0}, 3600, admin_id=2)], ['b'])
        self.assertEqual([r['ip'] for r in self.registry.rows({1: 4, 2: 0}, 3600)], ['b'])
        with sqlite3.connect(self.path) as conn:
            conn.execute('UPDATE web_session SET last_seen = last_seen - 7200')
        self.assertEqual(self.registry.rows({1: 3, 2: 0}, 3600), [])
        self.registry.touch(mine, 5, 'c')
        self.assertEqual([r['ip'] for r in self.registry.rows({1: 5, 2: 0}, 3600)], ['c'])


if __name__ == '__main__':
    unittest.main()
