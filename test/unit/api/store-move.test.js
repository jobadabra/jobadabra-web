// Guard: a move must never show or keep half an account, lose the rows of one already moved, or let two computers fill one database.
// Plays /api/store/move, /sync and /file through the real object, with a signed-in device's token. Made-up data only.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {consent} from '../../../api/store-consent.js';
import {file} from '../../../api/store-file.js';
import {move} from '../../../api/store-move.js';
import {sync} from '../../../api/store-sync.js';
import {secretHash} from '../../../shared/device-token.js';
import {COUNTED, LOST_MS} from '../../../shared/store/move.js';
import {AccountStoreObject} from '../../../shared/store/object.js';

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
  return {held, get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null),
    put: async (n, bytes, {onlyIf} = {}) => { if (onlyIf && held.has(n)) return null; held.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (held.has(n) ? {} : null), delete: async n => { for (const one of [n].flat()) held.delete(one); }, list: async ({prefix = ''} = {}) => ({objects: [...held.keys()].filter(key => key.startsWith(prefix)).map(key => ({key}))})};
}
function storage() {
  const db = new DatabaseSync(':memory:');
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); }};
}
const words = {store: 1, sensitive: 1, sending: 0};
const token = n => `DT1.dev_${String(n).repeat(32)}.${String(n).repeat(64)}`;
const ONE = token(1), TWO = token(2);

async function world() {
  const env = {STORE: 'owner', DEVICE_SIGNIN: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const clock = {now: NOW.getTime()}, objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, Object.assign(new AccountStoreObject({storage: storage()}, env), {clock: () => new Date(clock.now)}));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})};
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  for (const n of [1, 2]) env.STATS.db.prepare("INSERT INTO devices VALUES (?, 'acc_a', ?, 'mac', 'Demo Mac', 'x', 'x')").run(`dev_${String(n).repeat(32)}`, await secretHash(String(n).repeat(64)));
  const ask = async (route, who, init, ...more) => {
    const answer = await route(new Request('https://x/api/store/x', {...init, headers: {authorization: `Bearer ${who}`, ...init.headers}}), env, ...more);
    return {status: answer.status, ...(answer.headers.get('content-type')?.includes('json') ? await answer.json() : {bytes: await answer.text()})};
  };
  await ask(consent, ONE, {method: 'PUT', body: JSON.stringify({kind: 'store', version: 1})}, NOW, words);
  const go = (what, moveId, more = {}, who = ONE) => ask(move, who, {method: 'POST', body: JSON.stringify({do: what, moveId, ...more})}, words);
  const call = (body, who = ONE) => ask(sync, who, {method: 'POST', body: JSON.stringify(body)}, words);
  const keep = (name, moveId, who = ONE) => { const form = new FormData(); form.set('name', name); form.set('file', new Blob(['bytes'])); if (moveId) form.set('move', moveId); return ask(file, who, {method: 'POST', body: form}, words); };
  return {env, clock, go, call, keep, objects};
}
const none = Object.fromEntries(COUNTED.map(table => [table, 0]));
const note = (opId, markdown = 'text') => ({opId, table: 'texts', id: 'profile', base: 0, set: {markdown, screen: {v: 1, at: '2027-01-01', flagged: 0, stored: false}}});
const FIRST = 'move-aaaa', NEXT = 'move-bbbb';

test('fill, count, commit: only the beginning device writes while moving, and a commit said twice is one', async () => {
  const {go, call, keep} = await world();
  assert.equal((await go('state')).state, 'mac');
  const begun = await go('begin', FIRST);
  assert.deepEqual([begun.state, begun.to, begun.moveId], ['moving', 'server', FIRST]);
  assert.equal((await call({since: 0}, TWO)).error, 'moving');
  assert.equal((await call({move: FIRST, ops: [note('op-000002')]}, TWO)).error, 'moving');
  assert.equal((await call({ops: [note('op-000001')]})).error, 'moving');
  assert.equal((await call({move: FIRST, ops: [note('op-000001')]})).results[0].status, 'ok');
  assert.equal((await keep('cv.pdf', FIRST)).status, 200);
  const short = await go('commit', FIRST, {counts: none});
  assert.deepEqual([short.status, short.why, short.have.texts, short.have.files], [409, 'counts', 1, 1]);
  assert.equal((await go('state')).state, 'moving');
  assert.equal((await go('commit', FIRST, {counts: {...none, texts: 1, files: 1}}, TWO)).why, 'other');
  for (let i = 0; i < 2; i++) assert.equal((await go('commit', FIRST, {counts: {...none, texts: 1, files: 1}})).state, 'moved');
  assert.equal((await go('state', undefined, {}, TWO)).moveId, FIRST);
  assert.equal((await call({since: 0}, TWO)).status, 200);
  assert.deepEqual([(await go('begin', NEXT)).why, (await go('begin', FIRST)).why, (await go('drop', FIRST)).why], ['moved', 'done', 'done']);
  assert.equal((await call({since: 0})).changes.filter(c => c.table === 'texts').length, 1);
});

