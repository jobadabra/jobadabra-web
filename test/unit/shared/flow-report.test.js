// Flow health on the site (shared/flow-report.js): a flow report is stored with only its listed fields, attempts are counted once by how they ended,
// and the owner's page shows each flow. Reports go in through the real Worker route.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {judge} from '../../../shared/flow-alert.js';
import {attempts, clean, summarize} from '../../../shared/flow-report.js';
import {stopWords} from '../../../shared/flow-words.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0002_telemetry.sql', '0167_not_users.sql', '0168_telemetry_users.sql', '0169_telemetry_users_alpha.sql']) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, prepare: sql => statement(sql)};
}
const env = () => ({STATS: d1(), STATS_KEY: 'k3y', ASSETS: {fetch: () => new Response('asset')}});
const send = (e, events) => worker.fetch(new Request('https://www.jobadabra.top/report/telemetry', {method: 'POST', body: JSON.stringify({events})}), e, {});
const page = async e => (await worker.fetch(new Request('https://www.jobadabra.top/admin/growth/app?days=30', {headers: {Cookie: 'jp_stats=k3y'}}), e, {})).text();
const FROM = '2026-01-01';
const flow = (attempt, act, fields = {}) => ({kind: 'flow', install: 'install-aaaa', version: '0.9.49', platform: 'darwin', at: '2026-12-12T10:00:00Z', flow: 'gmail', attempt, act, ...fields});

test('only the listed fields are stored: an address, an error text or an unknown step never reaches the table', async () => {
  const e = env();
  assert.equal((await send(e, [flow('aaaa1111', 'end', {outcome: 'failed', step: 'consent for alex@example.com', reason: 'Sign-in of alex@example.com failed', seconds: 12, email: 'alex@example.com', said: 'secret words'})])).status, 200);
  const {data, summary} = e.STATS.db.prepare('SELECT data, summary FROM telemetry').get();
  assert.deepEqual(JSON.parse(data), {kind: 'flow', at: '2026-12-12T10:00:00Z', install: 'install-aaaa', version: '0.9.49', platform: 'darwin', flow: 'gmail', act: 'end', attempt: 'aaaa1111', outcome: 'failed', reason: 'other', seconds: 12});
  assert.ok(!/alex|secret/.test(summary));
});

test('a sleep handoff keeps only its numeric sleep duration and leaves awake failures counted', async () => {
  const e = env();
  const ended = flow('aaaa1111', 'end', {flow: 'mail', outcome: 'handoff', step: 'read', reason: 'slept', seconds: 14_210});
  const failed = flow('bbbb2222', 'end', {flow: 'mail', outcome: 'failed', step: 'read', reason: 'unreachable'});
  const response = await send(e, [{...ended, slept_s: 14_174, unexpected: 'extra'}, failed]);
  assert.equal((await response.json()).stored, 2);
  const stored = JSON.parse(e.STATS.db.prepare('SELECT data FROM telemetry ORDER BY rowid').get().data);
  assert.equal(stored.slept_s, 14_174);
  assert.equal(stored.unexpected, undefined);
  assert.equal(clean({...ended, slept_s: 0}).slept_s, 0);
  for (const slept_s of ['14174', true, Infinity, -1, 0.5, 1e6]) assert.deepEqual(clean({...ended, slept_s}), clean(ended));
  assert.equal(clean({...ended, act: 'start', slept_s: 3}).slept_s, undefined);
  const [row] = summarize(await attempts(e.STATS, FROM));
  assert.deepEqual([row.handoff, row.failed, row.stops[0].at], [1, 1, 'read: unreachable']);
});

test('a report that names no known flow, act, attempt or outcome is dropped, and the rest of its batch is kept', async () => {
  for (const bad of [flow('aaaa1111', 'start', {flow: 'nonsense'}), flow('aaaa1111', 'middle'), flow('not an id', 'start'), flow('aaaa1111', 'end'), flow('aaaa1111', 'start', {flow: 'constructor'})]) assert.equal(clean(bad), null);
  const e = env();
  assert.equal((await (await send(e, [flow('aaaa1111', 'start', {flow: 'nonsense'}), flow('bbbb2222', 'start')])).json()).stored, 1);
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n, 1);
});

