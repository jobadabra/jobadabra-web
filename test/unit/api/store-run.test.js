// Guard: a run on our server must write only into an account that has moved and said yes, never half a save, and never over the person's own status.
// Plays /api/store/run and /run/memory through the real object with a real run token. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {storeRun} from '../../../api/store-run.js';
import {runToken} from '../../../shared/hosted.js';
import {AccountStoreObject} from '../../../shared/store/object.js';
import {codecFrom, createKey} from '../../../shared/store/keys.js';
import {AccountStore} from '../../../shared/store/account-store.js';

const ROOT = new URL('../../../', import.meta.url), NOW = new Date('2027-01-01T10:00:00Z');
function d1(folder) {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL(`${folder}/`, ROOT)).filter(n => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`${folder}/${name}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...v) => statement(sql, v), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
function bucket() {
  const held = new Map();
  return {get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null),
    put: async (n, bytes, {onlyIf} = {}) => { if (onlyIf && held.has(n)) return null; held.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (held.has(n) ? {} : null), delete: async n => { held.delete(n); }};
}
function storage() {
  const db = new DatabaseSync(':memory:');
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work()};
}
const words = {store: 1, sensitive: 1, sending: 0};

async function world({state = 'moved', yes = true} = {}) {
  const env = {STORE: 'owner', HOSTED_ALWAYS_ON: 'on', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), RATE_LIMIT_SECRET: 's'.repeat(32), HOSTED_SECRET: 's'.repeat(32), FREE_AI_SECRET: 's'.repeat(32),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const held = storage(), object = new AccountStoreObject({storage: held}, env);
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: (url, init) => object.fetch(new Request(url, init))})})};
  env.STATS.db.prepare("INSERT INTO hosted_runs (id, account, slot, started_at, expires_at) VALUES ('run_1', 'acc_a', 'test', ?, '2027-01-01T10:30:00.000Z')").run(NOW.toISOString());
  if (yes) env.RECORDS.db.prepare("INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES ('acc_a', 'store', 1, 'i', 'x')").run();
  const store = new AccountStore(held, await codecFrom(await createKey(env, 'acc_a', 'data', env.STORE_KEK)));
  if (state !== 'mac') held.sql.exec("INSERT INTO meta (name, value) VALUES ('move', ?)", JSON.stringify(state === 'moved' ? {state} : {state, moveId: 'move-0001', to: 'server', by: 'dev_x', seen: 0}));
  const token = await runToken(env, 'run_1');
  const call = async (body, path = '/api/store/run', bearer = token) => {
    const answer = await storeRun(new Request(`https://x${path}`, {method: 'POST', headers: {authorization: `Bearer ${bearer}`}, body: JSON.stringify(body)}), env, NOW, words);
    return {status: answer.status, ...await answer.json()};
  };
  return {env, call, store, held};
}
const match = (opId, id, link, set) => ({opId, table: 'matches', id, urlKey: link, base: 0, set, was: {}});

test('a save lands on its commit and not before; one never committed is dropped; a commit said again adds nothing', async () => {
  const {call, store, held} = await world();
  const first = await call({save: 'save-0001', ops: [match('op-000001', 'a'.repeat(32), 'x.test/1', {title: 'One', status: 'new'})]});
  assert.deepEqual([first.status, first.moved, first.results], [200, true, undefined]);
  assert.equal((await store.list('matches')).length, 0);
  await call({save: 'save-0002', ops: [match('op-000002', 'b'.repeat(32), 'x.test/2', {title: 'Two', status: 'new'})]});
  const done = await call({save: 'save-0002', ops: [match('op-000003', 'c'.repeat(32), 'x.test/3', {title: 'Three', status: 'new'})], commit: true});
  assert.deepEqual(done.results.map(r => [r.status, r.id]), [['ok', 'b'.repeat(32)], ['ok', 'c'.repeat(32)]]);
  assert.deepEqual((await store.list('matches')).map(m => [m.data.title, m.writer]), [['Two', 'server'], ['Three', 'server']]);
  assert.equal((await call({save: 'save-0002', ops: [], commit: true})).results.length, 0);
  assert.equal(held.db.prepare('SELECT COUNT(*) AS n FROM staged').get().n, 0);
  assert.equal((await call({since: 0})).changes.length, 2);
});

