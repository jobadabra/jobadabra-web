// Guard: privacy — the page names what the lock between the person's computer and our server keeps (api/ready-lock.js). Owner, 23 Dec 2026: "Yes, use both" (this sentence, word for word).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

test('the privacy page says what Always on keeps per application, and the table holds nothing else', () => {
  const page = readFileSync(new URL('../../../web/public/privacy.html', import.meta.url), 'utf8');
  assert.ok(page.includes('For Always on we keep, per application, a job number, who is working on it and when, so it is never sent twice.'));
  const made = readFileSync(new URL('../../../db/migrations/0186_ready_locks.sql', import.meta.url), 'utf8').match(/ready_locks \((install[^;]*)PRIMARY KEY/)[1];
  assert.deepEqual(made.split(',').map(each => each.trim().split(' ')[0]).filter(Boolean), ['install', 'job', 'owner', 'turn', 'batch', 'until', 'at']);
});
