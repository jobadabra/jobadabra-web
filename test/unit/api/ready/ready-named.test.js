// Guard: safety, privacy — without it a consent, a lock or quit, a schedule or a switch could send applications from our servers that the owner never named.
// api/ready-named.js: only jobs the owner names one at a time run on our servers. Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {ready} from '../../../../api/ready.js';
import {reserve} from '../../../../api/ready-auto.js';
import {openRuns} from '../../../../api/ready-named.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0021_ai_cost.sql', '0043_ai_cost_provider.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0090_ready_fill_at.sql', '0091_ready_ai_stopped.sql',
    '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0186_ready_locks.sql', '0193_ready_employer.sql', '0133_notify.sql', '0162_notify_text.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS install_credit (install TEXT PRIMARY KEY, credit_micro INTEGER NOT NULL DEFAULT 0, credit_added_micro INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text), batch: async list => { for (const item of list) await item.run(); }};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k).buffer.slice(m.get(k).byteOffset, m.get(k).byteOffset + m.get(k).byteLength)} : null),
  delete: async k => { for (const one of [k].flat()) m.delete(one); }, list: async () => ({objects: []})}; };
const now = new Date('2026-12-14T06:00:00Z'), OWNER = '11111111-2222-3333-4444-555555555555', OTHER = 'member-1';
const keyOf = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
const call = async (e, method, path, body, install = OWNER) => ready(new Request(`https://x/api/ready/${path}`, {method, headers: await keyOf(install), body: body === undefined ? undefined : JSON.stringify(body)}), e, now);
const answer = async (...args) => { const response = await call(...args); return {status: response.status, ...(await response.json())}; };

// Every switch open and both installs Pro with a yes and credit: only the lock stands between them and our servers.
function site(extra = {}) {
  const e = {STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', READY_KEK: 'kek-for-tests', READY_TO_SEND: 'on', READY_OWNER: OWNER, READY_OWNER_SECRET: 'owner-secret', READY_CLOUD: 'on', READY_AUTO: 'on', PRO_PLAN: 'promo',
    WAITLIST: {get: async () => null, put: async () => {}, delete: async () => {}}, READY_QUEUE: {send: async () => {}}, ...extra};
  for (const install of [OWNER, OTHER]) {
    e.STATS.db.prepare('INSERT INTO install_credit VALUES (?, 5000000, 5000000, ?)').run(install, 'x');
    e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, '2026-12-13T09:00:00Z');
  }
  return e;
}
const formOf = n => ({id: `j${n}`, url: `https://boards.example.com/acme/jobs/${n}`, title: 'Nurse', company: 'Acme', kit: {answers: {}}, letter: 'x', cv: 'JVBERi0='});
const fill = (run, ...ns) => ({night: run.slice(0, 10), run, contact: {name: 'Alex Example'}, jobs: ns.map(formOf)});
const auto = (run, n) => ({...fill(run, n), task: 'auto', jobs: [{...formOf(n), stage: 'Kit ready', kit: {eligible: true}, item: {job: `j${n}`, url: formOf(n).url, session: `s${n}`, state: 'cloud', manualOverride: false, mode: 'auto',
  chosenAt: now.toISOString(), autoConfirmedAt: now.toISOString(), queuedAt: now.getTime(), waitMin: 0, allowIneligible: false}}]});
const MORNING = '2026-12-14T08:00', NOON = '2026-12-14T12:00';
const stored = e => e.HOSTED_STATE.m.size + e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_batches').get().n;
const running = (e, id) => { e.STATS.db.prepare("UPDATE ready_batches SET state = 'running' WHERE id = ?").run(id); return {...e.STATS.db.prepare('SELECT * FROM ready_batches WHERE id = ?').get(id)}; };

test('the lock is on unless the switch says exactly "on"', () => {
  assert.deepEqual([undefined, '', 'off', 'ON', 'yes', 'on'].map(READY_UNNAMED => openRuns({READY_UNNAMED})), [false, false, false, false, false, true]);
});

