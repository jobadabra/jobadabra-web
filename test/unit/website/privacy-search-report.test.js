// Guard: privacy — the page names what a finished search's technical report adds (owner, 15 Dec 2026: "Yes, add both"): shared/search-report.js time_up, run_scored, ai_version.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

test('the privacy page says what the three stop fields of a search report tell us', () => {
  const page = readFileSync(new URL('../../../web/public/privacy.html', import.meta.url), 'utf8');
  assert.match(page, /whether a search stopped at its time limit, how many jobs it scored, and the version number of the AI tool you use \(like 1\.2\.1\)/);
});
