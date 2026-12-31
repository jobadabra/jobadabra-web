// Guard: safety, money, privacy — without it a mistake in the list of test installs could open scheduled runs to everyone, a test could reach a real employer, press twice unseen, or cost more than the owner allowed.
// The first real test (shared/ready-test.js, api/ready-form.js): READY_CLOUD and READY_AUTO stay off for all of it. Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {mailAllowed} from '../../../../shared/mail.js';
import {formTag, TEST_MAIL, isCatchingForm, testInstalls} from '../../../../shared/ready-test.js';
import {ready, readyToken} from '../../../../api/ready.js';
import {sweepKept} from '../../../../api/ready-erase.js';
import {tick} from '../../../../api/ready-tick.js';

const root = new URL('../../../../', import.meta.url);
const ME = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555', SITE = 'https://www.jobadabra.top';
const now = new Date('2026-12-14T06:00:00Z'), RUN = '2026-12-14T08:00';
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0021_ai_cost.sql', '0043_ai_cost_provider.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0090_ready_fill_at.sql', '0091_ready_ai_stopped.sql', '0097_ready_line.sql', '0098_ready_turn.sql', '0142_ready_mailed.sql',
    '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0186_ready_locks.sql', '0193_ready_employer.sql']) db.exec(readFileSync(new URL(`db/migrations/${file}`, root), 'utf8'));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who)); CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS install_credit (install TEXT PRIMARY KEY, credit_micro INTEGER NOT NULL DEFAULT 0, credit_added_micro INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text), batch: async list => { for (const item of list) await item.run(); }};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => new Uint8Array(m.get(k)).buffer} : null),
  delete: async k => { for (const one of [k].flat()) m.delete(one); }, list: async ({prefix}) => ({objects: [...m.keys()].filter(k => k.startsWith(prefix)).map(key => ({key, uploaded: now}))})}; };
const keyOf = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
const call = async (e, method, path, body, {install = ME, headers} = {}) => {
  const response = await ready(new Request(`${SITE}/api/ready/${path}`, {method, headers: headers || await keyOf(install), body: body === undefined ? undefined : JSON.stringify(body)}), e, now);
  return {status: response.status, ...(await response.json().catch(() => ({})))};
};
/** Both installs are Pro with credit and said yes; both switches are off, as after the merge. */
function site(list, extra = {}) {
  const queue = [], kv = new Map();
  const e = {STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', READY_KEK: 'kek-for-tests', READY_TO_SEND: 'on', READY_UNNAMED: 'on', READY_OWNER: 'owner-install-1', READY_CLOUD: 'off', PRO_PLAN: 'promo', HOSTED_ALWAYS_ON: 'on', READY_TEST_INSTALLS: list, queue,
    WAITLIST: {get: async key => kv.get(key) ?? null, put: async (key, value) => { kv.set(key, value); }, delete: async key => { kv.delete(key); }}, READY_QUEUE: {send: async message => { queue.push(message); }}, READY_RUNNER: {fetch: async () => new Response('{}')}, ...extra};
  for (const install of [ME, OTHER]) {
    e.STATS.db.prepare('INSERT INTO install_credit VALUES (?, 5000000, 5000000, ?)').run(install, 'x');
    e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, '2026-12-13T09:00:00Z');
  }
  return e;
}
const TAG = await formTag(ME);
const job = (id = 'j1', url = `${SITE}/api/ready/form/${id}-${TAG}`) => ({id, url, title: 'Office Assistant', company: 'Practice Co', kit: {eligible: true}, letter: '', cv: 'JVBERi0='});
const fill = (jobs = [job()], run = RUN) => ({night: run.slice(0, 10), run, contact: {name: 'Alex Example'}, jobs});
const item = one => ({...one, stage: 'Kit ready', item: {job: one.id, url: one.url, session: 's1', state: 'cloud', manualOverride: false, mode: 'auto', chosenAt: '2026-12-01T10:00:00.000Z', autoConfirmedAt: '2026-12-13T20:00:00.000Z', queuedAt: Date.parse('2026-12-13T20:01:00Z'), waitMin: 0}});
const auto = (jobs = [job()], run = RUN) => { const body = {...fill(jobs.map(item), run || RUN), task: 'auto'}; if (!run) delete body.run; return body; };
const stored = e => e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_batches').get().n;

