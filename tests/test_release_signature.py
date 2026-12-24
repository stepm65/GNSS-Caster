"""The signature check, against the genuine signature of a published release.

release-v1.22.1.sigstore.json was issued by GitHub to amneziawg31-installer, the
sister project with the same release workflow. No network is used.
"""
import base64
import copy
import importlib.util
import json
from pathlib import Path
import shutil
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('release_verify', ROOT / 'runtime/release_verify.py')
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)
REPO, TAG = 'stepm65/amneziawg31-installer', 'v1.22.1'


@unittest.skipUnless(shutil.which('openssl'), 'openssl is required')
class SignatureTests(unittest.TestCase):
    def setUp(self):
        self.bundle = json.loads((ROOT / 'tests/release-v1.22.1.sigstore.json').read_text())
        payload = json.loads(base64.b64decode(self.bundle['dsseEnvelope']['payload']))
        self.digest = payload['subject'][0]['digest']['sha256']

    def test_genuine_signature_is_accepted(self):
        verifier.check(self.bundle, self.digest, REPO, TAG)

    def test_another_file_repository_or_tag_is_refused(self):
        for digest, repo, tag in (('0' * 64, REPO, TAG), (self.digest, 'stepm65/GNSS-Caster', TAG),
                                  (self.digest, 'someone/amneziawg31-installer', TAG), (self.digest, REPO, 'v1.22.2')):
            with self.assertRaises(verifier.Refused):
                verifier.check(self.bundle, digest, repo, tag)

    def test_altered_content_is_refused(self):
        forged = copy.deepcopy(self.bundle)
        payload = json.loads(base64.b64decode(forged['dsseEnvelope']['payload']))
        payload['subject'][0]['digest']['sha256'] = '1' * 64
        forged['dsseEnvelope']['payload'] = base64.b64encode(json.dumps(payload).encode()).decode()
        with self.assertRaises(verifier.Refused):
            verifier.check(forged, '1' * 64, REPO, TAG)

    def test_verifier_is_embedded_for_stations(self):
        source = (ROOT / 'gnss-caster-install.sh').read_text(encoding='utf-8')
        self.assertIn((ROOT / 'runtime/release_verify.py').read_text(encoding='utf-8'), source)


if __name__ == '__main__':
    unittest.main()
