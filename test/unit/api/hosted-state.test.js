// Hosted Always on, the data at rest (api/hosted-state.js): encrypted in R2 per account, only a run token reaches state, the person exports and deletes, nothing readable is stored.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../shared/guard.js';
import {schedule, startRun} from '../../../shared/hosted.js';
import {dropInstall} from '../../../shared/install-names.js';
import {link} from '../../../shared/pro.js';
import {EXPORT_PAUSED, config, own, state} from '../../../api/hosted-state.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0130_hosted_test_checks.sql', '0202_hosted_turned_on.sql']) db.exec(sql(file));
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

test('a 401 says whether this computer has no account or its key was not accepted', async () => {
  const {e} = await setup();
  const code = async key => (await (await own(req('DELETE', undefined, {'x-api-key': key}), e)).json()).code;
  assert.equal(await code(await keyOf('install-zzzz9')), 'no_account');
  assert.equal(await code('JPF1.install-aaaa1.bad'), 'key');
});

test('an age that is no number of seconds deletes nothing; a huge one counts as very old, so what is newer stays', async () => {
  for (const age of [-600, '600', true]) {
    const {e, app} = await setup();
    assert.deepEqual([(await own(removal(app, age), e, after(65))).status, schedules(e)], [400, 1], String(age));
  }
  const {e, app} = await setup();
  assert.deepEqual((await (await own(removal(app, 1e12), e, after(65))).json()).kept, ['alwaysOn']);
});

test('a computer taken off the account is never told "deleted", and the account\'s delete forgets the removal', async () => {
  const {e, app} = await setup();
  const account = e.STATS.db.prepare('SELECT account FROM pro_devices').get().account;
  await link(e, account, 'install-bbbb2', now);
  await dropInstall(e, account, 'install-bbbb2');
  const second = {'x-api-key': await keyOf('install-bbbb2')};
  const answer = await own(req('DELETE', undefined, second), e);
  assert.deepEqual([answer.status, (await answer.json()).code, schedules(e)], [401, 'removed', 1]);
  assert.equal((await own(removal(app), e)).status, 200);
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM removed_installs').get().n, 0);
  assert.equal((await (await own(req('DELETE', undefined, second), e)).json()).code, 'no_account');
});
