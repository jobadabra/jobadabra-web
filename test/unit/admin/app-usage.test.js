// /admin/growth/app-usage: the graphs of the PostHog dashboard "How people use the app", asked with a read-only key at most once an hour, the last answer shown when PostHog is down. A fake PostHog only.
// Run: tools/site-run.sh node --test test/unit/admin/app-usage.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {page} from '../../../admin/app-usage.js';
import {QUERIES, usage, usageNow} from '../../../shared/app-usage.js';

const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const ROWS = {
  weeks: [['2026-11-29', 2], ['2026-12-06', 3]], path: [[20, 10, 9, 7, 4]], features: [['Open jobs', 8, 89, 3], ['Application kit', 3, 33, 0]],
  screens: [['jobs', 8, 85, 55], ['settings', 7, 49, 4]], buttons: [['find-card', 'jobs', 6, 22]], last: [['jobs', 5], ['focus', 2]],
  stuck: [['kit-go', 'job-panel', 'jobs', 3, 5, 7, 4], ['qr-next', 'qr-next', 'jobs', 1, 2, 6, 0]], missed: [[2, 9]], once: [['Application kit', 4, 3], ['Open jobs', 7, 0]], steps: [['record', 5, 2, 1, 1]], hints: [['record', 2, 1, 1]],
  back: [['2026-11-29', 0, 2], ['2026-11-29', 1, 1], ['2026-12-06', 0, 2]],
};
function posthog() {
  const calls = [], state = {status: 200};
  const fetcher = async (url, init) => {
    const query = JSON.parse(init.body).query.query, name = Object.keys(QUERIES).find(key => QUERIES[key] === query);
    calls.push({url, name, auth: init.headers.Authorization});
    return new Response(JSON.stringify(state.status === 200 ? {results: ROWS[name]} : {detail: 'secret detail'}), {status: state.status});
  };
  return {calls, state, fetcher};
}
const env = (extra = {}) => ({WAITLIST: kv(), POSTHOG_READ_KEY: 'phx_test', ...extra});
const T0 = new Date('2026-12-12T10:00:00Z'), later = min => new Date(T0.getTime() + min * 60_000);

test('one round of questions an hour, to the EU PostHog with the key; the second look within the hour asks nothing', async () => {
  const e = env(), p = posthog();
  const first = await usage(e, T0, p.fetcher);
  assert.deepEqual(first.rows, ROWS); assert.equal(first.at, T0.toISOString());
  assert.equal(p.calls.length, Object.keys(QUERIES).length);
  assert.ok(p.calls.every(call => call.url === 'https://eu.posthog.com/api/projects/291442/query/' && call.auth === 'Bearer phx_test'));
  await usage(e, later(59), p.fetcher); assert.equal(p.calls.length, Object.keys(QUERIES).length);
  await usage(e, later(61), p.fetcher); assert.equal(p.calls.length, 2 * Object.keys(QUERIES).length);
});

test('PostHog down: the last numbers with their time, and a note; with none kept, a note and no graph; the key and the answer\'s text are never shown', async () => {
  const e = env(), p = posthog();
  await usage(e, T0, p.fetcher); p.state.status = 500;
  const old = await usage(e, later(120), p.fetcher);
  assert.deepEqual([old.rows, old.at, old.problem], [ROWS, T0.toISOString(), 'PostHog answered 500']);
  assert.match(page(old), /PostHog answered 500[\s\S]*Where people stop/);
  const none = await usage(env(), T0, p.fetcher);
  assert.equal(none.rows, null); assert.ok(!/secret detail|phx_test|Where people stop/.test(page(none)));
});

test('after a failure PostHog is left alone for 10 minutes, then asked again; never more than 3 questions at once', async () => {
  const e = env(), p = posthog(); p.state.status = 429;
  await usage(e, T0, p.fetcher); const tried = p.calls.length; assert.ok(tried <= 3, 'the first refusal ends the round');
  assert.equal((await usage(e, later(9), p.fetcher)).problem, 'PostHog answered 429'); assert.equal(p.calls.length, tried);
  p.state.status = 200; let running = 0, most = 0;
  const good = await usage(e, later(11), async (...args) => { most = Math.max(most, ++running); await null; running--; return p.fetcher(...args); });
  assert.deepEqual([good.rows, good.problem, most], [ROWS, undefined, 3]);
});

