"""Guard: safety, money — without it a small review note could make the automatic notes job change the servers that send an application, the database, payments or the legal texts (.github/workflows/review-notes.yml `walls`)."""
import pathlib
import re
import subprocess
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
if (ROOT / '.private' / '.github').is_dir():   # CI runs this repo's tests in the public tree, with this repo at .private: its own files only
    ROOT = ROOT / '.private'
elif not (ROOT / '.github' / 'workflows' / 'review-notes.yml').is_file():
    ROOT = ROOT.parent
TEXT = (ROOT / '.github' / 'workflows' / 'review-notes.yml').read_text(encoding='utf-8')
BLOCK = re.search(r'^      walls: \|\n((?:        .+\n)+)', TEXT, re.M)
WALLS = [re.compile(line.strip()) for line in BLOCK.group(1).splitlines()] if BLOCK else []


def walled(path):
    return any(wall.search(path) for wall in WALLS)


class ReviewNotesWalls(unittest.TestCase):
    def test_what_sends_pays_deploys_or_binds_is_walled(self):
        for path in ('api/ready.js', 'api/ready-lock.js', 'api/hosted-tick.js', 'api/linkedin.js', 'api/gmail-truto.js', 'api/payments/stripe.js', 'api/pro-pay.js', 'shared/hosted.js', 'shared/pro.js', 'shared/license.js',
                     'shared/auth.js', 'shared/guard.js', 'ops/db/migrations/0001_stats.sql', 'ops/hosted/ready-fill/main.mjs', 'ops/hosted/Dockerfile', 'workers/www/index.js', 'workers/www/wrangler.toml',
                     'workers/ready-runner/worker.js', 'website/public/privacy.html', 'website/public/terms.html', 'admin/access.js', 'tools/tree.sh', 'shared/notify-vault.js', 'api/account-email.js', 'api/mail-settings.js'):
            self.assertTrue((ROOT / path).exists(), f'{path} moved: wall its new place')
            self.assertTrue(walled(path), path)

    def test_every_wall_still_covers_a_file_and_ordinary_pages_stay_open(self):
        files = subprocess.run(['git', '-C', str(ROOT), 'ls-files'], capture_output=True, text=True, check=True).stdout.split('\n')
        self.assertEqual([wall.pattern for wall in WALLS if not any(wall.search(file) for file in files)], [], 'a wall covers nothing: its files moved')
        for path in ('admin/learned-card.js', 'shared/reliability.js', 'shared/problem-alert.js', 'api/daily.js', 'website/public/index.html'):
            self.assertFalse(walled(path), path)


if __name__ == '__main__':
    unittest.main()