test('the search never changes the person\'s status, and a link kept under another id is answered with that id', async () => {
  const {call, store} = await world();
  await store.put('matches', {id: 'a'.repeat(32), urlKey: 'x.test/1', data: {title: 'One', status: 'dismissed'}, personAt: NOW.toISOString()}, {writer: 'mac'});
  const held = await store.get('matches', 'a'.repeat(32));
  const out = await call({ops: [{opId: 'op-000001', table: 'matches', id: 'a'.repeat(32), urlKey: 'x.test/1', base: held.rev, set: {title: 'One again', status: 'new'}, age: {status: 0}},
    match('op-000002', 'd'.repeat(32), 'x.test/1', {title: 'Copy', status: 'new'})]});
  assert.deepEqual(out.results.map(r => [r.status, r.id]), [['ok', 'a'.repeat(32)], ['taken', 'a'.repeat(32)]]);
  assert.deepEqual((await store.get('matches', 'a'.repeat(32))).data, {title: 'One again', status: 'dismissed'});
});

test('memory: written on commit, read back, deleted, and in nothing a device receives', async () => {
  const {call, held} = await world();
  const path = '/api/store/run/memory';
  const row = {table: 'seen_jobs', kind: 'job', key: 'x.test/1', data: {at: 'today'}};
  await call({save: 'save-0001', ops: [row]}, path);
  assert.deepEqual((await call({}, path)).rows, []);
  await call({save: 'save-0001', ops: [{table: 'search_memory', kind: 'query', key: 'q', data: 1}], commit: true}, path);
  assert.deepEqual((await call({}, path)).rows.map(r => [r.table, r.key]), [['seen_jobs', 'x.test/1'], ['search_memory', 'q']]);
  assert.equal(Buffer.from(held.db.prepare('SELECT data FROM memory LIMIT 1').get().data).includes('x.test'), false);
  assert.deepEqual((await call({since: 0})).changes, []);
  await call({save: 'save-0002', ops: [{table: 'seen_jobs', kind: 'job', key: 'x.test/1', delete: true}], commit: true}, path);
  assert.equal((await call({}, path)).rows.length, 1);
  assert.equal((await call({save: 'save-0003', ops: [{table: 'texts', kind: 'a', key: 'b', data: 1}]}, path)).status, 400);
});

test('not moved or moving: says so, hands out and takes nothing', async () => {
  for (const [state, flag, error] of [['mac', undefined, 'not here'], ['moving', true, 'moving']]) {
    const {call, store} = await world({state});
    const read = await call({since: 0});
    assert.deepEqual([read.status, read.moving, read.moved, read.changes], [200, flag, undefined, []]);
    assert.equal((await call({save: 'save-0001', ops: [match('op-000001', 'a'.repeat(32), 'x.test/1', {title: 'One', status: 'new'})], commit: true})).error, error);
    assert.equal((await store.list('matches')).length, 0);
  }
});

test('no yes, a bad or finished run, another account, a switch off: nothing', async () => {
  assert.equal((await (await world({yes: false})).call({since: 0})).error, 'no consent');
  const {env, call} = await world();
  assert.equal((await call({since: 0}, undefined, 'HR1.run_1.nope')).status, 401);
  env.STORE_OWNER_ACCOUNT = 'acc_b';
  assert.equal((await call({since: 0})).status, 404);
  env.STORE_OWNER_ACCOUNT = 'acc_a';
  env.STATS.db.exec("UPDATE hosted_runs SET finished_at = 'x'");
  assert.equal((await call({since: 0})).status, 401);
  env.STORE = 'off';
  assert.equal((await call({since: 0})).status, 404);
});
