// /admin/growth/pop-ups: every app pop-up's counts from PostHog and the discovery settings the super admin changes. A fake PostHog; counts and ids only.
// Run: tools/site-run.sh node --test test/unit/admin/popups.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {changeOf, page, view} from '../../../admin/popups.js';
import {POPUP_QUERIES, discoveryTable, popupTable} from '../../../shared/popups.js';
import {DEFAULTS, discoveryConfig} from '../../../shared/discovery-config.js';
import {GROWTH} from '../../../admin/headlines-growth.js';

const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const ROWS = {popups: [['linkedin-consent', 10, 6, 3, 8], ['update', 4, 4, 0, 3]], buttons: [['linkedin-consent', 'turn-on', 4], ['linkedin-consent', 'not-now', 2]],
  days: [['2026-12-14', 'linkedin-consent', 3]], discovery: [['gmail', 1, 10, 2, 5], ['gmail', 2, 8, 4, 2]]};

test('each pop-up: shown, each button\'s share, closed share; discovery per feature and version', () => {
  const [first] = popupTable(ROWS);
  assert.deepEqual([first.popup, first.dismissedShare, first.buttons.map(one => one.share), first.days['2026-12-14']], ['linkedin-consent', 30, [40, 20], 3]);
  assert.deepEqual(discoveryTable(ROWS).find(row => row.feature === 'gmail').versions.map(one => one.acceptedShare), [20, 50]);
  const html = page({rows: ROWS, at: '2026-12-15T08:00:00Z'}, DEFAULTS, {now: new Date('2026-12-15T09:00:00Z')});
  for (const words of ['linkedin-consent', 'turn-on 40%', 'closed 30%', 'Gmail check', 'v1: 20% of 10']) assert.ok(html.includes(words), words);
  assert.ok(!html.includes('<form'), 'an admin reads; only the super admin changes it');
});

test('the questions read only the app\'s own names and no free text', () => {
  for (const query of Object.values(POPUP_QUERIES)) assert.doesNotMatch(query, /properties\.(text|label|title|message)/);
  assert.match(POPUP_QUERIES.popups, /match\(toString\(properties\.popup\)/);
});

test('the super admin saves the order, the switches and the numbers as the next version', async () => {
  const form = new URLSearchParams({at_gmail: '1', at_linkedin: '2', on_linkedin: 'on', on_gmail: 'on', dailyCap: '1', useMinutes: '45', againDays: '14', maxAsks: '2'});
  const change = changeOf(form, DEFAULTS);
  assert.deepEqual(change.order.slice(0, 2), ['gmail', 'linkedin']);
  assert.ok(change.off.includes('always_on') && !change.off.includes('gmail'));
  // One select changed, the others left as drawn (review of #754): the moved feature goes exactly there.
  const one = changes => changeOf(new URLSearchParams({...Object.fromEntries(DEFAULTS.order.map((f, i) => [`at_${f}`, String(i + 1)])), ...changes}), DEFAULTS).order;
  assert.deepEqual(one({at_linkedin: '3'}).slice(0, 3), ['gmail', 'notifications', 'linkedin']);
  assert.deepEqual(one({at_gmail: '1'}).slice(0, 2), ['gmail', 'linkedin']);
  assert.deepEqual(one({at_built_in_ai: '1'})[0], 'built_in_ai');
  const env = {WAITLIST: kv(), STATS_KEY: 'k'.repeat(40), STATS_API_KEY: 'owner-key'};
  const post = new Request('https://x.example/admin/growth/pop-ups', {method: 'POST', headers: {Authorization: 'Bearer owner-key'}, body: form});
  const done = await view(post, env);
  assert.equal(done.status, 303);
  assert.deepEqual([(await discoveryConfig(env)).version, (await discoveryConfig(env)).useMinutes], [2, 45]);
  assert.equal((await view(new Request('https://x.example/admin/growth/pop-ups', {method: 'POST', body: form}), env)).status, 404, 'no one else');
});

test('Growth\'s Overview: pop-ups shown and the share answered with a button; a dash before PostHog is read', async () => {
  const now = new Date('2026-12-15T09:00:00Z'), tiles = GROWTH['/admin/growth/pop-ups'];
  const read = {WAITLIST: kv()};
  await read.WAITLIST.put('popups-usage', JSON.stringify({rows: ROWS, at: '2026-12-15T08:30:00Z', out: []}));
  const [shown, pressed] = await tiles({...read, STATS: {prepare: () => ({all: async () => ({results: []}), first: async () => null})}}, now);
  assert.deepEqual([shown.value, pressed.value, pressed.sub], ['14', '71%', '10 of 14']);
  const [none] = await tiles({WAITLIST: kv()}, now);
  assert.equal(none.value, '–');
});
