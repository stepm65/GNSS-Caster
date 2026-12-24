"""Encrypted backups: real openssl, temporary files only."""
import importlib.util
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('backup_format_sealed', ROOT / 'runtime/backup_format.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)
SECRET = 'пароль копии $\' "12'


@unittest.skipUnless(shutil.which('openssl') and sys.platform.startswith('linux'), 'openssl on Linux')
class SealedBackupTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.plain, self.sealed, self.out = (self.root / n for n in ('plain', 'sealed.enc', 'out'))
        self.content = b'\x1f\x8b\x08' + bytes(range(256)) * 700
        self.plain.write_bytes(self.content)

    def seal(self):
        backup.encrypt_archive(self.plain, self.sealed, SECRET)

    def test_round_trip_and_private_file(self):
        self.seal()
        self.assertTrue(backup.decrypt_archive(self.sealed, self.out, SECRET))
        self.assertEqual(self.out.read_bytes(), self.content)
        self.assertEqual(self.sealed.stat().st_mode & 0o777, 0o600)
        self.assertEqual({p.name for p in self.root.iterdir()}, {'plain', 'sealed.enc', 'out'})

    def test_every_altered_part_is_refused_before_decryption(self):
        self.seal()
        original = self.sealed.read_bytes()
        for position in (17, 40, 66, 90, len(original) // 2, len(original) - 1):
            data = bytearray(original); data[position] ^= 1
            self.sealed.write_bytes(data)
            with self.assertRaisesRegex(backup.BackupError, 'altered'):
                backup.decrypt_archive(self.sealed, self.out, SECRET)
            self.assertFalse(self.out.exists())
        self.sealed.write_bytes(original[:-16])
        with self.assertRaises(backup.BackupError):
            backup.decrypt_archive(self.sealed, self.out, SECRET)

    def test_wrong_and_unusable_passphrases(self):
        self.seal()
        for secret in ('other', '', 'a\nb', 'x' * 5000):
            with self.assertRaises(backup.BackupError):
                backup.decrypt_archive(self.sealed, self.out, secret)

    def test_archive_made_before_3_7_opens_and_is_reported_as_unproven(self):
        subprocess.run(['openssl', 'enc', '-aes-256-cbc', '-pbkdf2', '-iter', '200000', '-salt', '-in', self.plain,
                        '-out', self.sealed, '-pass', 'stdin'], input=SECRET.encode(), check=True)
        self.assertFalse(backup.decrypt_archive(self.sealed, self.out, SECRET))
        self.assertEqual(self.out.read_bytes(), self.content)

    def test_documented_command_opens_it_without_this_program(self):
        self.seal()
        subprocess.run(['bash', '-c', 'tail -c +65 "$1" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -out "$2" -pass fd:3 3<<<"$3"',
                        'x', self.sealed, self.out, SECRET], check=True)
        self.assertEqual(self.out.read_bytes(), self.content)

    def test_command_line_used_by_the_scripts(self):
        tool = [sys.executable, '-I', str(ROOT / 'runtime/backup_format.py')]
        for args, code in ((['encrypt', self.plain, self.sealed], 0), (['decrypt', self.sealed, self.out], 0)):
            self.assertEqual(subprocess.run([*tool, *map(str, args)], input=SECRET, text=True, capture_output=True).returncode, code)
        self.assertEqual(self.out.read_bytes(), self.content)
        wrong = subprocess.run([*tool, 'decrypt', str(self.sealed), str(self.out)], input='no', text=True, capture_output=True)
        self.assertEqual(wrong.returncode, 1)

    def test_no_script_calls_openssl_enc_on_its_own(self):
        source = (ROOT / 'gnss-caster-install.sh').read_text(encoding='utf-8')
        self.assertNotIn("'openssl', 'enc', '-d', '-aes", source)
        self.assertNotIn('! openssl enc', source)


if __name__ == '__main__':
    unittest.main()