test('no key yet: the page says what to add and asks PostHog nothing', async () => {
  const p = posthog(), data = await usage(env({POSTHOG_READ_KEY: ''}), T0, p.fetcher);
  assert.equal(p.calls.length, 0); assert.match(page(data), /POSTHOG_READ_KEY/);
});

test('the page draws each graph with its numbers, and a name from outside is escaped', () => {
  const html = page({rows: {...ROWS, buttons: [['<img src=x>', 'jobs', 1, 1]]}, at: T0.toISOString()}, T0);
  for (const words of ['Active people per week', 'Where people stop', 'Features', 'Time on each screen', 'Buttons people press', 'Last screen before leaving', 'Do people come back']) assert.ok(html.includes(words), words);
  assert.match(html, /Finished setup: 10 people, 50% of those who started/); assert.match(html, /find-card|&lt;img/); assert.ok(!html.includes('<img src=x>'));
  assert.ok(page({rows: Object.fromEntries(Object.keys(ROWS).map(key => [key, key === 'path' ? [[0, 0, 0, 0, 0]] : []])), at: T0.toISOString()}, T0).includes('Nothing yet'), 'an empty PostHog is a page, not an error');
});

test('weekly charts distinguish the snapshot week, a week with zero activity, and a future retention cell', () => {
  const at = '2026-12-16T10:00:00.000Z';
  const rows = {...ROWS, weeks: [['2026-11-22', 2], ['2026-12-06', 3]],
    back: [['2026-11-29', 0, 2], ['2026-11-29', 1, 1], ['2026-12-13', 0, 3]]};
  const html = page({rows, at}, new Date('2026-12-27T10:00:00Z'));
  assert.match(html, /Week of 2026-11-29 · 0 people/);
  assert.match(html, /Week of 2026-12-13 · 0 people so far/);
  assert.doesNotMatch(html, /Week of 2026-12-27/);
  assert.match(html, /50%<small>1\/2/);
  assert.match(html, /0%<small>0\/2/);
  assert.match(html, /aria-label="Future week"/);
});

test('a week with nobody is a 0, not the number of the last week somebody came', () => {
  assert.deepEqual(usageNow(ROWS, T0), {people: 3, before: 2, started: 20, finished: 10});
  assert.deepEqual(usageNow(ROWS, new Date('2026-12-15T10:00:00Z')), {people: 0, before: 3, started: 20, finished: 10});
});

test('where people get stuck: the button, how many people, dead or only repeated; empty ⌘K searches; a feature nobody dropped is not listed', () => {
  const html = page({rows: ROWS, at: T0.toISOString()}, T0), part = title => html.slice(html.indexOf(`<h2>${title}`), html.indexOf('</section>', html.indexOf(`<h2>${title}`)));
  const stuck = part('Buttons that seem stuck');
  assert.match(stuck, /kit-go[\s\S]*nothing happened 4 of 5 times[\s\S]*3 people/);
  assert.match(stuck, /qr-next[\s\S]*pressed up to 6 times in a row/);
  assert.match(stuck, /⌘K searches that found nothing: <b>9<\/b>, 2 people/);
  const once = part('Tried once, not again');
  assert.match(once, /Application kit: 3 of 4 never used it on a second day[\s\S]*75%/); assert.ok(!/Open jobs/.test(once));
});

test('an answer kept from before these questions still draws the page', () => {
  const {stuck, missed, once, ...old} = ROWS;
  assert.match(page({rows: old, at: T0.toISOString()}, T0), /Buttons that seem stuck[\s\S]*Nothing yet/);
});

test('owner only', async () => {
  const ask = headers => worker.fetch(new Request('https://www.jobadabra.top/admin/growth/app-usage', {headers}), {...env({POSTHOG_READ_KEY: ''}), STATS_KEY: 'k3y', ASSETS: {fetch: () => new Response('x')}}, {});
  assert.equal((await ask({})).status, 404); assert.equal((await ask({Cookie: 'jp_stats=k3y'})).status, 200);
});
