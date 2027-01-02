// Guard: the account's data opens to a signed-in device and to nobody else: without a token check a stranger could read a person's CV and letters.
// Plays /api/store/sync, /file and /consent with a device's token through the real object. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {consent} from '../../../api/store-consent.js';
import {file} from '../../../api/store-file.js';
import {sync} from '../../../api/store-sync.js';
import {phoneStore} from '../../../api/store-phone.js';
import {move} from '../../../api/store-move.js';
import {COUNTED} from '../../../shared/store/move.js';
import {secretHash} from '../../../shared/device-token.js';
import {tellOwner} from '../../../shared/store/notice.js';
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
const tokenOf = (n, secret) => `DT1.dev_${String(n).repeat(32)}.${secret.repeat(64)}`;

async function world() {
  const env = {STORE: 'owner', DEVICE_SIGNIN: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, env));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})};
  for (const id of ['acc_a', 'acc_b']) env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES (?, ?, 'a@example.com', 'x', 'pro')").run(id, id);
  const add = async (n, account, kind, secret) => env.STATS.db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?)').run(`dev_${String(n).repeat(32)}`, account, await secretHash(secret.repeat(64)), kind, `Demo ${kind}`, NOW.toISOString(), NOW.toISOString());
  await add(1, 'acc_a', 'mac', 'a'); await add(2, 'acc_a', 'iphone', 'b'); await add(3, 'acc_b', 'mac', 'c');
  const ask = async (route, token, init) => {
    const answer = await route(new Request('https://x/api/store/x', {...init, headers: {authorization: `Bearer ${token}`, ...init.headers}}), env, ...(route === consent ? [NOW, words] : [words]));
    return {status: answer.status, ...(answer.headers.get('content-type')?.includes('json') ? await answer.json() : {bytes: await answer.text()})};
  };
  const yes = token => ask(consent, token, {method: 'PUT', body: JSON.stringify({kind: 'store', version: 1})});
  const call = (token, body) => ask(sync, token, {method: 'POST', body: JSON.stringify(body)});
  const moved = async (token, moveId = 'move-0001') => {
    const go = body => ask(move, token, {method: 'POST', body: JSON.stringify({moveId, ...body})});
    assert.equal((await go({do: 'begin'})).state, 'moving');
    assert.equal((await go({do: 'commit', counts: Object.fromEntries(COUNTED.map(table => [table, 0]))})).state, 'moved');
  };
  return {env, ask, yes, call, moved, objects};
}
const MAC = tokenOf(1, 'a'), PHONE = tokenOf(2, 'b'), OTHER = tokenOf(3, 'c');
const note = (opId, markdown, base = 0) => ({opId, table: 'texts', id: 'profile', base, set: {markdown, screen: {v: 1, at: '2027-01-01', flagged: 0, stored: false}}});

test('two devices of the account both write and read; nothing of it without the yes', async () => {
  const {call, yes, moved} = await world();
  assert.equal((await call(MAC, {since: 0})).error, 'no consent');
  assert.equal((await yes(MAC)).status, 200);
  assert.equal((await call(MAC, {since: 0})).error, 'not here');
  await moved(MAC);
  assert.equal((await call(MAC, {ops: [note('op-000001', 'one')]})).results[0].status, 'ok');
  const seen = await call(PHONE, {since: 0});
  assert.equal(seen.changes.find(c => c.table === 'texts').data.markdown, 'one');
  assert.equal((await call(PHONE, {ops: [{opId: 'op-000002', table: 'settings', id: 'fill_switches', base: 0, set: {on: true}}]})).results[0].status, 'ok');
});

test('a wrong secret, a signed-out device, another account\'s device and the switch off: nothing is read or written', async () => {
  const {env, call, yes} = await world();
  await yes(MAC);
  assert.deepEqual([(await call(tokenOf(1, 'f'), {since: 0})).status, (await call(OTHER, {since: 0})).status], [401, 404]);
  env.STATS.db.prepare('DELETE FROM devices WHERE id = ?').run(`dev_${'2'.repeat(32)}`);
  assert.equal((await call(PHONE, {since: 0})).error, 'signed out');
  env.DEVICE_SIGNIN = 'off';
  assert.equal((await call(MAC, {since: 0})).status, 401);
  assert.equal((await yes(MAC)).status, 401);
});

test('files, and deleting everything, work with the token', async () => {
  const {env, ask, call, yes, moved} = await world();
  await yes(MAC);
  await moved(MAC);
  const form = new FormData();
  form.set('name', 'cv/assets/photo.png'); form.set('file', new Blob(['bytes']));
  const kept = await ask(file, MAC, {method: 'POST', body: form});
  assert.equal(kept.status, 200, JSON.stringify(kept));
  assert.equal((await ask(file, PHONE, {method: 'POST', body: JSON.stringify({action: 'get', id: kept.id})})).bytes, 'bytes');
  // Why (1 Jan 2027): a moved account's only copy is here, so erasing waits until everything is back on a computer (shared/store/only-copy.js).
  assert.deepEqual([(await call(PHONE, {erase: true})).status, env.STORE_FILES.held.size], [409, 1]);
  const back = body => ask(move, MAC, {method: 'POST', body: JSON.stringify({moveId: 'move-back', ...body})});
  await back({do: 'begin', to: 'mac'});
  assert.equal((await back({do: 'commit', counts: {...Object.fromEntries(COUNTED.map(table => [table, 0])), files: 1}})).state, 'mac');
  const gone = await call(PHONE, {erase: true});
  assert.equal(gone.status, 200, JSON.stringify(gone));
  assert.equal(env.STORE_FILES.held.size, 0);
});

