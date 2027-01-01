// Hosted Always on, the data at rest (api/hosted-state.js): encrypted in R2 per account, only a run token reaches state, the person exports and deletes, nothing readable is stored.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../shared/guard.js';
import {schedule, startRun} from '../../../shared/hosted.js';
import {EXPORT_PAUSED, config, own, state} from '../../../api/hosted-state.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0130_hosted_test_checks.sql', '0089_ready.sql', '0090_ready_fill_at.sql', '0091_ready_ai_stopped.sql', '0097_ready_line.sql', '0098_ready_turn.sql', '0142_ready_mailed.sql', '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0184_ready_held_press.sql', '0186_ready_locks.sql', '0193_ready_employer.sql', '0198_ready_gaps.sql', '0202_hosted_turned_on.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k).buffer.slice(m.get(k).byteOffset, m.get(k).byteOffset + m.get(k).byteLength)} : null),
  head: async k => (m.has(k) ? {} : null), delete: async k => { m.delete(k); },
  list: async ({prefix = ''} = {}) => ({objects: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(key => ({key})), truncated: false})}; };   // R2's list, one page
const env = () => ({STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', HOSTED_KEK: 'kek-for-tests', HOSTED_ALWAYS_ON: 'on'});
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const now = new Date('2026-10-16T10:00:00Z');
const req = (method, body, headers) => new Request('https://x/api/hosted/x', {method, headers, body});
async function setup() {
  const e = env();
  await schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': await keyOf('install-aaaa1')}, body: JSON.stringify({on: true, email: 'a@example.com'})}), e, now);
  const run = await startRun(e, e.STATS.db.prepare('SELECT * FROM hosted_schedules').get(), now);
  return {e, run, headers: {authorization: `Bearer ${run.token}`}, app: {'x-api-key': await keyOf('install-aaaa1')}};
}

test('state is encrypted in R2, round-trips for the open run, and needs the run token', async () => {
  const {e, headers} = await setup();
  assert.equal((await state(req('GET', undefined, headers), e, now)).status, 404);   // first run: none yet
  const bytes = new TextEncoder().encode('SQLite format 3 secret-profile-words');
  assert.equal((await state(req('PUT', bytes, headers), e, now)).status, 200);
  const stored = [...e.HOSTED_STATE.m.values()][0];
  assert.ok(!new TextDecoder().decode(stored).includes('secret-profile-words'));   // not readable at rest
  assert.deepEqual(new Uint8Array(await (await state(req('GET', undefined, headers), e, now)).arrayBuffer()), bytes);
  assert.equal((await state(req('GET', undefined, {authorization: 'Bearer HR1.x.y'}), e, now)).status, 401);
  assert.equal((await state(req('GET', undefined, headers), e, new Date(now.getTime() + 31 * 60000))).status, 401);   // expired
  assert.equal((await state(req('GET', undefined, headers), {...e, HOSTED_ALWAYS_ON: 'off'}, now)).status, 404);
});

test('another account cannot read it: the key is per account', async () => {
  const {e, headers} = await setup();
  await state(req('PUT', new TextEncoder().encode('mine'), headers), e, now);
  const [key, value] = [...e.HOSTED_STATE.m.entries()][0];
  const other = {...e, HOSTED_STATE: r2()};
  other.HOSTED_STATE.m.set(key.replace(/hosted\/[^/]+\//, 'hosted/acc_other/'), value);
  await assert.rejects(async () => { const { open } = await import('../../../api/hosted-state.js'); await open(e, 'acc_other', value); });
});

test('the app pushes its config with its install key; the container reads it with the run token', async () => {
  const {e, headers, app} = await setup();
  assert.equal((await config(req('PUT', JSON.stringify({search: {role_keywords: ['sre']}, profile: 'P', cv: 'C'}), app), e, now)).status, 200);
  assert.equal((await config(req('PUT', 'x', app), e, now)).status, 400);
  assert.equal((await config(req('PUT', '{}', {'x-api-key': 'JPF1.nobody1.bad'}), e, now)).status, 401);
  const read = await (await config(req('GET', undefined, headers), e, now)).json();
  // Why (5 Nov 2026, Gitar on #407): the privacy page says the CV is not sent to our servers; a cv the request carries anyway is never stored.
  assert.deepEqual(read, {search: {role_keywords: ['sre']}, profile: 'P'});
  assert.equal((await config(req('GET', undefined, app), e, now)).status, 401);   // the install key does not read it back through this route
});

test('the old download only says a sentence; delete removes objects, schedule, runs and inbox and returns a receipt', async () => {
  const {e, headers, app} = await setup();
  await state(req('PUT', new TextEncoder().encode('db'), headers), e, now);
  await config(req('PUT', JSON.stringify({search: {}, profile: 'P'}), app), e, now);
  e.STATS.db.exec("INSERT INTO hosted_inbox (account, run, job, payload, at) SELECT account, 'r', 'j1', '{\"title\":\"T\"}', '2026-10-16' FROM hosted_schedules");
  const paused = await own(req('GET', undefined, app), e);
  assert.deepEqual([paused.status, await paused.json()], [503, {ok: false, code: 'paused', error: EXPORT_PAUSED}]);   // the app shows this sentence; deleting below stays open
  const open = await own(req('GET', undefined, app), {...e, HOSTED_EXPORT: 'on'});
  assert.deepEqual([open.status, (await open.json()).code], [403, 'update']);   // the file takes a mailed code now (hosted-export.test.js)
  const gone = await (await own(req('DELETE', undefined, app), e)).json();
  assert.deepEqual(gone.receipt, {objects: 2, inbox: 1, runs: 1, schedules: 1});
  assert.deepEqual([...e.HOSTED_STATE.m.keys()].map(k => k.split('/')[0]), ['hosted-deleted']);   // only that it was deleted (shared/hosted-owner.js)
  for (const table of ['hosted_schedules', 'hosted_runs', 'hosted_inbox']) assert.equal(e.STATS.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0);
  assert.equal((await own(req('GET', undefined, {'x-api-key': 'JPF1.nobody1.bad'}), e)).status, 401);
});

test('a missing read_at column (migration not applied yet) never stops the container reading its profile', async t => {
  t.mock.method(console, 'error', () => {});
  const {e, headers, app} = await setup();
  await config(req('PUT', JSON.stringify({search: {}, profile: 'P'}), app), e, now);
  e.STATS.db.exec('ALTER TABLE hosted_runs DROP COLUMN read_at');
  assert.equal((await config(req('GET', undefined, headers), e, now)).status, 200);
});

// A delete that reaches us late (the computer was offline) says how long ago it was asked: the person's later choice wins.
const removal = (app, age) => req('DELETE', age === undefined ? undefined : JSON.stringify({age}), app);
const turnOn = async (e, at, body = {on: true, email: 'a@example.com'}) => schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': await keyOf('install-aaaa1')}, body: JSON.stringify(body)}), e, at);
const after = minutes => new Date(now.getTime() + minutes * 60_000);
const schedules = e => e.STATS.db.prepare('SELECT COUNT(*) AS n FROM hosted_schedules').get().n;

test('Always on turned on after a delete was asked is left alone, and the answer says so', async () => {
  const {e, app} = await setup();
  await turnOn(e, after(60));   // turned on again, ten minutes after the delete was asked elsewhere
  const answer = await (await own(removal(app, 600), e, after(65))).json();
  assert.deepEqual([answer.ok, answer.everything, answer.kept], [true, false, ['alwaysOn']]);
  assert.equal(schedules(e), 1);
});

test('turned on before it was asked, an app that sends no age, or less than a second: deleted as asked', async () => {
  for (const age of [60, undefined, null, 0, 0.5]) {
    const {e, app} = await setup();
    const answer = await (await own(removal(app, age), e, after(65))).json();
    assert.deepEqual([answer.ok, answer.everything, answer.kept, schedules(e)], [true, true, undefined, 0], String(age));
  }
});

test("the app's own update of the hours is not the person turning it on; turning it on after \"off\" is", async () => {
  const hours = await setup();
  await turnOn(hours.e, after(60), {on: true, freqHours: 12});
  assert.equal((await (await own(removal(hours.app, 600), hours.e, after(65))).json()).everything, true);
  const again = await setup();
  await turnOn(again.e, after(30), {on: false});
  await turnOn(again.e, after(60), {on: true});
  assert.deepEqual((await (await own(removal(again.app, 600), again.e, after(65))).json()).kept, ['alwaysOn']);
});

test('an age that is no number of seconds deletes nothing; a huge one counts as very old, so what is newer stays', async () => {
  for (const age of [-600, '600', true]) {
    const {e, app} = await setup();
    assert.deepEqual([(await own(removal(app, age), e, after(65))).status, schedules(e)], [400, 1], String(age));
  }
  const {e, app} = await setup();
  assert.deepEqual((await (await own(removal(app, 1e12), e, after(65))).json()).kept, ['alwaysOn']);
});

// Why (1 Jan 2027, #937 review): keeping Always on kept every computer's application data too, also what was agreed to before the delete was asked.
test('with Always on kept, application data agreed to before the delete was asked still goes; a newer yes stays', async () => {
  for (const [agreed, withdrawn] of [[10, true], [60, false]]) {
    const {e, app} = await setup();
    await turnOn(e, after(60));
    e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run('install-aaaa1', after(agreed).toISOString());
    for (const [job, at] of [['old', after(1)], ['new', after(61)]]) e.STATS.db.prepare("INSERT INTO hosted_inbox (account, run, job, payload, at) SELECT account, 'r', ?, '{}', ? FROM hosted_schedules").run(job, at.toISOString());
    const answer = await (await own(removal(app, 600), e, after(65))).json();
    assert.deepEqual([answer.receipt.inbox, e.STATS.db.prepare('SELECT job FROM hosted_inbox').all().map(row => row.job)], [1, ['new']]);
    assert.deepEqual([answer.kept, !!e.STATS.db.prepare("SELECT withdrawn_at FROM ready_consents WHERE install = 'install-aaaa1'").get().withdrawn_at], [withdrawn ? ['alwaysOn'] : ['alwaysOn', 'applications'], withdrawn], `agreed at ${agreed}`);
  }
});

// Why (1 Jan 2027, #937 review): application data agreed to after the delete was asked stayed, and the answer still said everything was deleted.
test('application data agreed to after the delete was asked stays, and the answer does not say everything went', async () => {
  const {e, app} = await setup();
  e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run('install-aaaa1', after(60).toISOString());
  const answer = await (await own(removal(app, 600), e, after(65))).json();
  assert.deepEqual([answer.everything, answer.kept, answer.receipt.applications], [false, ['applications'], {objects: 0, jobs: 0}]);
});

test('the same on a computer with no account; an account that cannot be read is "later", never ok', async () => {
  const {e} = await setup(), other = {'x-api-key': await keyOf('install-bbbb1')};
  const consent = () => e.STATS.db.prepare("SELECT withdrawn_at FROM ready_consents WHERE install = 'install-bbbb1'").get().withdrawn_at;
  e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run('install-bbbb1', after(60).toISOString());
  const answer = await (await own(removal(other, 600), e, after(65))).json();
  assert.deepEqual([answer.ok, answer.everything, answer.kept, consent()], [true, false, ['applications'], null]);
  const unread = {...e, STATS: {...e.STATS, prepare: sql => { if (sql.includes('JOIN pro_accounts')) throw new Error('D1_ERROR: gone'); return e.STATS.prepare(sql); }}};
  const later = await own(removal(other, 600), unread, after(65));
  assert.deepEqual([later.status, (await later.json()).ok, consent()], [503, false, null]);
});

// Why (1 Jan 2027, #937 review): erasing an older yes also dropped the account's Telegram key, although what it serves was kept.
test('a late delete keeps the Telegram connection while Always on or a newer yes is kept', async () => {
  for (const [alwaysOn, agreed, kept] of [[true, [10], true], [false, [10, 60], true], [false, [10], false]]) {
    const {e, app} = await setup();
    if (alwaysOn) await turnOn(e, after(60));
    agreed.forEach((at, index) => {
      const install = index ? 'install-cccc1' : 'install-aaaa1';
      e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, after(at).toISOString());
      e.STATS.db.prepare('INSERT OR IGNORE INTO pro_devices (install, account, added_at, last_seen) SELECT ?, account, ?, ? FROM hosted_schedules').run(install, 'x', 'x');
    });
    const {account} = e.STATS.db.prepare('SELECT account FROM hosted_schedules').get();
    await e.HOSTED_STATE.put(`hosted/${account}/phone-telegram.json`, new Uint8Array([1]));
    await own(removal(app, 600), e, after(65));
    assert.equal([...e.HOSTED_STATE.m.keys()].some(key => key.includes('phone-telegram')), kept, `${alwaysOn} ${agreed}`);
  }
});
