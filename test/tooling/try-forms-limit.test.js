// Guard: safety — without it a batch of measured forms could visit one employer host more than 3 times a day, from the owner's own connection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {take} from '../../tools/try-forms.mjs';

test('the fourth form of one host in a day is refused; another host still goes', () => {
  const env = {...process.env, JOBADABRA_SITE_LEDGER_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'try-forms-')), JOBADABRA_SITE_LIMIT: '', JOBADABRA_SITE_LIMIT_OVERRIDE: ''};
  const got = [1, 2, 3, 4].map(n => take(`https://jobs.example.com/${n}`, env));
  assert.deepEqual(got.map(each => each.ok), [true, true, true, false]);
  assert.match(got[3].why, /3 live visits today/);
  assert.equal(take('https://careers.example.org/1', env).ok, true);
});
