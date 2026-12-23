// The free trial's one answer (shared/trial.js): the wall, a count that cannot go down, Pro and licensed installs, and the install key's reach.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../shared/guard.js';
import {addCredit, createAccount, link} from '../../../shared/pro.js';
import {stand, status} from '../../../shared/trial.js';
import worker from '../../../workers/www/index.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../../db/migrations/0079_pro.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../db/migrations/0082_pro_trial.sql', import.meta.url), 'utf8'));   // the trial columns (plan, trial_started_at…)
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const env = (extra = {}) => ({WAITLIST: kv(), STATS_SALT: 'salt', ...extra});
const keyOf = async (install, purpose = 'ai') => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, purpose)}`;
const at = new Date('2026-10-16T10:00:00Z');
const ask = async (e, query = '', key, when = at, headers = {}) => status(new Request(`https://x/api/trial/status?${query}`, {headers: {'x-api-key': key ?? await keyOf('install-0001'), ...headers}}), e, when);

test('stand: the wall needs BOTH 20 applications and 60 days', () => {
  assert.equal(stand({applied: 25, first: '2026-10-10T00:00:00Z', now: at}).ended, false);   // many applications, early days
  assert.equal(stand({applied: 3, first: '2026-06-01T00:00:00Z', now: at}).ended, false);    // old, few applications
  const over = stand({applied: 20, first: '2026-08-01T00:00:00Z', now: at});
  assert.deepEqual([over.ended, over.daysLeft, over.used, over.limit], [true, 0, 20, 20]);
});

test('a bad or missing key is refused', async () => {
  assert.equal((await ask(env(), '', 'nope')).status, 401);
  assert.equal((await ask(env(), '', await keyOf('install-0001', 'recipes'))).status, 401);   // another purpose's token
});

test('the first ask starts the clock; the server keeps the highest count and earliest first run, so a lower number cannot reset the trial', async () => {
  const e = env();
  const over = await (await ask(e, 'applied=25&first=2026-08-01T00:00:00Z')).json();
  assert.equal(over.ended, true);
  const patched = await (await ask(e, 'applied=0&first=2026-10-16T00:00:00Z')).json();
  assert.deepEqual([patched.ended, patched.used], [true, 25]);
  const fresh = await (await ask(env(), '')).json();
  assert.deepEqual([fresh.ended, fresh.daysLeft, fresh.used], [false, 60, 0]);
});

test('a Pro install is never over', async () => {
  const e = env({PRO_PLAN: 'test', STATS: d1()});
  const old = '?applied=30&first=2026-01-01T00:00:00Z';
  assert.equal((await (await ask(e, old.slice(1))).json()).ended, true);
  const account = await createAccount(e, 'a@example.com', at);
  await addCredit(e, account, 1e6, 'purchase', 't', at);
  assert.equal((await link(e, account, 'install-0001', at)).ok, true);
  const body = await (await ask(e, old.slice(1))).json();
  assert.deepEqual([body.pro, body.ended], [true, false]);
});

// Every route that takes an `ai` token, and every one that must not (the install key placed in a repo secret).
test('the JPF1 key reaches only the AI route, the trial status and the Pro routes; the data APIs refuse it', async () => {
  const e = env({STATS: d1()});
  const key = await keyOf('install-0001');
  const call = (path, init = {}) => worker.fetch(new Request(`https://x${path}`, {...init, headers: {'x-api-key': key, authorization: `Bearer ${key.split('.')[2]}`, 'content-type': 'application/json', ...init.headers}}), e, {waitUntil() {}});
  for (const [path, init] of [['/api/index', {}], ['/api/recipes/lookup', {method: 'POST', body: '{"install":"install-0001","fingerprints":[]}'}], ['/api/aliases', {}]]) {
    const response = await call(path, init);
    assert.ok([401, 403, 404, 405].includes(response.status), `${path} answered ${response.status}`);
  }
  assert.equal((await call('/api/trial/status')).status, 200);
});

test('the pause line is claimed once a day per install, and only by a caller that asks', async () => {
  const e = env(), old = 'applied=30&first=2026-01-01T00:00:00Z';
  assert.equal((await (await ask(e, old)).json()).notify, false);                       // no claim: nothing used up
  assert.equal((await (await ask(e, `${old}&claim=1`)).json()).notify, true);
  assert.equal((await (await ask(e, `${old}&claim=1`)).json()).notify, false);          // same day
  const tomorrow = new Date('2026-10-17T10:00:00Z');
  assert.equal((await (await ask(e, `${old}&claim=1`, undefined, tomorrow)).json()).notify, true);
  assert.equal((await (await ask(env(), `applied=1&claim=1`)).json()).notify, false);   // not over: no line
});

