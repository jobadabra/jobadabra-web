// Guard: a run on our server must write only into an account that has moved and said yes, never half a save, and never over the person's own status.
// Plays /api/store/run and /run/memory through the real object with a real run token. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {storeRun} from '../../../api/store-run.js';
import {push} from '../../../shared/store/sync.js';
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
  const first = await call({save: 'save-0001', part: 1, ops: [match('op-000001', 'a'.repeat(32), 'x.test/1', {title: 'One', status: 'new'})]});
  assert.deepEqual([first.status, first.moved, first.results], [200, true, undefined]);
  assert.equal((await store.list('matches')).length, 0);
  await call({save: 'save-0002', part: 1, ops: [match('op-000002', 'b'.repeat(32), 'x.test/2', {title: 'Two', status: 'new'})]});
  const done = await call({save: 'save-0002', part: 2, parts: 2, ops: [match('op-000003', 'c'.repeat(32), 'x.test/3', {title: 'Three', status: 'new'})], commit: true});
  assert.deepEqual(done.results.map(r => [r.status, r.id]), [['ok', 'b'.repeat(32)], ['ok', 'c'.repeat(32)]]);
  assert.deepEqual((await store.list('matches')).map(m => [m.data.title, m.writer]), [['Two', 'server'], ['Three', 'server']]);
  const again = await call({save: 'save-0002', parts: 2, commit: true});
  assert.deepEqual([again.applied, again.results], ['already', done.results]);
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
  await call({save: 'save-0001', part: 1, ops: [row]}, path);
  assert.deepEqual((await call({}, path)).rows, []);
  await call({save: 'save-0001', part: 2, parts: 2, ops: [{table: 'search_memory', kind: 'query', key: 'q', data: 1}], commit: true}, path);
  assert.deepEqual((await call({}, path)).rows.map(r => [r.table, r.key]), [['seen_jobs', 'x.test/1'], ['search_memory', 'q']]);
  assert.equal(Buffer.from(held.db.prepare('SELECT data FROM memory LIMIT 1').get().data).includes('x.test'), false);
  assert.deepEqual((await call({since: 0})).changes, []);
  await call({save: 'save-0002', part: 1, parts: 1, ops: [{table: 'seen_jobs', kind: 'job', key: 'x.test/1', delete: true}], commit: true}, path);
  assert.equal((await call({}, path)).rows.length, 1);
  assert.equal((await call({save: 'save-0003', part: 1, ops: [{table: 'texts', kind: 'a', key: 'b', data: 1}]}, path)).status, 400);
});