test('a begin left lying: taken up again with its rows, taken over only after seven quiet days, which empties it under a new store id', async () => {
  const {env, clock, go, call, keep} = await world();
  const one = await go('begin', FIRST);
  await call({move: FIRST, ops: [note('op-000001')]});
  await keep('cv.pdf', FIRST);
  assert.equal((await go('begin', FIRST)).store, one.store);
  assert.equal((await call({move: FIRST, since: 0})).changes.length > 0, true);
  clock.now += LOST_MS - 1000;
  assert.equal((await go('begin', NEXT, {}, TWO)).why, 'other');
  clock.now += 2000;
  const two = await go('begin', NEXT, {}, TWO);
  assert.equal(two.state, 'moving');
  assert.notEqual(two.store, one.store);
  assert.equal((await call({move: NEXT, since: 0}, TWO)).changes.length, 0);
  assert.equal(env.STORE_FILES.held.size, 0);
  assert.equal((await go('commit', FIRST, {counts: none})).why, 'other');
});

test('drop: by the beginning device, or as lost after seven quiet days; a finished move is not dropped', async () => {
  const {clock, go, call} = await world();
  await go('begin', FIRST);
  assert.equal((await go('drop', FIRST, {}, TWO)).why, 'other');
  assert.equal((await go('drop', FIRST, {lost: true}, TWO)).why, 'other');
  clock.now += LOST_MS + 1000;
  assert.equal((await go('drop', FIRST, {lost: true}, TWO)).state, 'mac');
  assert.equal((await call({since: 0})).error, 'not here');
  await go('begin', NEXT);
  assert.equal((await go('drop', NEXT)).state, 'mac');
});

test('a drop need not wait once the beginning device is signed out, and no caller can claim that for it', async () => {
  const {env, go} = await world();
  await go('begin', FIRST);
  assert.equal((await go('drop', FIRST, {lost: true, signedIn: []}, TWO)).why, 'other');
  env.STATS.db.prepare('DELETE FROM devices WHERE id = ?').run(`dev_${'1'.repeat(32)}`);
  assert.equal((await go('drop', FIRST, {}, TWO)).why, 'other', 'only when said to be lost');
  assert.equal((await go('drop', FIRST, {lost: true}, TWO)).state, 'mac');
});

test('the way back: nothing is emptied, writes by others wait, it is never taken over by time, and after it nobody writes into rows nobody reads', async () => {
  const {clock, go, call} = await world();
  assert.equal((await go('begin', NEXT, {to: 'mac'})).why, 'not moved');
  await go('begin', FIRST);
  await call({move: FIRST, ops: [note('op-000001')]});
  await go('commit', FIRST, {counts: {...none, texts: 1}});
  assert.equal((await go('begin', NEXT, {to: 'mac'})).state, 'moving');
  assert.equal((await call({ops: [note('op-000002')]}, TWO)).error, 'moving');
  clock.now += LOST_MS * 3;
  assert.equal((await go('begin', 'move-cccc', {to: 'mac'}, TWO)).why, 'other');
  assert.equal((await go('begin', 'move-cccc', {}, TWO)).why, 'other');
  assert.equal((await go('drop', NEXT)).state, 'moved');
  await go('begin', 'move-dddd', {to: 'mac'});
  assert.equal((await call({move: 'move-dddd', since: 0})).changes.filter(c => c.table === 'texts').length, 1);
  assert.equal((await go('commit', 'move-dddd', {counts: {...none, texts: 1}})).state, 'mac');
  assert.deepEqual([(await call({since: 0})).error, (await call({ops: [note('op-000003')]}, TWO)).error], ['not here', 'not here']);
});

