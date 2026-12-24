"""Decide whether the commit on main is a new version to be released.

Prints `tag=vX.Y.Z` for a version above every existing tag, `tag=` otherwise.
Also names the version again when its tag is on this very commit, so that a run
that failed after tagging can simply be repeated.
"""
from pathlib import Path
import re
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from prepare_release import check  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


def number(value):
    return tuple(map(int, value.lstrip('v').split('.')))


def decide(version, tags, tags_here=()):
    released = [tag for tag in tags if re.fullmatch(r'v\d+\.\d+\.\d+', tag)]
    tag = 'v' + version
    if tag in tags_here:
        return tag
    if any(number(old) >= number(version) for old in released):
        return ''
    return tag


def main():
    def git(*args):
        return subprocess.run(['git', *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout.split()
    source = (ROOT / 'gnss-caster-install.sh').read_text(encoding='utf-8')
    version = re.search(r'^CASTER_VERSION="([0-9.]+)"$', source, re.M)[1]
    tag = decide(version, git('tag', '--list'), git('tag', '--points-at', 'HEAD'))
    if tag:
        # Versions and changelog must agree before a tag exists: it cannot be moved.
        check(version)
    print(f'tag={tag}')


if __name__ == '__main__':
    main()
