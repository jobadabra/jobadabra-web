// Guard: safety, data — which installation a request comes from (shared/install-proof.js): without it a request could count as proven when it is not, or an app could lose its place to a second computer unseen.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../shared/guard.js';
import {SECRET_HEADER, proofOf, register} from '../../../shared/install-proof.js';
import {alertOf} from '../../../shared/notify-registry.js';

const ROOT = new URL('../../../', import.meta.url), ID = '11111111-2222-4333-8444-555555555555', MINE = 'a1'.repeat(32), OTHER = 'b2'.repeat(32);
function env() {
  const db = new DatabaseSync(':memory:');
  let reads = 0;
  for (const file of readdirSync(new URL('db/migrations/', ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`db/migrations/${file}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args),
    first: async () => { if (/install_proof/.test(sql)) reads++; return db.prepare(sql).get(...args) ?? null; }});
  return {STATS: {prepare: sql => statement(sql)}, STATS_SALT: 'salt', db, reads: () => reads};
}
const ask = async (e, secret, {method = 'GET', key} = {}) => new Request('https://x/api/x', {method, headers: {'x-api-key': key ?? `JPF1.${ID}.${await tokenFor(ID, e, 'ai')}`, ...(secret ? {[SECRET_HEADER]: secret} : {})}});
const join = async (e, secret, told = [], options = {}) => { const r = await register(await ask(e, secret, {method: 'POST', ...options}), e, new Date('2026-12-24T10:00:00Z'), async (_env, alert) => { told.push(alert); }); return [r.status, await r.json()]; };

test('each state: no key, not registered, no secret sent, a wrong one, proven', async () => {
  const e = env(), state = async (...args) => (await proofOf(await ask(e, ...args), e));
  assert.deepEqual(await state(MINE, {key: ''}), {install: null, state: 'none'});
  assert.deepEqual(await state(MINE, {key: `JPF1.${ID}.0000`}), {install: null, state: 'none'});
  assert.deepEqual(await state(MINE), {install: ID, state: 'unregistered'});
  assert.deepEqual(await join(e, MINE), [200, {ok: true}]);
  assert.deepEqual([await state(), await state(OTHER), await state('short'), await state(MINE)].map(answer => answer.state), ['missing', 'wrong', 'wrong', 'proven']);
  e.db.exec("INSERT INTO revoked (who, reason, created_at) SELECT who, 'x', 'x' FROM (SELECT '' AS who)");
  assert.equal((await state(MINE)).state, 'proven', 'another installation being revoked changes nothing');
});

test('the first secret stays; the same one again is fine; another is refused, counted and told', async () => {
  const e = env(), told = [];
  assert.deepEqual([(await join(e, MINE, told))[0], (await join(e, MINE, told))[0]], [200, 200]);
  assert.equal(told.length, 0);
  assert.deepEqual(await join(e, OTHER, told), [409, {ok: false, error: 'already registered'}]);
  assert.equal((await proofOf(await ask(e, MINE), e)).state, 'proven', 'the first one still counts');
  assert.deepEqual(told.map(alert => alert.event), ['proof-second']);
  assert.equal(alertOf('proof-second')?.wired, true);
  assert.equal(e.db.prepare("SELECT n FROM anomalies WHERE kind = 'proof-second'").get().n, 1);
  const stored = JSON.stringify([e.db.prepare('SELECT * FROM install_proof').all(), e.db.prepare('SELECT * FROM anomalies').all(), told]);
  assert.ok(!stored.includes(MINE) && !stored.includes(OTHER), 'the secret itself is kept nowhere');
});

test('registering wants the key and a whole secret', async () => {
  const e = env();
  assert.equal((await join(e, MINE, [], {key: `JPF1.${ID}.0000`}))[0], 401);
  assert.deepEqual([(await join(e, ''))[0], (await join(e, 'A1'.repeat(32)))[0]], [400, 400]);
  assert.equal(e.db.prepare('SELECT COUNT(*) AS n FROM install_proof').get().n, 0);
});

test('a store that does not answer is unknown, never proven; one request asks once', async () => {
  const e = env(), request = await ask(e, MINE);
  await join(e, MINE);
  const before = e.reads();
  await Promise.all([proofOf(request, e), proofOf(request, e)]);
  assert.equal(e.reads() - before, 1);
  const real = e.STATS.prepare;
  e.STATS.prepare = sql => (/install_proof/.test(sql) ? {bind: () => ({first: async () => { throw new Error('D1_ERROR: overloaded'); }, run: async () => { throw new Error('D1_ERROR: overloaded'); }})} : real(sql));
  assert.deepEqual(await proofOf(await ask(e, MINE), e), {install: ID, state: 'unknown'});
  assert.equal((await join(e, MINE))[0], 503);
});