test('no yes, no move; the switch off or a stranger, nothing at all', async () => {
  const {env, go} = await world();
  env.RECORDS.db.exec('DELETE FROM store_consents');
  assert.equal((await go('begin', FIRST)).error, 'no consent');
  assert.equal((await go('state')).state, 'mac');
  assert.equal((await go('state', undefined, {}, token(9))).status, 401);
  env.STORE = 'off';
  assert.equal((await go('state')).status, 404);
});

test('what a move compares and carries: each file with its sha256, and the app\'s settings', async () => {
  const {go, call, keep} = await world();
  await go('begin', FIRST);
  await keep('cv.pdf', FIRST);
  const set = ['fill_switches', 'permit_questions', 'unconfirmed_lines', 'forgotten'].map((id, n) => ({opId: `op-00000${n}`, table: 'settings', id, base: 0, set: {v: n}}));
  assert.deepEqual((await call({move: FIRST, ops: set})).results.map(r => r.status), ['ok', 'ok', 'ok', 'ok']);
  const file = (await call({move: FIRST, since: 0})).changes.find(c => c.table === 'files');
  assert.equal(file.data.sha256, createHash('sha256').update('bytes').digest('hex'));
});

test('the phone\'s press reads the states the move writes: refused while moving, written once moved, refused again after the way back', async () => {
  const {env, go, call} = await world();
  const stub = env.ACCOUNT_STORE.jurisdiction('eu'), object = stub.get(stub.idFromName('acc_a'));
  const ask = async body => { const answer = await object.fetch('https://store/x', {method: 'POST', body: JSON.stringify({account: 'acc_a', versions: words, ...body})}); return {status: answer.status, ...await answer.json()}; };
  const press = opId => ask({acting: {phone: 'ph_1', opId, job: 'nothing1', what: 'dismiss', found: []}});
  await go('begin', FIRST);
  await go('commit', FIRST, {counts: none});
  assert.equal((await ask({writer: {device: `dev_${'1'.repeat(32)}`, kind: 'mac'}, phone: 'ph_1', allow: true})).status, 200);
  assert.equal((await press('op-000001')).error, 'gone');   // moved: the press is looked at
  await go('begin', NEXT, {to: 'mac'});
  assert.deepEqual([(await press('op-000002')).status, (await press('op-000003')).error], [503, 'moving']);
  await go('commit', NEXT, {counts: none});
  assert.deepEqual([(await press('op-000004')).status, (await press('op-000005')).error], [409, 'not here']);
  assert.equal((await call({since: 0})).error, 'not here');
});

test('a wipe that fails halfway leaves a move to finish, not an account that looks whole', async () => {
  const {env, go, call, keep} = await world();
  await go('begin', FIRST);
  await keep('cv.pdf', FIRST);
  await go('drop', FIRST);
  await go('begin', NEXT);
  await keep('cv.pdf', NEXT);
  await go('drop', NEXT);
  const real = env.STORE_FILES.list;
  env.STORE_FILES.list = async () => { throw new Error('down'); };
  try {
    assert.equal((await go('begin', 'move-cccc')).status, 503);
    assert.equal((await go('state')).state, 'moving');
  } finally { env.STORE_FILES.list = real; }
  assert.equal((await go('begin', 'move-cccc')).state, 'moving');
  assert.equal((await call({move: 'move-cccc', since: 0})).changes.length, 0);
});

test('what was sent, and what is being sent, outlives a begin, a commit, a drop and a wipe that fails (never send twice)', async () => {
  const {env, go} = await world();
  const stub = env.ACCOUNT_STORE.jurisdiction('eu'), object = stub.get(stub.idFromName('acc_a'));
  const ask = async body => (await object.fetch('https://store/x', {method: 'POST', body: JSON.stringify({account: 'acc_a', versions: words, ...body})})).json();
  const claim = (urlKey, attempt) => ask({claim: {urlKey, writer: 'server', by: 'automatic', attempt}});
  const sent = await claim('x.test/sent', 'attempt-1');
  await ask({finish: {urlKey: 'x.test/sent', claim: sent.claim, state: 'sent', writer: 'server'}});
  const open = await claim('x.test/open', 'attempt-2');
  const refused = async () => (await claim('x.test/sent', 'attempt-9')).ok === false && (await claim('x.test/open', 'attempt-9')).ok === false;
  await go('begin', FIRST);
  assert.equal(await refused(), true, 'after begin');
  await go('drop', FIRST);
  assert.equal(await refused(), true, 'after drop');
  const real = env.STORE_FILES.list;
  env.STORE_FILES.list = async () => { throw new Error('down'); };
  try { await go('begin', NEXT); } finally { env.STORE_FILES.list = real; }
  assert.equal(await refused(), true, 'after a wipe that failed');
  await go('begin', NEXT);
  await go('commit', NEXT, {counts: none});
  assert.equal(await refused(), true, 'after commit');
  assert.equal((await ask({finish: {urlKey: 'x.test/open', claim: open.claim, state: 'sent', writer: 'server'}})).ok, true);
});