test('the list: exact install ids only; empty, unreadable, too long or one bad entry names nobody', () => {
  assert.deepEqual(testInstalls(`${ME}, ${OTHER}`), [ME, OTHER]);
  for (const bad of [undefined, null, '', ' ', 'on', '*', 'closed', `${ME},`, `${ME},*`, `${ME};${OTHER}`, `["${ME}"]`, ME.slice(0, -1), ME.replace(/1/g, 'A'), [ME], {0: ME}, Array(4).fill(ME).join(',')]) assert.deepEqual(testInstalls(bad), [], String(bad));
});

test('only the named install gets in, at every door; without a good list the doors are closed for everyone', async () => {
  const doors = async (e, install) => {
    const open = (await call(e, 'GET', 'consent', undefined, {install})).open, agree = (await call(e, 'PUT', 'consent', {version: 1}, {install})).status;
    const before = stored(e), answers = [];
    // Full automation's own hand-over (no run), then both scheduled tasks, then a large body, refused from its headers alone
    for (const body of [auto([job()], ''), auto([job('j2')]), fill([job('j3')])]) answers.push((await call(e, 'POST', 'batch', body, {install})).status);
    const large = await call(e, 'POST', 'batch', fill([job('j3')]), {install, headers: {...await keyOf(install), 'content-length': '900000'}});
    return {open, agree, answers, large: large.status, caught: (await call(e, 'GET', 'caught', undefined, {install})).status, kept: stored(e) - before};
  };
  const shut = {open: false, agree: 404, answers: [404, 404, 401], large: 404, caught: 404, kept: 0};
  const e = site(ME);
  assert.deepEqual(await doors(e, OTHER), shut, 'not on the list');
  assert.deepEqual(await doors(e, ME), {open: true, agree: 200, answers: [200, 200, 200], large: 200, caught: 200, kept: 3});
  for (const list of [undefined, '', 'on', `${ME},x`]) assert.deepEqual(await doors(site(list), ME), shut, `list ${list}`);
});

test('taken off the list: a run already queued does not start, and a run already going presses nothing', async () => {
  const e = site(ME);
  const {batch} = await call(e, 'POST', 'batch', auto()), later = await call(e, 'POST', 'batch', auto([job('j2')], '2026-12-14T09:00'));
  e.STATS.db.prepare("UPDATE ready_batches SET state = 'running', expires_at = '2026-12-14T11:00:00Z' WHERE id = ?").run(batch);
  e.READY_TEST_INSTALLS = OTHER;
  assert.equal((await tick(e, now)).started, 0);
  assert.equal(e.STATS.db.prepare('SELECT state FROM ready_batches WHERE id = ?').get(later.batch).state, 'queued');
  const night = {headers: {authorization: `Bearer ${await readyToken(e, batch)}`}};
  assert.deepEqual([(await call(e, 'POST', 'reserve', {job: 'j1'}, night)).status, e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n], [404, 0]);
  e.READY_TEST_INSTALLS = ME;
  assert.equal((await call(e, 'POST', 'reserve', {job: 'j1'}, night)).status, 200);
  assert.equal((await call(e, 'POST', 'reserve', {job: 'j1'}, night)).status, 409, 'one press, whatever asks again');
});

test('staging\'s clock (TICK_ONLY) starts a named install\'s runs only, also when the feature is on for everyone', async () => {
  const e = site(ME, {READY_CLOUD: 'on', TICK_ONLY: 'ready'});
  const mine = await call(e, 'POST', 'batch', fill()), theirs = await call(e, 'POST', 'batch', fill([job('j9', 'https://boards.example.com/9')]), {install: OTHER});
  assert.deepEqual([mine.status, theirs.status], [200, 200]);
  await tick(e, now);
  assert.deepEqual(e.queue.map(message => message.batch), [mine.batch]);
});