test('no write before the yes, and a signed-out token is refused on push, pull, file and consent', async () => {
  const {env, ask, call, yes, moved} = await world();
  assert.equal((await call(MAC, {ops: [note('op-000001', 'early')]})).error, 'no consent');
  await yes(MAC);
  await moved(MAC);
  assert.equal((await call(MAC, {since: 0})).changes.length, 0);
  env.STATS.db.prepare('DELETE FROM devices WHERE id = ?').run(`dev_${'1'.repeat(32)}`);
  const form = new FormData();
  form.set('name', 'cv.pdf'); form.set('file', new Blob(['bytes']));
  for (const answer of [await call(MAC, {ops: [note('op-000002', 'late')]}), await call(MAC, {since: 0}), await ask(file, MAC, {method: 'POST', body: form}), await yes(MAC)]) assert.equal(answer.status, 401, JSON.stringify(answer));
});

test('the mail about deleted data reaches the account also when the device\'s row is gone by then', async () => {
  const {env} = await world(), sent = [];
  Object.assign(env, {MAIL: 'on', EMAIL: {send: async mail => { sent.push(mail); return {messageId: 'x'}; }}});
  env.STATS.db.prepare('DELETE FROM devices WHERE id = ?').run(`dev_${'1'.repeat(32)}`);
  await tellOwner(env, 'store-deleted', `dev_${'1'.repeat(32)}`, NOW, 'acc_a');
  assert.equal(sent.length, 1);
});

test('a device of a kind nobody placed is refused, and a mail for a device with no account given is an error said aloud', async () => {
  const {env, call, yes, moved} = await world();
  await yes(MAC);
  await moved(MAC);
  env.STATS.db.prepare("UPDATE devices SET kind = 'watch' WHERE id = ?").run(`dev_${'2'.repeat(32)}`);
  assert.equal((await call(PHONE, {ops: [note('op-000001', 'x')]})).error, 'unknown device kind');
  assert.equal((await call(MAC, {since: 0})).changes.length, 0);
  const logged = [], real = console.error;
  console.error = text => logged.push(text);
  try { await tellOwner(env, 'store-deleted', `dev_${'1'.repeat(32)}`, NOW); } finally { console.error = real; }
  assert.match(logged.join(), /no account given/);
});

test('after the move a signed-in device gives a phone the lists, for a phone any computer of the account connected', async () => {
  const {env, ask, yes, moved} = await world();
  await yes(MAC);
  await moved(MAC);
  env.PHONE_COPY = 'on';
  const give = async id => { const answer = await phoneStore(new Request('https://x/api/app/phone/store', {method: 'PUT', headers: {authorization: `Bearer ${MAC}`}, body: JSON.stringify({id, allow: true})}), env, NOW, words); return {status: answer.status, ...await answer.json()}; };
  assert.equal((await give('ph_1')).error, 'not connected');
  env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES ('11111111-2222-4333-8444-555555555555', 'acc_a', 'x', 'x')").run();
  env.STATS.db.prepare("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at, allowed_at) VALUES ('ph_1', '11111111-2222-4333-8444-555555555555', 'x', 'iPhone', 'x', 'x', 'x', 'x', 'x')").run();
  assert.equal((await give('ph_1')).status, 200);
});

test('a phone is never handed a private answer, nor a value kept of one', async () => {
  const {ask, call, moved} = await world();
  words.store = 4;   // the words that cover private answers
  try {
    assert.equal((await ask(consent, MAC, {method: 'PUT', body: JSON.stringify({kind: 'store', version: 4})})).status, 200);
    await moved(MAC);
    const answer = (opId, id, value, extra = {}) => ({opId, table: 'answers', id, base: 0, set: {question: 'Q', value, private: id === 'health'}, ...extra});
    const made = (await call(MAC, {ops: [answer('op-ans-01', 'notice', 'one month'), answer('op-ans-02', 'health', 'HEALTH-ONE')]})).results;
    await call(MAC, {ops: [answer('op-ans-03', 'health', 'HEALTH-TWO')]});   // stale: kept as the losing value
    assert.deepEqual(made.map(one => one.status), ['ok', 'ok']);
    const mine = await call(MAC, {since: 0}), seen = await call(PHONE, {since: 0});
    assert.ok(JSON.stringify(mine.changes).includes('HEALTH-ONE') && JSON.stringify(mine.changes).includes('HEALTH-TWO'));
    assert.ok(JSON.stringify(seen.changes).includes('one month'));
    assert.ok(!JSON.stringify(seen.changes).includes('HEALTH'), 'nothing of it on a phone');
    assert.equal(seen.rev, mine.rev);
  } finally { words.store = 1; }
});