test('a move counts answers when the computer says a number, and finishes for one that says none', async () => {
  for (const [counts, state, uploaded = counts.answers] of [[{...none, answers: 0}, 'moved', 0], [none, 'moved', 0], [{...none, answers: 1}, 'moved'], [{...none, answers: 2}, undefined], [none, undefined, 1]]) {
    const {go, call} = await world();
    await go('begin', FIRST, {to: 'server'});
    if (uploaded !== 0) await call({move: FIRST, since: 0, ops: [{opId: 'op-answer-1', table: 'answers', id: 'q1', base: 0, set: {question: 'Notice?', value: 'one month', private: false}}]});
    assert.equal((await go('commit', FIRST, {counts})).state, state, JSON.stringify(counts));
  }
});

// Guard (2 Jan 2027, data loss found before the owner's move): an engine the app left running wrote with its move's id after the move was done and sent the person's texts as empty.
test('a commit whose answer was lost is said again and stands; after it, nothing carrying the move\'s id is taken, everything without it is', async () => {
  const {go, call, keep} = await world();
  await go('begin', FIRST);
  await call({move: FIRST, ops: [note('op-000001', 'the Profile')]});
  await go('commit', FIRST, {counts: {...none, texts: 1}});   // its answer never reaches the app
  assert.deepEqual([(await go('state')).state, (await go('commit', FIRST, {counts: {...none, texts: 1}})).state], ['moved', 'moved']);
  const got = await call({since: 0});
  const late = await call({move: FIRST, ops: [{opId: 'op-000002', table: 'texts', id: 'profile', base: got.rev, set: {markdown: '', screen: {v: 1, at: '2027-01-01', flagged: 0, stored: false}}}]});
  assert.deepEqual([late.status, late.error], [409, 'move over']);
  assert.equal((await keep('late.pdf', FIRST)).error, 'move over');
  assert.equal((await call({move: FIRST, since: 0})).error, 'move over', 'not even a read');
  assert.equal((await call({since: 0})).changes.find(c => c.table === 'texts').data.markdown, 'the Profile');
  assert.equal((await keep('now.pdf')).status, 200);
});

// The account that moved before the `answers` table existed (its answers are one text page): the step adds an empty table and touches nothing it holds.
test('an account already moved, with its text pages: the next read adds an empty answers table and changes nothing else', async () => {
  const {go, call, objects} = await world();
  await go('begin', FIRST, {to: 'server'});
  await call({move: FIRST, since: 0, ops: [note('op-000001', 'the Profile'), {...note('op-000002', 'Notice: one month'), id: 'answers'}]});
  await go('commit', FIRST, {counts: {...none, texts: 2}});
  const [object] = [...objects.values()], db = (sql, ...args) => object.state.storage.sql.exec(sql, ...args).toArray();
  const newest = db('SELECT MAX(version) AS v FROM schema_migrations')[0].v;
  db('DROP TABLE answers'); db('DELETE FROM schema_migrations WHERE version = ?', newest); object.built = {};   // as the account stands today
  const pages = () => db('SELECT id, rev, data FROM texts ORDER BY id').map(row => ({...row, data: Buffer.from(row.data).toString('base64')}));
  const kept = () => db("SELECT name, value FROM meta WHERE name NOT LIKE 'requests%' ORDER BY name");   // each request is counted there
  const before = pages(), meta = kept();
  const got = await call({since: 0});
  assert.equal(db('SELECT MAX(version) AS v FROM schema_migrations')[0].v, newest);
  assert.equal(db('SELECT COUNT(*) AS n FROM answers')[0].n, 0, 'no answer is made from the page');
  assert.deepEqual(pages(), before);
  assert.deepEqual(kept(), meta);
  assert.deepEqual(got.changes.map(one => [one.table, one.id, one.data.markdown]).sort(), [['texts', 'answers', 'Notice: one month'], ['texts', 'profile', 'the Profile']]);
  assert.equal((await go('state')).state, 'moved');
});
