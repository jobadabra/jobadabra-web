// The hosted e2e's stand-in R2 (jobs/hosted-e2e/worker-fakes.mjs r2) lists as R2 does, so "Delete everything" (api/hosted-state.js wipe → api/hosted-gmail.js forget)
// removes the sealed Gmail connection and every gmail-decisions/* object through it, page after page.
// Why (15 Dec 2026, main red since web#753): the fake had no list(), the e2e's DELETE /api/hosted/data answered 500 "env.HOSTED_STATE.list is not a function".
import test from 'node:test';
import assert from 'node:assert/strict';
import {r2} from '../../../jobs/hosted-e2e/worker-fakes.mjs';
import {wipe} from '../../../api/hosted-state.js';

const ACCOUNT = 'acct-e2e-1';
const STATS = {prepare: () => ({bind: () => ({run: async () => ({meta: {changes: 0}})})})};   // the D1 rows wipe also removes: none here

test('the stand-in R2 pages like R2: objects, truncated and a cursor that reaches every key once', async () => {
  const bucket = r2();
  for (let n = 0; n < 7; n++) await bucket.put(`hosted/${ACCOUNT}/gmail-decisions/${n}`, new Uint8Array([n]));
  await bucket.put('hosted/other/state.tgz', new Uint8Array([1]));
  const seen = [];
  let cursor, pages = 0;
  do {
    const page = await bucket.list({prefix: `hosted/${ACCOUNT}/`, limit: 3, ...(cursor ? {cursor} : {})});
    seen.push(...page.objects.map(object => object.key));
    cursor = page.truncated ? page.cursor : undefined;
    pages++;
  } while (cursor);
  assert.equal(pages, 3);
  assert.equal(seen.length, 7);
  assert.equal(new Set(seen).size, 7);
  assert.ok(seen.every(key => key.startsWith(`hosted/${ACCOUNT}/`)), 'only the prefix');
});

test('"Delete everything" removes the Gmail connection and more than a page of gmail-decisions/* through the stand-in', async () => {
  const bucket = r2();
  const env = {HOSTED_STATE: bucket, STATS};
  for (const name of ['state.tgz', 'config.json', 'gmail.json', 'gmail-decisions.json']) await bucket.put(`hosted/${ACCOUNT}/${name}`, new Uint8Array([1]));
  for (let n = 0; n < 1005; n++) await bucket.put(`hosted/${ACCOUNT}/gmail-decisions/20261215000000-${String(n).padStart(16, '0')}`, new Uint8Array([2]));
  await bucket.put('hosted/someone-else/gmail.json', new Uint8Array([3]));
  const receipt = await wipe(env, ACCOUNT);
  assert.deepEqual([...bucket.map.keys()], ['hosted/someone-else/gmail.json', `hosted-deleted/${ACCOUNT}`], 'everything of this account is gone but the note that it was deleted; another account\'s stays');
  assert.equal(receipt.objects, 2 + 2 + 1005);
});