test('an attempt counts once: no end is running, and a finish after "abandoned" wins', async () => {
  const e = env();
  await send(e, [flow('aaaa1111', 'start'), flow('aaaa1111', 'end', {outcome: 'abandoned', step: 'consent', at: '2026-12-12T10:12:00Z'}), flow('aaaa1111', 'end', {outcome: 'ok', step: 'save', at: '2026-12-12T10:14:00Z'}),
    flow('bbbb2222', 'start'), flow('cccc3333', 'start'), flow('cccc3333', 'end', {outcome: 'failed', step: 'link', reason: 'site'}), flow('dddd4444', 'start'), flow('dddd4444', 'end', {outcome: 'cancelled', step: 'consent'})]);
  const [row] = summarize(await attempts(e.STATS, FROM));
  assert.deepEqual({started: row.started, installs: row.installs, ok: row.ok, failed: row.failed, abandoned: row.abandoned, cancelled: row.cancelled, open: row.open, rate: row.rate},
    {started: 4, installs: 1, ok: 1, failed: 1, abandoned: 0, cancelled: 1, open: 1, rate: 0.5});
  assert.deepEqual(row.stops, [{at: 'link: site', n: 1, versions: ['0.9.49']}]);
});

// 9, setup (owner, 12 Dec 2026, asked via AskUserQuestion: "24 hours (Recommended)"): told from the setup steps the app already sends, so a person who never opens the app again is counted too.
test('setup: finished is ok however late, running for 24 hours, then not finished at the last step; the welcome page alone is no attempt', async () => {
  const e = env(), now = Date.parse('2026-12-12T12:00:00Z'), hours = n => new Date(now - n * 3600_000).toISOString();
  const setup = (who, ago, step, fields = {}) => ({kind: 'setup', install: `install-${who}`, version: '0.9.50', platform: 'darwin', at: hours(ago), step, ...fields});
  await send(e, [setup('done', 50, 'ai'), setup('done', 49, 'cv'), setup('done', 2, 'done'), setup('new1', 3, 'ai'), setup('new1', 2, 'cv'), setup('look', 90, 'welcome'),
    setup('left', 30, 'welcome'), setup('left', 25, 'ai'), setup('left', 24.5, 'cv'), setup('told', 40, 'ai'), setup('told', 39, 'stopped', {where: 'ai', reason: 'time', said: 'secret words'}),
    setup('peek', 40, 'ai'), setup('peek', 39, 'stopped', {where: 'ai', reason: 'looking'}), setup('old1', 40, 'draft'), setup('old1', 39, 'extras')]);
  const list = await attempts(e.STATS, FROM, now), of = who => { const {outcome, step, reason} = list.find(item => item.install === `install-${who}`) || {}; return [outcome, step, reason]; };
  assert.deepEqual(['done', 'old1', 'new1', 'left', 'told', 'peek', 'look'].map(of), [['ok', 'cv', null], ['abandoned', 'extras', 'not-finished'], [null, 'cv', null], ['abandoned', 'cv', 'not-finished'], ['abandoned', 'ai', 'time'], ['cancelled', 'ai', 'looking'], [undefined, undefined, undefined]]);
  assert.equal(list.find(item => item.install === 'install-left').at, hours(1), 'it counts as not finished 24 hours after it started');
  const [row] = summarize(list);
  assert.deepEqual([row.flow, row.started, row.rate, row.open], ['setup', 6, 1 / 4, 1]);
  assert.ok(!JSON.stringify(list).includes('secret'));
});

test('the application kit, Gmail check and Chrome extension reports are stored with their step and reason', () => {
  for (const [id, step, reason] of [['kit', 'draft', 'stopped'], ['mail', 'read', 'google-expired'], ['extension', 'connect', 'no-answer']]) {
    const stored = clean(flow('aaaa1111', 'end', {flow: id, route: 'you', outcome: 'failed', step, reason}));
    assert.deepEqual([stored.flow, stored.step, stored.reason], [id, step, reason]);
  }
});

test('a tailoring that could not read the CV keeps its own step', () => {
  const stored = clean(flow('aaaa1111', 'end', {flow: 'tailor', route: 'you', outcome: 'failed', step: 'cv', reason: 'limit'}));
  assert.deepEqual([stored.step, stored.reason], ['cv', 'limit']);
});

