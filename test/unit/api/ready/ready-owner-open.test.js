// Guard: privacy, money — without it runs on our servers, meant for the owner's install alone, could open to anyone, or take the owner's application data with no yes.
// api/ready-consent.js (cloudOn, autoOn) and api/ready-empty.js. Everyone here is made up.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {autoOn, cloudOn, switchedOn} from '../../../../api/ready-consent.js';
import {tellEmptyFill} from '../../../../api/ready-empty.js';

const OWNER = 'abcdef01-2222-3333-4444-555555555555', OTHER = '99999999-2222-3333-4444-555555555555';
const off = owner => ({READY_CLOUD: 'off', READY_AUTO: 'off', READY_OWNER: owner});

test('with the switches off, runs on our servers are open to the owner\'s install and to nobody else', () => {
  const env = off(OWNER);
  assert.deepEqual([cloudOn(env, OWNER), autoOn(env, OWNER), cloudOn(env, OTHER), autoOn(env, OTHER), cloudOn(env), switchedOn(env, OWNER)], [true, true, false, false, false, false]);
});

test('an empty or malformed READY_OWNER opens nobody, not even the install that equals it', () => {
  for (const owner of [undefined, '', 'owner', ' ', `${OWNER} `, OWNER.toUpperCase()]) {
    for (const install of [owner, OWNER, '']) assert.equal(cloudOn(off(owner), install) || autoOn(off(owner), install), false, `${owner} / ${install}`);
  }
});

test('an empty fill is told once a night, in words and counts only, and a store or message that fails changes nothing', async () => {
  let empty = 1; const sent = [];
  const env = {STATS: {prepare: () => ({bind: () => ({first: async () => ({n: empty})})})}}, tell = async (_env, message) => { sent.push(message); };
  const row = {id: 'b1', install: OWNER, night: '2026-12-22'};
  await tellEmptyFill(env, row, 'failed', {wall: 'no-record <https://boards.example.com>', ms: 327619}, tell);
  empty = 2; await tellEmptyFill(env, row, 'no-form', {wall: '', ms: 1}, tell);
  await tellEmptyFill({STATS: null}, row, 'failed', {}, tell);
  empty = 1; await tellEmptyFill(env, row, 'failed', {wall: 'site_silent', ms: 30000}, tell);   // our site's silence, not an empty form
  await tellEmptyFill(env, row, 'failed', {}, async () => { throw new Error('no bot'); });
  assert.deepEqual(sent.map(each => each.event), ['ready-fill-empty']);
  assert.ok(sent[0].text.includes('failed, no-record httpsboardsexamplecom, 328 s'), sent[0].text);
  assert.ok(!sent[0].text.includes('://') && !sent[0].text.includes(OWNER), 'no address, never the whole install id');
});
