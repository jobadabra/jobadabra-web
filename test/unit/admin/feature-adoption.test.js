// /admin/growth/feature-adoption: what installs have switched on, from PostHog's settings snapshots (a fake PostHog). Counts only; the questions read only the app's fixed field names.
// Run: tools/site-run.sh node --test test/unit/admin/feature-adoption.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {page, view} from '../../../admin/feature-adoption.js';
import {ADOPTION_QUERIES, FIELDS, ROWS_MAX, adoption, adoptionAnswers, isOn} from '../../../shared/feature-adoption.js';

const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
// 10 installs in 30 days (6 in 7): Always on on our servers for 3, own GitHub for 1; Full automation for 2.
const ROWS = {
  now: [['always_on', 'servers', '0.9.60', 'darwin', 2, 3], ['always_on', 'github', '0.9.60', 'win32', 1, 1], ['always_on', 'off', '0.9.59', 'darwin', 3, 6],
    ['apply_mode', 'full', '0.9.60', 'darwin', 1, 2], ['apply_mode', 'standard', '0.9.59', 'darwin', 5, 8], ['easy_apply', 'true', '0.9.60', 'darwin', 1, 1], ['easy_apply', 'false', '0.9.59', 'darwin', 5, 9],
    ['easy_apply', '', '0.9.50', 'darwin', 0, 4]],
  weeks: [['2026-11-29', 'always_on', 'servers', 1], ['2026-11-29', 'always_on', 'off', 4], ['2026-12-06', 'always_on', 'servers', 3], ['2026-12-06', 'always_on', 'off', 5]],
  flips: [['easy_apply', 4, 1, 2]],
  actions: [['outcome_marked', 5, 12, 0], ['board_added', 2, 3, 1]],
};

test('a setting\'s share is of the installs that reported it, for 7 and 30 days, with its trend, versions, systems and flips', () => {
  const data = adoption(ROWS);
  assert.deepEqual(data.installs, {week: 6, month: 10});
  assert.deepEqual([data.fields.always_on.month, data.fields.always_on.week], [{on: 4, all: 10}, {on: 3, all: 6}]);
  assert.deepEqual(data.fields.easy_apply.month, {on: 1, all: 10}, 'an older app that did not send it is not counted as off');
  assert.deepEqual(data.fields.always_on.trend.map(point => [point.week, point.on, point.all]), [['2026-11-29', 1, 5], ['2026-12-06', 3, 8]]);
  assert.deepEqual(data.fields.always_on.systems.win32, {on: 1, all: 1});
  assert.deepEqual(data.fields.easy_apply.flips, {turned_on: 4, then_off: 1, turned_off: 2});
  assert.deepEqual(data.versions, ['0.9.60', '0.9.59']);
  assert.equal(isOn('search_every_h', '0'), false);
  assert.equal(isOn('search_every_h', '6'), true);
  assert.equal(isOn('ai', 'built-in'), true);
  assert.equal(isOn('unknown', 'true'), null);
});

test('the page shows the areas, the key tiles, the splits and the main presses', () => {
  const html = page({rows: ROWS, at: '2026-12-15T08:00:00Z'});
  for (const words of ['Feature adoption', '☁️ Always on', '40%', 'on our servers 30%', 'Full automation', 'LinkedIn Easy Apply', '1 of 4', 'outcome_marked', '3 presses · 1 not ok', '0.9.60', 'Windows']) assert.ok(html.includes(words), words);
  assert.ok(page({rows: {now: [], weeks: [], flips: [], actions: []}, at: 'x'}).includes('No install has reported'));
  assert.ok(page({rows: null, at: null, noKey: true}).includes('POSTHOG_READ_KEY'));
});

test('the questions read only the fixed field names, never an install id out, and every read of events can take our own builds out', () => {
  for (const name of Object.keys(FIELDS)) assert.match(name, /^[a-z][a-z0-9_]{0,29}$/);
  for (const query of Object.values(ADOPTION_QUERIES)) {
    assert.match(query, /FROM events WHERE /);
    assert.doesNotMatch(query, /^SELECT [^(]*\bdistinct_id\b/, 'an install id in the answer');
  }
});

test('asked once an hour through the shared cache; an admin only', async () => {
  let asked = 0;
  const env = {WAITLIST: kv(), POSTHOG_READ_KEY: 'read'};
  const fetcher = async () => { asked += 1; return new Response(JSON.stringify({results: []})); };
  const first = await adoptionAnswers(env, new Date('2026-12-15T08:00:00Z'), fetcher);
  await adoptionAnswers(env, new Date('2026-12-15T08:30:00Z'), fetcher);
  assert.ok(first.rows, JSON.stringify(first));
  assert.equal(asked, Object.keys(ADOPTION_QUERIES).length);
  assert.equal((await view(new Request('https://x.example/admin/growth/feature-adoption'), {WAITLIST: kv()})).status, 404);
});

test('every grouped question sets its own LIMIT (PostHog cuts one without at ~100 rows), and an answer that reaches it is shown as partial', () => {
  for (const [name, query] of Object.entries(ADOPTION_QUERIES)) assert.match(query, /LIMIT \d+$/, `${name} has no LIMIT`);
  for (const name of ['now', 'weeks', 'flips']) assert.ok(ADOPTION_QUERIES[name].endsWith(`LIMIT ${ROWS_MAX}`), name);
  const full = {...ROWS, now: Array.from({length: ROWS_MAX}, () => ROWS.now[0])};
  assert.deepEqual(adoption(full).cut, ['now']);
  assert.deepEqual(adoption(ROWS).cut, []);
  assert.ok(page({rows: full, at: 'x'}).includes('row limit (now)'));
  assert.ok(!page({rows: ROWS, at: 'x'}).includes('row limit'));
});