test('a test install sends our own form only, also when the feature is on for everyone', async () => {
  const others = ['https://boards.example.com/jobs/1', `${SITE}.evil.example/api/ready/form/j1-${TAG}`, `${SITE}/api/ready/form/j1-${TAG}?to=x`, `${SITE}/api/ready/form/../batch`, `${SITE}/jobs/1`, `https://x@www.jobadabra.top/api/ready/form/j1-${TAG}`, `https://www-staging.jobpilotto.workers.dev/api/ready/form/j1-${TAG}`, `${SITE}:8443/api/ready/form/j1-${TAG}`,
    `${SITE}/api/ready/form/j1`, `${SITE}/api/ready/form/j1-${await formTag(OTHER)}`];
  for (const extra of [{}, {READY_CLOUD: 'on', READY_AUTO: 'on'}]) {
    const e = site(ME, extra);
    for (const url of others) for (const body of [fill([job('j1', url)]), auto([job('j1', url)]), auto([job('j1', url)], ''), fill([job('j0'), job('j1', url)])]) assert.deepEqual([(await call(e, 'POST', 'batch', body)).code, stored(e)], ['test-form', 0], url);
    assert.equal((await call(e, 'POST', 'batch', {night: '2026-12-14', task: 'readiness', jobs: [{id: 'j1', url: others[0]}]})).code, 'test-form');
  }
  const staging = {READY_SITE: 'https://www-staging.jobpilotto.workers.dev'};
  assert.ok(isCatchingForm(staging, `https://www-staging.jobpilotto.workers.dev/api/ready/form/j1-${TAG}`));
  assert.ok(!isCatchingForm(staging, `${SITE}/api/ready/form/j1-${TAG}`), 'staging never sends to the real site');
});

test('the money: what ran and what may still run stay within the limit; the same run asked again is still answered', async () => {
  const e = site(ME);
  const first = await call(e, 'POST', 'batch', fill());
  const spent = usd => e.STATS.db.prepare("UPDATE ready_batches SET cost_micro = ?, state = 'finished' WHERE id = ?").run(usd * 1e6, first.batch);
  spent(3.01);
  assert.equal((await call(e, 'POST', 'batch', fill([job('j2')], '2026-12-14T09:00'))).code, 'test-money', '3.01 + a run of up to 1 could pass 4');
  assert.deepEqual([(await call(e, 'POST', 'batch', fill())).already, stored(e)], [true, 1]);
  spent(2);
  assert.equal((await call(e, 'POST', 'batch', fill([job('j2')], '2026-12-14T09:00'))).status, 200);
  assert.equal((await call(e, 'POST', 'batch', fill([job('j3')], '2026-12-14T10:00'))).status, 200, 'the one still open counts as 1: 2 + 1 + 1');
  assert.equal((await call(e, 'POST', 'batch', fill([job('j4')], '2026-12-14T11:00'))).code, 'test-money');
  const money = await call(e, 'GET', 'caught');
  assert.deepEqual([money.costUsd, money.stillOpenUsd, money.maxUsd], [2, 2, 4]);
  assert.equal((await call(site(ME, {READY_TEST_MAX_USD: '0.5'}), 'POST', 'batch', fill())).code, 'test-money', 'the limit can be lowered');
  assert.equal((await call(site(ME, {READY_TEST_MAX_USD: '50'}), 'GET', 'caught')).maxUsd, 4, 'and never raised');
});

// Owner, 21 Dec 2026: "Build it..", a trial of at most $5. A held server costs money while nobody touches it and reports nothing, so its whole day is counted when the run is taken.
test('a held form: only a named test install\'s scheduled fill, only while READY_HOLD is on; its server is not closed at the end, and its day is counted before it is spent', async () => {
  const finished = async (list, extra) => {
    const closed = [], e = site(list, {READY_CLOUD: 'on', ...extra, READY_RUNNER: {fetch: async request => { closed.push(new URL(request.url).pathname); return new Response('{"ok":true,"form":null}'); }}});
    const made = await call(e, 'POST', 'batch', fill([list ? job() : {...job(), url: 'https://jobs.example.test/1'}]));
    await tick(e, now);
    const bearer = {authorization: `Bearer ${await readyToken(e, made.batch)}`};
    await call(e, 'POST', 'result', {job: 'j1', state: 'prepared', filled: 5, left: 0, ms: 1000, costMicro: 12}, {headers: bearer});
    return {e, closed, hold: e.queue[0].hold};
  };
  const held = await finished(ME, {READY_HOLD: 'on'});
  assert.deepEqual([held.hold, held.closed], [true, []]);
  assert.equal((await call(held.e, 'GET', 'hold')).status, 200, 'the test install reads its form\'s record');
  assert.deepEqual([(await call(held.e, 'GET', 'hold', undefined, {install: OTHER})).status, (await call(held.e, 'GET', 'hold', undefined, {headers: {}})).status], [404, 404], 'nobody else does');
  await call(held.e, 'DELETE', 'data');
  assert.deepEqual(held.closed.slice(-1), ['/close'], '"Delete everything" ends the hold too');
  for (const [list, extra] of [[ME, {}], [ME, {READY_HOLD: 'off'}], ['', {READY_HOLD: 'on'}]]) {
    const other = await finished(list, extra);
    assert.deepEqual([other.hold, other.closed], [undefined, ['/close']], `list "${list && 'named'}" ${JSON.stringify(extra)}: closed as before`);
  }
  const money = site(ME, {READY_HOLD: 'on'});
  let taken = 0;
  for (const hour of ['08', '09', '10', '11']) if ((await call(money, 'POST', 'batch', fill([job(`j${hour}`)], `2026-12-14T${hour}:00`))).status === 200) { taken++; money.STATS.db.prepare("UPDATE ready_batches SET state = 'finished', held = 2").run(); }
  assert.equal(taken, 2, 'two whole days of holding, then the money limit: never past the $5');
  // Codex on jobadabra-web #783: a read reserved a held day it can never use, and was refused with money left.
  assert.equal((await call(money, 'POST', 'batch', {task: 'readiness', night: '2026-12-14', jobs: [{id: 'j1', url: job().url}]})).status, 200);
});