test('not moved or moving: says so, hands out and takes nothing', async () => {
  for (const [state, flag, error] of [['mac', undefined, 'not here'], ['moving', true, 'moving']]) {
    const {call, store} = await world({state});
    const read = await call({since: 0});
    assert.deepEqual([read.status, read.moving, read.moved, read.changes], [200, flag, undefined, []]);
    assert.equal((await call({save: 'save-0001', part: 1, parts: 1, ops: [match('op-000001', 'a'.repeat(32), 'x.test/1', {title: 'One', status: 'new'})], commit: true})).error, error);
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

const one = n => match(`op-00000${n}`, String(n).repeat(32), `x.test/${n}`, {title: `Job ${n}`, status: 'new'});
const titles = async store => (await store.list('matches')).map(m => m.data.title).sort();

test('a commit with a part missing applies nothing; the records\' parts and the memory\'s never drop each other', async () => {
  const {call, store} = await world(), path = '/api/store/run/memory';
  await call({save: 'save-0001', part: 1, ops: [one(1)]});
  await call({save: 'mem-00001', part: 1, ops: [{table: 'seen_jobs', kind: 'job', key: 'k', data: 1}]}, path);
  const short = await call({save: 'save-0001', parts: 3, part: 3, ops: [one(3)], commit: true});
  assert.deepEqual([short.status, short.error, await titles(store)], [409, 'parts missing', []]);
  assert.equal((await call({save: 'save-0001', parts: 3, part: 2, ops: [one(2)], commit: true})).status, 200);
  assert.deepEqual(await titles(store), ['Job 1', 'Job 2', 'Job 3']);
  assert.equal((await call({save: 'mem-00001', parts: 1, commit: true}, path)).status, 200);
  assert.equal((await call({}, path)).rows.length, 1);
  assert.equal((await call({save: 'save-0009', ops: [one(4)]})).status, 400);
});

test('an op without an id is found by its link, so the person\'s status is still left alone', async () => {
  const {call, store} = await world();
  await call({ops: [one(1)]});
  const held = await store.get('matches', '1'.repeat(32));
  await store.put('matches', {id: held.id, urlKey: 'x.test/1', data: {...held.data, status: 'dismissed'}}, {writer: 'mac'});
  const {id, ...bare} = match('op-000009', '', 'x.test/1', {title: 'New title', status: 'new'});
  await call({ops: [{...bare, base: (await store.get('matches', held.id)).rev}]});
  assert.notEqual((await store.get('matches', held.id))?.data.status, 'new');
});

test('a row made under the link\'s own hash keeps it; another id for a kept link is answered with the kept one', async () => {
  const {store} = await world();
  const old = await store.put('matches', {urlKey: 'x.test/old', data: {title: 'Old'}}, {writer: 'mac'});
  const {push} = await import('../../../shared/store/sync.js');
  const [updated] = await push(store, [{...match('op-000001', 'a'.repeat(32), 'x.test/old', {title: 'Newer'}), base: old.rev}], {writer: 'mac'});
  assert.deepEqual([updated.status, updated.id, await titles(store)], ['ok', old.id, ['Newer']]);
  await push(store, [{...one(1), opId: 'op-000003'}], {writer: 'mac'});
  const [other] = await push(store, [match('op-000004', 'b'.repeat(32), 'x.test/1', {title: 'Twice'})], {writer: 'mac'});
  assert.deepEqual([other.status, other.id], ['taken', '1'.repeat(32)]);
});

test('a commit cut off between two writes, or between a write and its note, ends the same when said again', async () => {
  for (const cut of [/^INSERT INTO matches/, /^INSERT[^(]* ops\b/]) {
    const {call, store, held} = await world(), real = held.sql.exec;
    let seen = 0, fired = false;
    held.sql.exec = (q, ...v) => { if (cut.test(q) && ++seen === 2) { fired = true; throw new Error('cut'); } return real(q, ...v); };
    const body = {save: 'save-0001', part: 1, parts: 1, ops: [one(1), one(2), one(3)], commit: true};
    const first = await call(body);
    held.sql.exec = real;
    assert.deepEqual([fired, first.status, first.error], [true, 503, 'later'], String(cut));
    const done = await call(body);
    assert.deepEqual([done.results.map(r => r.status), await titles(store)], [['ok', 'ok', 'ok'], ['Job 1', 'Job 2', 'Job 3']], String(cut));
  }
});

test('a stage the person changed during the run is theirs: the run\'s is set aside as a conflict and the save lands', async () => {
  const {call, store} = await world(), id = 'a'.repeat(32);
  await store.put('applications', {id, urlKey: 'x.test/1', data: {stage: 'Applied'}}, {writer: 'mac'});
  const read = (await store.get('applications', id)).rev;
  await store.put('applications', {id, urlKey: 'x.test/1', data: {stage: 'Interview'}}, {writer: 'mac'});
  const out = await call({save: 'save-0001', part: 1, parts: 1, commit: true, ops: [{opId: 'op-000001', table: 'applications', id, urlKey: 'x.test/1', base: read, set: {stage: 'No response'}, was: {stage: 'Applied'}}]});
  assert.deepEqual([out.status, out.results[0].status, out.results[0].kept], [200, 'ok', ['stage']]);
  assert.equal((await store.get('applications', id)).data.stage, 'Interview');
  assert.equal((await store.list('conflicts')).length, 1);
  const gone = await call({ops: [{opId: 'op-000002', table: 'applications', id: 'b'.repeat(32), urlKey: 'x.test/2', base: 5, set: {stage: 'No response'}, was: {}}]});
  assert.equal(gone.results[0].status, 'gone');
});

test('a commit whose answer was lost is still known after another save, and a save of no parts is refused', async () => {
  const {call, store} = await world();
  const first = await call({save: 'save-0001', part: 1, parts: 1, ops: [one(1)], commit: true});
  await call({save: 'save-0002', part: 1, parts: 1, ops: [one(2)], commit: true});
  const again = await call({save: 'save-0001', parts: 1, commit: true});
  assert.deepEqual([again.applied, again.results, await titles(store)], ['already', first.results, ['Job 1', 'Job 2']]);
  assert.equal((await call({save: 'save-0003', parts: 0, commit: true})).status, 400);
});

test('at the job cap the search\'s save still lands, and says how many finds did not', async () => {
  const {call, store, held, env} = await world();
  for (let i = 0; i < 10_000; i++) held.db.prepare("INSERT INTO matches (id, url_hash, status, rev, writer, deleted) VALUES (?, ?, 'Open', 0, 'mac', 0)").run(`seed${i}`, `hash${i}`);
  const done = await call({save: 'save-0001', part: 1, parts: 1, ops: [one(1), one(2)], commit: true});
  assert.deepEqual([done.status, done.results.map(r => r.why), done.jobLimit], [200, ['job limit', 'job limit'], {limit: 10_000, refused: 2}]);
  env.STATS.db.exec("CREATE TABLE IF NOT EXISTS store_job_limits (account TEXT PRIMARY KEY, jobs INTEGER NOT NULL); INSERT INTO store_job_limits VALUES ('acc_a', 20000)");
  const raised = await call({save: 'save-0002', part: 1, parts: 1, ops: [{...one(3), opId: 'op-000009'}], commit: true});
  assert.deepEqual([raised.results[0].status, raised.jobLimit, (await store.list('matches', {status: 'new'})).length], ['ok', undefined, 1]);
});

test('the search is never handed a private answer, nor a value kept of one', async () => {
  const {call, store} = await world();
  const answer = (opId, id, more) => ({opId, table: 'answers', id, base: 0, set: {section: 'work', question: 'Q', value: 'v', ...more}});
  await push(store, [answer('op-answer-1', 'open', {private: false}), answer('op-answer-2', 'health', {private: true, value: 'secret one'})], {writer: 'mac', privateOk: true});
  await push(store, [answer('op-answer-3', 'health', {private: true, value: 'secret two'})], {writer: 'mac', privateOk: true});   // stale: kept as the other side
  assert.equal((await store.list('conflicts')).length, 1);
  const got = await call({ops: [], since: 0});
  assert.equal(got.status, 200);
  assert.deepEqual(got.changes.map(one => [one.table, one.id]), [['answers', 'open']]);
  assert.ok(!JSON.stringify(got).includes('secret'));
});