test('no door takes a job nobody named: the hand-over of a schedule, Full automation items, for the owner or anyone', async () => {
  const e = site(), queue = auto(MORNING, 3); delete queue.run;
  for (const install of [OWNER, OTHER]) for (const body of [fill(MORNING, 1), auto(MORNING, 2), queue]) {
    const got = await answer(e, 'POST', 'batch', body, install);
    assert.deepEqual([got.status, got.code], [403, 'named-only'], `${install} ${body.task || 'fill'} ${body.run || 'no run'}`);
  }
  assert.equal(stored(e), 0);
});

test('a named run is the owner\'s, one job, with a run name', async () => {
  const e = site();
  assert.equal((await answer(e, 'POST', 'batch', {...fill(MORNING, 1), named: true}, OTHER)).code, 'named-only');
  assert.equal((await answer(e, 'POST', 'batch', {...fill(MORNING, 1, 2), named: true})).code, 'named-one');
  const bare = {...auto(MORNING, 1), named: true}; delete bare.run;
  assert.equal((await answer(e, 'POST', 'batch', bare)).code, 'named-one');
  assert.equal(stored(e), 0);
});

test('sending opens only after one fill-only run filled a form; a fill-only run can never press', async () => {
  const e = site();
  assert.equal((await answer(e, 'POST', 'batch', {...auto(MORNING, 1), named: true})).code, 'fill-first');
  const run = await answer(e, 'POST', 'batch', {...fill(MORNING, 2), named: true});
  assert.equal(run.status, 200);
  assert.equal((await reserve(e, running(e, run.batch), {job: 'j2'}, now)).status, 400, 'no press is reserved in a fill run');
  assert.equal((await answer(e, 'GET', 'consent')).filled, false);
  e.STATS.db.prepare("UPDATE ready_jobs SET state = 'prepared' WHERE batch = ?").run(run.batch);
  const consent = await answer(e, 'GET', 'consent');
  assert.deepEqual([consent.only, consent.one, consent.filled], [true, true, true]);
  assert.equal((await answer(e, 'POST', 'batch', {...auto(NOON, 3), named: true})).status, 200);
});

test('a run stored before the lock does not press while it holds', async () => {
  const e = site({READY_UNNAMED: 'on'}), queue = auto(MORNING, 1); delete queue.run;
  const run = await answer(e, 'POST', 'batch', queue);
  assert.equal(run.status, 200);
  const row = running(e, run.batch);
  e.READY_UNNAMED = 'off';
  assert.equal((await reserve(e, row, {job: 'j1'}, now)).status, 404);
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 0);
});

test('the owner\'s automatic plain night is stopped too', async () => {
  const e = site(), night = fill(MORNING, 1); delete night.run;
  const got = await ready(new Request('https://x/api/ready/batch', {method: 'POST', headers: {...await keyOf(OWNER), 'x-ready-owner': 'owner-secret'}, body: JSON.stringify(night)}), e, now);
  assert.deepEqual([got.status, (await got.json()).code], [403, 'named-only']);
  assert.equal(stored(e), 0);
});

test('with the lock open the named rules apply to nobody', async () => {
  const e = site({READY_UNNAMED: 'on'});
  assert.notEqual((await answer(e, 'POST', 'batch', {...fill(MORNING, 1), named: true}, OTHER)).code, 'named-only');
});

test('a job its person names starts at once, not at the next 5-minute look; one set for later waits, and a queue that refuses leaves it to that look', async () => {
  const sent = [], e = site({READY_QUEUE: {send: async message => { sent.push(message.task); }}}), state = run => e.STATS.db.prepare('SELECT state FROM ready_batches WHERE run = ?').get(run).state;
  assert.equal((await answer(e, 'POST', 'batch', {...fill(MORNING, 1), named: true, fillAt: now.toISOString()})).status, 200);
  assert.deepEqual([sent, state(MORNING)], [['fill'], 'running']);
  assert.equal((await answer(e, 'POST', 'batch', {...fill(NOON, 2), named: true, fillAt: '2026-12-14T12:00:00Z'})).status, 200);
  assert.deepEqual([sent.length, state(NOON)], [1, 'queued']);
  e.READY_QUEUE = {send: async () => { throw new Error('busy'); }};
  assert.equal((await answer(e, 'POST', 'batch', {...fill('2026-12-14T13:00', 3), named: true})).status, 200, 'taken all the same');
  assert.equal(state('2026-12-14T13:00'), 'queued');
});