test('the form counts every Submit and keeps no value; closed while nobody is named', async () => {
  const e = site(ME), at = `${SITE}/api/ready/form/j1-${TAG}`;
  const page = await ready(new Request(at), e, now), html = await page.text();
  assert.ok(page.status === 200 && /<form [^>]*method="post"/.test(html) && /type="submit"/.test(html));
  const press = async () => {
    const form = new FormData(); form.set('first_name', 'Alexandra'); form.set('resume', new File(['%PDF-'], 'cv.pdf'));
    const sent = new Request(at, {method: 'POST', body: form}), bytes = await sent.arrayBuffer();
    return ready(new Request(at, {method: 'POST', headers: {'content-type': sent.headers.get('content-type'), 'content-length': String(bytes.byteLength)}, body: bytes}), e, now);
  };
  assert.match(await (await press()).text(), /your application has been received/);
  await press();
  const seen = await call(e, 'GET', 'caught');
  assert.deepEqual([seen.presses, seen.jobs[`j1-${TAG}`].length, seen.jobs[`j1-${TAG}`][0].fields], [2, 2, {first_name: 9, resume: 5}], 'two presses are two');
  assert.ok(![...e.HOSTED_STATE.m.values()].some(value => new TextDecoder().decode(value).includes('Alexandra')));
  assert.equal(await sweepKept(e, new Date(now.getTime() + 25 * 3600000)), 2, 'gone after a day at the latest');
  await press();
  assert.equal((await call(e, 'DELETE', 'caught')).deleted, 1);
  for (const list of ['', 'on', OTHER]) assert.equal((await ready(new Request(at), site(list), now)).status, 404);
  for (const stranger of ['j1', `j1-${await formTag(OTHER)}`, `j1-${TAG}x`]) assert.equal((await ready(new Request(`${SITE}/api/ready/form/${stranger}`, {method: 'POST', body: 'a=1', headers: {'content-length': '3'}}), e, now)).status, 404, stranger);
  for (const headers of [{}, {'content-length': ''}, {'content-length': '99999999'}, {'content-length': 'x'}]) assert.equal((await ready(new Request(at, {method: 'POST', body: 'a=1', headers}), e, now)).status, 413, 'no length or too long: not read');
  assert.equal((await call(e, 'GET', 'caught')).presses, 0, 'and none of these is a press');
});

test('no door forgets to say whose: the switches are read in api/ready-consent.js only, each with the install', () => {
  for (const file of readdirSync(new URL('api/', root)).filter(name => name.endsWith('.js'))) {
    const text = readFileSync(new URL(`api/${file}`, root), 'utf8');
    assert.doesNotMatch(text, /\b(cloudOn|autoOn)\(env\)/, `${file}: asks without an install`);
    assert.equal((text.match(/env\.READY_(CLOUD|AUTO)\b/g) || []).length, file === 'ready-consent.js' ? 2 : 0, `${file}: ask cloudOn(env, install) or autoOn(env, install)`);
  }
});

test('the made-up person is never mailed', async () => assert.deepEqual(await mailAllowed({}, TEST_MAIL), {ok: false, reason: 'bad_address'}));
