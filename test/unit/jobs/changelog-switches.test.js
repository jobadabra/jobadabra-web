// Guard: release — a feature switched off for everyone is never announced, with or without the AI, and is announced in the first version after its switch goes on.
// Why (23 Dec 2026): 0.9.100 told everyone "Continue forms filled in the cloud" while READY_CLOUD was off: the writer sees commit titles only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {problems} from '../../../admin/changelog.js';
import {draftOrPlain} from '../../../jobs/changelog-publish.mjs';
import {INTERNAL, SWITCHES, closedNow, openedAt, switchesFor, valuesIn} from '../../../jobs/changelog-switches.mjs';

const toml = readFileSync(new URL('../../../workers/www/wrangler.toml', import.meta.url), 'utf8');
const work = {tag: 'desktop-v0.9.100', prev: 'desktop-v0.9.98', version: '0.9.100', date: '2026-12-22', channel: 'beta'};
const subjects = ['[27] Continue a form our servers filled, inside the app (#5228)', '[fr] Go back with two fingers on the touchpad (#5230)'];
const answer = (...items) => async () => ({ok: true, message: {content: [{type: 'text', text: JSON.stringify({groups: [{kind: 'features', items}]})}], stop_reason: 'end_turn'}});
const two = {emoji: '🖱️', lead: 'Go back with two fingers', text: 'Go back a page with two fingers.'};
const leads = done => (done.entry?.groups || []).flatMap(group => group.items.map(item => item.lead));

test('every setting that is off has a sentence for the writer, or is named as no feature', () => {
  const off = Object.entries(valuesIn(toml)).filter(([, value]) => value === 'off').map(([name]) => name);
  assert.ok(off.length > 2, 'the settings were read');
  assert.deepEqual(off.filter(name => !SWITCHES[name] && !INTERNAL.has(name)), [], 'add it to SWITCHES (what it covers) or INTERNAL in ops/jobs/changelog-switches.mjs');
});

test('only "on" is on for everyone: off, missing, the owner\'s install or a named list are all still closed', () => {
  for (const value of ['off', 'owner', 'named', '', undefined]) assert.ok(closedNow({READY_CLOUD: value}).includes('READY_CLOUD'), String(value));
  assert.ok(!closedNow({READY_CLOUD: 'on'}).includes('READY_CLOUD'));
  assert.ok(closedNow({READY_HOLD: 'on'}).includes('READY_HOLD'), 'its "on" reaches named test installs only');
});

test('a switch opened when it last went to "on", not when its line was edited after', () => {
  assert.equal(openedAt([{at: '2027-01-05', value: 'on'}, {at: '2027-01-03', value: 'on'}, {at: '2027-01-01', value: 'owner'}, {at: '2026-12-01', value: 'off'}]), '2027-01-03');
  assert.equal(openedAt([{at: '2027-01-05', value: 'off'}, {at: '2027-01-03', value: 'on'}]), null);
  assert.equal(openedAt([]), null);
});

test('it is announced in the one version published after it opened', () => {
  const history = name => (name === 'READY_CLOUD' ? [{at: '2027-01-03T10:00:00+01:00', value: 'on'}, {at: '2026-12-01T00:00:00Z', value: 'off'}] : []);
  const opened = (from, to) => switchesFor({from, to, values: {READY_CLOUD: 'on'}, history}).opened;
  assert.deepEqual(opened('2027-01-02T00:00:00Z', '2027-01-03T08:00:00Z'), []);
  assert.deepEqual(opened('2027-01-03T08:00:00Z', '2027-01-04T00:00:00Z'), ['READY_CLOUD']);
  assert.deepEqual(opened('2027-01-04T00:00:00Z', '2027-01-05T00:00:00Z'), []);
});

test('the AI is told what is closed; without the AI those titles are left out', async () => {
  const switches = {closed: ['READY_CLOUD'], opened: []};
  let read = '';
  const told = await draftOrPlain(work, {subjects, switches, broker: async asked => { read = JSON.stringify(asked); return answer(two)(); }});
  assert.ok(read.includes(SWITCHES.READY_CLOUD.covers), read.slice(0, 300));
  assert.deepEqual(leads(told), [two.lead]);
  const plain = await draftOrPlain(work, {subjects, switches, ai: {down: new Error('limit')}, broker: null});
  assert.equal(plain.plain, true);
  assert.equal(leads(plain).length, 1);
  assert.doesNotMatch(JSON.stringify(plain.entry), /server/i);
});

test('a switch that opened is told once in fixed words, also in a version with nothing else to say', async () => {
  const switches = {closed: [], opened: ['READY_CLOUD']}, {lead} = SWITCHES.READY_CLOUD.announce;
  assert.deepEqual(leads(await draftOrPlain(work, {subjects, switches, broker: answer(two)})), [lead, two.lead]);
  const alone = await draftOrPlain(work, {subjects: [], switches, broker: null});
  assert.deepEqual([leads(alone), !!alone.hidden], [[lead], false]);
});

test('the words of each announcement pass the page\'s own rules', () => {
  for (const {announce} of Object.values(SWITCHES)) assert.deepEqual(problems({version: '1.0.0', date: '2027-01-01', channel: 'beta', groups: [{kind: 'features', items: [announce]}]}), []);
});