test('a batch Apply report is stored with its step and reason', () => {
  const {flow: id, step, reason} = clean(flow('aaaa1111', 'end', {flow: 'batch', route: 'fill', outcome: 'failed', step: 'prepare', reason: 'not-prepared'}));
  assert.deepEqual([id, step, reason], ['batch', 'prepare', 'not-prepared']);
});

test('two installs that drew the same attempt id are two attempts', async () => {
  const e = env();
  await send(e, [flow('aaaa1111', 'start')]);
  await send(e, [flow('aaaa1111', 'start', {install: 'install-bbbb'})]);
  assert.equal((await attempts(e.STATS, FROM)).length, 2);
});

test('the owner\'s page shows a hung Connect Gmail with its step, and a flow is no row of Problems', async () => {
  const e = env(), at = new Date().toISOString();
  assert.ok(!(await page(e)).includes('Flow health'), 'no card before an app sends flows');
  await send(e, [flow('aaaa1111', 'start', {at}), flow('aaaa1111', 'end', {at, outcome: 'abandoned', step: 'consent'})]);
  const html = await page(e);
  assert.match(html, /Flow health[\s\S]*Connect Gmail[\s\S]*consent: no-answer ×1/);
  assert.match(html, /No problems reported/);
});

// Why (18 Dec 2026, coordinator 27, after the app counts a filled form handed to the person as a hand-off, jobadabra #4859): a hand-off no longer opens an alert, so a rise in
// one reason must still show. The card lists where hand-offs ended, as it lists where failures stopped.
test('hand-offs are counted by where they ended, apart from failures, and the owner\'s page shows them', async () => {
  const e = env(), at = new Date().toISOString(), bg = (attempt, act, fields = {}) => ({...flow(attempt, act, fields), flow: 'background', at});
  await send(e, [bg('aaaa1111', 'start'), bg('aaaa1111', 'end', {outcome: 'handoff', step: 'fill', reason: 'incomplete-or-uncertain'}),
    bg('bbbb2222', 'start'), bg('bbbb2222', 'end', {outcome: 'handoff', step: 'fill', reason: 'incomplete-or-uncertain'}),
    bg('cccc3333', 'start'), bg('cccc3333', 'end', {outcome: 'handoff', step: 'fill', reason: 'captcha-runtime'}),
    bg('dddd4444', 'start'), bg('dddd4444', 'end', {outcome: 'failed', step: 'queue', reason: 'no-form'})]);
  const [row] = summarize(await attempts(e.STATS, FROM));
  assert.deepEqual(row.handed, [{at: 'fill: incomplete-or-uncertain', n: 2, versions: ['0.9.49']}, {at: 'fill: captcha-runtime', n: 1, versions: ['0.9.49']}]);
  assert.deepEqual([row.ok, row.handoff, row.failed, row.rate], [2, 1, 1, 2 / 3], 'a background form filled up to the person\'s questions worked (owner, 21 Dec 2026); a bot check is their turn');
  assert.deepEqual(row.stops, [{at: 'queue: no-form', n: 1, versions: ['0.9.49']}], 'a hand-off is never a stop');
  assert.match(await page(e), /Handed over at[\s\S]*fill: incomplete-or-uncertain ×2/);
});

// Why (21 Dec 2026, owner: "detect all bugs/failures/problems/errors on every installation and act on them before user stop using the app"): a Continue took 26 s and a batch 97 s, and only that computer knew.
test('Continue and the first form of a batch are kept with their seconds and their store, and an empty restart that lost answers alerts at once in plain words', async () => {
  const e = env(), at = '2026-12-21T10:00:00Z';
  await send(e, [flow('aaaa1111', 'start', {flow: 'continue', route: 'notion', at}), flow('aaaa1111', 'end', {flow: 'continue', route: 'notion', outcome: 'ok', reason: 'kept', step: 'open', seconds: 12, at}),
    flow('bbbb2222', 'end', {flow: 'batch-open', route: 'sqlite', outcome: 'ok', reason: 'ready', step: 'open', seconds: 25, at}), flow('cccc3333', 'end', {flow: 'continue', route: 'notion', outcome: 'failed', reason: 'answers-lost', step: 'press', seconds: 3, at})]);
  const list = await attempts(e.STATS, FROM);
  assert.deepEqual(list.map(({flow: id, route, outcome, reason, seconds}) => [id, route, outcome, reason, seconds]), [['continue', 'notion', 'ok', 'kept', 12], ['batch-open', 'sqlite', 'ok', 'ready', 25], ['continue', 'notion', 'failed', 'answers-lost', 3]]);
  const [event] = judge(list, Date.parse(at) + 60_000, {}).events;
  assert.deepEqual([event.kind, event.flow, event.stops[0][0]], ['down', 'continue', 'press: answers-lost']);
  assert.equal(stopWords('press: answers-lost'), 'the form started empty although it had answers (press: answers-lost)');
});