test('a trial on its own AI key has 30 free applications, granted by the app\'s flag once and kept after it switches back to our AI (owner, 10 Nov 2026: "Keep 30")', async () => {
  const e = env(), first = 'applied=12&first=2026-10-10T00:00:00Z';
  assert.deepEqual(((b) => [b.limit, b.bonus, b.ownAi])(await (await ask(e, first)).json()), [20, 0, false], 'no flag: 20');
  assert.deepEqual(((b) => [b.limit, b.bonus, b.ownAi])(await (await ask(e, `${first}&own_ai=1`)).json()), [30, 10, true], 'the flag: 30');
  assert.deepEqual(((b) => [b.limit, b.ownAi])(await (await ask(e, first)).json()), [30, true], 'switched back to our AI: still 30');
  assert.deepEqual(((b) => [b.limit, b.ownAi])(await (await ask(env(), `${first}&own_ai=1`, await keyOf('install-0002'))).json()), [30, true], 'another install claims its own');
  assert.equal((await (await ask(env(), first, await keyOf('install-0002'))).json()).limit, 20, 'and one that never claimed has 20');
});

test('the flag adds to the report bonus and never lowers it; a flag from a wrong key grants nothing', async () => {
  const e = env({STATS: d1()});
  e.STATS.db.exec('CREATE TABLE trial_bonus (ref TEXT PRIMARY KEY, install TEXT NOT NULL, apps INTEGER NOT NULL, at TEXT NOT NULL)');
  e.STATS.db.prepare("INSERT INTO trial_bonus (ref, install, apps, at) VALUES ('r1', 'install-0001', 5, 'x')").run();
  assert.equal((await (await ask(e, 'own_ai=1')).json()).limit, 35, '20 + 5 for the report + 10 for its own AI');
  assert.equal((await ask(e, 'own_ai=1', 'nope')).status, 401);
  assert.equal([...e.WAITLIST.m.keys()].filter(key => key.startsWith('trial:ownai:')).length, 1, 'only the real install was marked');
});

// Why (23 Dec 2026, the owner's own Telegram): a Pro by promo code got "Your free trial is over: Always on paused new searches", and the Mac's engine skipped the interview prep it was asked for.
test('an install with a live promo code is never over and is told nothing; when the code ends it is, once a day', async () => {
  const STATS = d1();
  for (const file of ['0107_promo_codes.sql', '0108_promo_code_enc.sql', '0112_promo_credit.sql']) STATS.db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const e = env({PRO_PLAN: 'promo', STATS}), query = 'applied=31&first=2026-01-01T00:00:00Z&claim=1';
  await STATS.prepare('INSERT INTO pro_promo_codes (id, label, code_hash, last4, cap, ends_at, created_at) VALUES (?, ?, ?, ?, 5, ?, ?)').bind('c1', 'friends', 'h', 'abcd', new Date(at.getTime() + 86400000).toISOString(), at.toISOString()).run();
  await STATS.prepare('INSERT INTO pro_promo_uses (code, install, at, last_seen) VALUES (?, ?, ?, ?)').bind('c1', 'install-0001', at.toISOString(), at.toISOString()).run();
  const has = await (await ask(e, query)).json();
  assert.deepEqual([has.pro, has.ended, has.notify], [true, false, false]);
  const gone = new Date(at.getTime() + 2 * 86400000);
  const first = await (await ask(e, query, undefined, gone)).json(), again = await (await ask(e, query, undefined, gone)).json();
  assert.deepEqual([first.ended, first.notify, again.notify], [true, true, false]);
});

test('a trial account (Always on switched on, nothing paid) is not Pro once paying is on', async () => {
  const e = env({PRO_PLAN: 'live', STATS: d1()});
  const account = await createAccount(e, 'a@example.com', at, {plan: 'trial'});
  await link(e, account, 'install-0001', at);
  const body = await (await ask(e, 'applied=31&first=2026-01-01T00:00:00Z')).json();
  assert.deepEqual([body.pro, body.ended], [false, true]);
});
