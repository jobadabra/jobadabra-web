// Whose rules a server search follows is asked when it matters, never kept: the hours the person chose are stored, the trial's 24 h applies at run time.
// Why (owner, 23 Dec 2026): the app said "PRO" (a promo code) while our servers ran the trial's one search a day; and Always on switched on before buying stayed daily after it.
// Run: tools/site-run.sh node --test test/unit/shared/hosted/hosted-pro-now.test.js
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {digestOf, tokenFor} from '../../../../shared/guard.js';
import {result, schedule} from '../../../../shared/hosted.js';
import {tick} from '../../../../api/hosted-tick.js';
import {test as pressTest} from '../../../../api/hosted-test.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0107_promo_codes.sql', '0108_promo_code_enc.sql', '0112_promo_credit.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const queue = () => { const sent = []; return {sent, send: async m => { sent.push(m); }}; };
const env = () => ({STATS: d1(), WAITLIST: kv(), HOSTED_QUEUE: queue(), STATS_SALT: 'salt', HOSTED_ALWAYS_ON: 'on', FREE_AI_TRIAL_USD: '2', PRO_PLAN: 'live'});
const INSTALL = 'install-aaaa1';
const t0 = new Date('2026-10-16T10:00:00Z');
const later = hours => new Date(t0.getTime() + hours * 3600000);
const call = async (e, method, body, at) => (await schedule(new Request('https://x/s', {method, headers: {'x-api-key': `JPF1.${INSTALL}.${await tokenFor(INSTALL, {STATS_SALT: 'salt'}, 'ai')}`},
  ...(body ? {body: JSON.stringify(body)} : {})}), e, at)).json();
const on = (e, at = t0) => call(e, 'PUT', {on: true, email: 'a@example.com', freqHours: 4}, at);
const row = e => ({...e.STATS.db.prepare('SELECT * FROM hosted_schedules').get()});
const buy = e => e.STATS.db.exec("UPDATE pro_accounts SET plan = 'pro'");
const code = (e, ends) => {
  e.STATS.db.prepare('INSERT INTO pro_promo_codes (id, label, code_hash, last4, cap, ends_at, created_at) VALUES (?, ?, ?, ?, 5, ?, ?)').run('c1', 'friends', 'h', 'abcd', ends, t0.toISOString());
  e.STATS.db.prepare('INSERT INTO pro_promo_uses (code, install, at, last_seen) VALUES (?, ?, ?, ?)').run('c1', INSTALL, t0.toISOString(), t0.toISOString());
};
// The run due at `hours`, finished at once -> how many hours until the next one.
async function runAt(e, hours) {
  assert.equal((await tick(e, later(hours))).enqueued, 1, `a run is due at ${hours} h`);
  await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${e.HOSTED_QUEUE.sent.at(-1).token}`}, body: '{"status": "ok", "matches": []}'}), e, later(hours));
  return (Date.parse(row(e).next_run_at) - later(hours).getTime()) / 3600000;
}

test('a trial keeps the hours the person chose, and runs once a day', async () => {
  const e = env();
  const set = await on(e);
  assert.deepEqual([set.freqHours, set.askedHours, row(e).freq_hours], [24, 4, 4]);
  assert.equal(await runAt(e, 2), 24);
  assert.deepEqual([(await call(e, 'GET', null, later(3))).schedule.freq_hours], [24]);
});

test('Always on first, paid later: the chosen hours take effect by themselves, and ending the plan takes them back', async () => {
  const e = env();
  await on(e);
  assert.equal(await runAt(e, 2), 24);
  buy(e);
  assert.equal(await runAt(e, 27), 4);
  e.STATS.db.exec("UPDATE pro_accounts SET status = 'refunded'");
  assert.equal(await runAt(e, 32), 24);
});

test('an active promo code counts as Pro, and falls back to the trial by itself when it ends', async () => {
  const e = env();
  code(e, later(48).toISOString());
  assert.equal((await on(e)).freqHours, 4);
  assert.equal(await runAt(e, 2), 4);
  assert.equal(await runAt(e, 50), 24);
});

test('a promo code is never paused as "trial-over", pays nothing from the Free AI budget, and does not use the trials\' daily runs', async () => {
  const e = {...env(), HOSTED_TRIAL_MAX_RUNS_DAY: '1'};
  code(e, later(1000).toISOString());
  await on(e);
  await e.WAITLIST.put(`freeai:life:${await digestOf(INSTALL)}`, String(5e6));   // the trial's money is spent
  assert.equal(await runAt(e, 2), 4);
  assert.equal(row(e).state, 'on');
  assert.equal(e.WAITLIST.m.get(`freeai:usd:${later(2).toISOString().slice(0, 10)}`), undefined);
  assert.equal(await runAt(e, 7), 4, 'a second run the same day');
});

const paused = (e, reason, state = 'paused') => e.STATS.db.prepare('UPDATE hosted_schedules SET state = ?, pause_reason = ?, next_run_at = ?').run(state, reason, t0.toISOString());

test('a schedule paused as "trial over" runs again by itself once the account is Pro (a code, or paid)', async () => {
  for (const becomePro of [e => code(e, later(1000).toISOString()), buy]) {
    const e = env();
    await on(e);
    paused(e, 'trial-over');
    assert.equal((await tick(e, later(1))).enqueued, 0, 'still a trial: stays paused');
    becomePro(e);
    assert.equal((await tick(e, later(2))).enqueued, 1);
    assert.deepEqual([row(e).state, row(e).pause_reason], ['on', null]);
  }
});

test('a pause by the 3-day clock, the month guard, or a switch off is not undone by a code', async () => {
  for (const [state, reason] of [['paused', 'inactive'], ['paused', 'guard'], ['off', null]]) {
    const e = env();
    await on(e);
    code(e, later(1000).toISOString());
    paused(e, reason, state);
    assert.equal((await tick(e, later(1))).enqueued, 0);
    assert.deepEqual([row(e).state, row(e).pause_reason], [state, reason]);
  }
});

test('when the code ends and the trial money is spent, it pauses once', async () => {
  const e = env();
  code(e, later(48).toISOString());
  await on(e);
  await e.WAITLIST.put(`freeai:life:${await digestOf(INSTALL)}`, String(5e6));
  assert.equal(await runAt(e, 2), 4);
  assert.deepEqual((await tick(e, later(50))).paused, {'trial-over': 1});
  assert.deepEqual((await tick(e, later(51))).paused, {});
});

test('the Test button follows the same rule: a promo code is not refused as "trial over"', async () => {
  const e = env();
  code(e, later(1000).toISOString());
  await on(e);
  await e.WAITLIST.put(`freeai:life:${await digestOf(INSTALL)}`, String(5e6));
  const pressed = await pressTest(new Request('https://x/t', {method: 'POST', headers: {'x-api-key': `JPF1.${INSTALL}.${await tokenFor(INSTALL, {STATS_SALT: 'salt'}, 'ai')}`}}), e, later(1));
  assert.notEqual(pressed.status, 402);
});

test('looking up a code for a server run does not mark it as used by the person', async () => {
  const e = env();
  code(e, later(1000).toISOString());
  await on(e);
  await runAt(e, 2);
  assert.equal(e.STATS.db.prepare('SELECT last_seen FROM pro_promo_uses').get().last_seen, t0.toISOString());
});