test('a Cancel and a Dismiss that did not go through alert with their reason in plain words', async () => {
  const e = env(), at = '2026-12-21T10:00:00Z';
  await send(e, [flow('aaaa1111', 'end', {flow: 'cancel', outcome: 'failed', step: 'close', reason: 'form-not-closed', seconds: 9, at}), flow('bbbb2222', 'end', {flow: 'dismiss', outcome: 'failed', step: 'store', reason: 'store-refused', seconds: 4, at})]);
  const {events} = judge(await attempts(e.STATS, FROM), Date.parse(at) + 60_000, {});
  assert.deepEqual(events.map(event => [event.flow, stopWords(event.stops[0][0])]).sort(), [['cancel', 'the open form was not closed (close: form-not-closed)'], ['dismiss', 'the change was not saved (store: store-refused)']]);
});

// Why (21 Dec 2026, owner: "we should do all the things (even solving a captcha) within app"): nobody knew whether a site accepts a check solved in the app's own browser.
test('a check solved in the app is kept as filling went on or as asked again, and asked again alerts in plain words', async () => {
  const e = env(), at = '2026-12-21T10:00:00Z';
  await send(e, [flow('aaaa1111', 'end', {flow: 'check', outcome: 'ok', step: 'fill', seconds: 8, at}), flow('bbbb2222', 'end', {flow: 'check', outcome: 'failed', step: 'solved', reason: 'check-again', seconds: 5, at})]);
  const list = await attempts(e.STATS, FROM);
  assert.deepEqual(list.map(({flow: id, outcome, step, reason}) => [id, outcome, step, reason ?? null]), [['check', 'ok', 'fill', null], ['check', 'failed', 'solved', 'check-again']]);
  const [event] = judge(list, Date.parse(at) + 60_000, {}).events;
  assert.deepEqual([event.flow, stopWords(event.stops[0][0])], ['check', 'the site asked for its check again after the person solved it (solved: check-again)']);
});

test('update and answer are kept with their steps, and their reasons have plain words', () => {
  for (const [id, step, reason, words] of [['update', 'download', 'no-space', 'the disk is full'], ['answer', 'save', 'failed', 'it stopped with an error']]) {
    const end = flow('aaaa1111', 'end', {flow: id, outcome: 'failed', step, reason});
    assert.deepEqual(clean(end), end);
    assert.equal(stopWords(`${step}: ${reason}`), `${words} (${step}: ${reason})`);
  }
});

test('the steps of an attempt are kept on its end only: ten pairs of a listed step and whole seconds', () => {
  const end = flow('aaaa1111', 'end', {outcome: 'failed', step: 'link', trail: [['prepare', 0], ['alex@example.com', 4], ['link', 1.5], 'link', ['link', 9]]});
  assert.deepEqual(clean(end).trail, [['prepare', 0], ['other', 4], ['link', 9]]);
  assert.equal(clean({...end, trail: Array.from({length: 30}, () => ['link', 1])}).trail.length, 10);
  for (const trail of [undefined, 'link', [], [{}]]) assert.equal('trail' in clean({...end, trail}), false);
  assert.equal('trail' in clean({...end, act: 'start'}), false);
});

// Why: a flow id or a step the site does not list is dropped in silence, so each connection the app counts is named here.
test('every connection the app counts is accepted with its step', () => {
  const sent = {'linkedin-jobs': ['sign-in', 'save'], notion: ['connect'], telegram: ['press-start'], cloud: ['set-up'], 'tg-cloud': ['set-up']};
  for (const [id, steps] of Object.entries(sent)) for (const step of steps) {
    const kept = clean(flow('aaaa1111', 'end', {flow: id, outcome: 'failed', step, reason: 'timeout'}));
    assert.deepEqual([kept?.flow, kept?.step], [id, step], `${id} ${step}`);
  }
});
