// Guard: safety, privacy — without it a mistyped list could open sending from our servers to strangers, or an invited person's CV could leave without their yes while /privacy says otherwise.
// shared/ready-invited.js: who the invited list opens, and that it opens nothing but the switch. Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {autoOn, cloudOn, isOwnInstall, switchedOn} from '../../../../api/ready-consent.js';
import {namedOnly, namedRefusal} from '../../../../api/ready-named.js';
import {autoRefusal} from '../../../../api/ready-auto.js';
import {runRefusal} from '../../../../api/ready-scheduled.js';
import {wordsFollow, withCloudWords} from '../../../../shared/cloud-words.js';
import {MAX_INVITED, invitedInstalls} from '../../../../shared/ready-invited.js';

const id = n => `11111111-2222-3333-4444-${String(n).padStart(12, '0')}`, ANNA = id(1), BEN = id(2), STRANGER = id(9);
const row = value => ({bind: () => row(value), first: async () => value, all: async () => ({results: []}), run: async () => ({meta: {changes: 0}})});
const env = (extra = {}, stored = null) => ({READY_INVITED: `${ANNA}, ${BEN}`, READY_CLOUD: 'off', READY_AUTO: 'off', READY_UNNAMED: 'off', STATS: {prepare: () => row(stored)}, ...extra});

test('the list names whole install ids only, and one bad entry closes it', () => {
  assert.deepEqual(invitedInstalls(`${ANNA},${BEN}`), [ANNA, BEN]);
  const many = n => Array.from({length: n}, (_, i) => id(i)).join(',');
  assert.equal(invitedInstalls(many(MAX_INVITED)).length, MAX_INVITED);
  for (const bad of [undefined, null, '', ' ', 'closed', '*', `${ANNA},`, `${ANNA},ben`, ANNA.slice(0, 8), many(MAX_INVITED + 1)]) assert.deepEqual(invitedInstalls(bad), [], String(bad));
});

test('an invited install is open and unlocked; a stranger is not', async () => {
  const open = install => [cloudOn, switchedOn, autoOn].map(ask => ask(env(), install));
  assert.deepEqual([open(ANNA), open(BEN), open(STRANGER), open(undefined)], [[true, true, true], [true, true, true], [false, false, false], [false, false, false]]);
  assert.deepEqual([namedOnly(env(), ANNA), namedOnly(env(), STRANGER)], [false, true]);
  const batch = {task: 'auto', run: '2026-12-26T08:00', named: undefined, count: 3};
  assert.equal(await namedRefusal(env(), ANNA, batch), null);
  assert.equal((await namedRefusal(env(), STRANGER, batch)).code, 'named-only');
  assert.equal(isOwnInstall(env(), ANNA), false);   // invited is never the owner
});

test('an invitation is no yes and no Pro: without them nothing is taken', async () => {
  assert.equal((await runRefusal(env(), ANNA, [])).code, 'consent');
  assert.equal((await autoRefusal(env(), ANNA)).status, 402);
  assert.equal((await runRefusal(env(), STRANGER, [])).code, 'off');
});

test('/privacy and /faq say what is sent as soon as one person is invited', () => {
  assert.deepEqual([env(), env({READY_INVITED: ''}), env({READY_INVITED: 'closed'})].map(wordsFollow), [true, false, false]);
  for (const name of ['privacy', 'faq']) {
    const page = readFileSync(new URL(`../../../../web/public/${name}.html`, import.meta.url), 'utf8');
    assert.equal(withCloudWords(`/${name}`, page, env()), withCloudWords(`/${name}`, page, {READY_CLOUD: 'on'}));
  }
});
