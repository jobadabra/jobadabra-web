// An allowed phone reading its account's lists (api/store-phone.js), with the real object and the computer's push behind it.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {phoneStore} from '../../../api/store-phone.js';
import {jobCode} from '../../../shared/store/phone-lists.js';
import {move} from '../../../api/store-move.js';
import {sync} from '../../../api/store-sync.js';
import {secretHash} from '../../../shared/device-token.js';
import {COUNTED} from '../../../shared/store/move.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree, VERSIONS} from '../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../shared/store/object.js';
import {LIMITS} from '../../../shared/store/limits.js';

const ROOT = new URL('../../../', import.meta.url);
function d1(folder) {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL(`${folder}/`, ROOT)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`${folder}/${file}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
function bucket() {
  const held = new Map();
  return {held, get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null),
    put: async (n, bytes, {onlyIf} = {}) => { if (onlyIf && held.has(n)) return null; held.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (held.has(n) ? {} : null), delete: async n => { held.delete(n); }, list: async () => ({objects: []})};
}
function storage() {
  const db = new DatabaseSync(':memory:');
  return {db, sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); }};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const ONE = '11111111-2222-4333-8444-555555555555', TWO = '99999999-2222-4333-8444-555555555555';
const SECRET = 'a'.repeat(64), words = {store: 1, sensitive: 1, sending: 0};

async function world() {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', WAITLIST: kv(),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map();
  env.ACCOUNT_STORE = {jurisdiction: where => { assert.equal(where, 'eu'); return {idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, env));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }}; }};
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  for (const install of [ONE, TWO]) {
    env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
    assert.equal((await register(await request(env, install, null, '/api/install-proof'), env)).status, 200);
  }
  return {env, objects};
}
// Each computer's own writer identity (made from its install number here, only so that two installs are two writers).
const writerHeaders = install => ({'x-store-writer': install.replaceAll('-', ''), 'x-store-writer-secret': install.replaceAll('-', '').repeat(2)});
async function request(env, install, body, path = '/api/store/sync', secret = SECRET) {
  return new Request(`https://x${path}`, {method: 'POST', headers: {'x-api-key': `JPF1.${install}.${(await tokenFor(install, env, 'ai')).split('.').at(-1)}`, 'x-device-secret': secret, ...writerHeaders(install)}, body: body && JSON.stringify(body)});
}
const call = async (env, body, install = ONE, versions = words, secret = SECRET) => {
  const answer = await sync(await request(env, install, body, '/api/store/sync', secret), env, versions);
  return {status: answer.status, ...await answer.json()};
};
const yes = env => agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words);
const screen = {v: 1, at: '2026-12-31', flagged: 0, stored: false};
const op = {opId: 'op-000001', table: 'texts', id: 'profile', base: 0, set: {markdown: 'Secret Profile', screen}};

const PHONE = 'p'.repeat(22), KEY = 's'.repeat(43);
const sha = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
async function phoneWorld() {
  const made = await world(), {env} = made;
  env.PHONE_COPY = 'on';
  env.STATS.db.prepare("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at, allowed_at) VALUES (?, ?, ?, 'iPhone', 'x', 'x', 'x', '2999', 'x')").run(PHONE, ONE, await sha(KEY));
  return made;
}
const read = async (env, after = '') => {
  const answer = await phoneStore(new Request(`https://x/api/phone/store?after=${after}`, {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), env, new Date(), words);
  return {status: answer.status, ...await answer.json()};
};
const give = async (env, allow, install = ONE) => {
  const base = await request(env, install, null, '/api/app/phone/store');
  const answer = await phoneStore(new Request(base.url, {method: 'PUT', headers: base.headers, body: JSON.stringify({id: PHONE, allow})}), env, new Date(), words);
  return {status: answer.status, ...await answer.json()};
};
let n = 0;
const push = (table, id, set, urlKey) => ({opId: `op-l${String(n += 1).padStart(6, '0')}`, table, id, urlKey, base: 0, set});
const job = (i, stage) => [push('matches', undefined, {url: `https://jobs.example/${i}`, title: `Role ${i}`, company: 'Example', status: 'Open', fit: 80, first_seen: '2026-12-30', notes: 'a private note'}, `k${i}`),
  ...(stage ? [push('applications', `a${i}`, {url: `https://jobs.example/${i}`, title: `Role ${i}`, company: 'Example', stage, notes: 'a private note', applied_on: stage === 'Applied' ? new Date().toISOString().slice(0, 10) : ''}, `k${i}`)] : [])];

test('off, then only a phone a trusted computer gave the lists to reads them', async () => {
  const {env} = await phoneWorld();
  assert.equal((await read({...env, STORE: 'off'})).status, 404);
  assert.equal((await read({...env, PHONE_COPY: 'off'})).status, 404);
  assert.equal((await read(env)).error, 'no consent');
  await yes(env);
  await call(env, {});
  assert.equal((await read(env)).error, 'not allowed');
  assert.equal((await give(env, true, TWO)).error, 'not connected', 'a phone is given by the computer it is connected to');
  env.STATS.db.prepare('UPDATE phones SET install = ?').run(TWO);
  assert.equal((await give(env, true, TWO)).status, 409, 'connected, but not the computer that writes');
  env.STATS.db.prepare('UPDATE phones SET install = ?').run(ONE);
  assert.equal((await give(env, true)).status, 200);
  assert.equal((await read(env)).status, 200);
});

test('Jobs and Applying come from the records, Focus and the steps from the computer, and nothing private rides along', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const done = await call(env, {ops: [...job(1), ...job(2, 'Saved'), ...job(3, 'Kit ready'), ...job(4, 'Applied'), ...job(5, 'Dismissed'),
    push('texts', 'answers', {salary: 'secret'}), push('lists', 'applying:session-7', {urlKey: 'k3', step: 'needs', mark: '2 answers needed', order: 0}),
    push('lists', 'applying:no-such-job', {urlKey: 'k99', step: 'ready', order: 1}),
    push('lists', 'focus:f1', {title: 'Prepare', kind: 'interview', order: 0}), push('lists', 'lists:meta', {made: '2026-12-31T08:00:00Z', language: 'en', version: 1})]});
  assert.ok(done.results.every(one => one.status === 'ok'), JSON.stringify(done.results));
  await give(env, true);
  const first = await read(env);
  const of = list => first.items.filter(one => one.list === list);
  assert.deepEqual(of('jobs').map(one => [one.role, one.saved]).sort(), [['Role 1', false], ['Role 2', true], ['Role 3', true]]);
  assert.match(of('jobs')[0].id, /^[0-9a-f]{8}$/);
  assert.deepEqual(of('applying').map(one => [one.id, one.step, one.mark]), [[await jobCode('https://jobs.example/3'), 'needs', '2 answers needed'], [await jobCode('https://jobs.example/4'), 'sent', '']]);
  assert.deepEqual(of('focus').map(one => [one.id, one.title]), [['f1', 'Prepare']]);
  assert.deepEqual([first.full, first.language, first.made], [true, 'en', '2026-12-31T08:00:00Z']);
  assert.ok(!/private note|secret/.test(JSON.stringify(first)));
  const again = await read(env, first.rev);
  assert.deepEqual([again.full, again.items, again.rev], [false, [], first.rev]);
});

test('no list row is kept under its own id: a plain hash of a job link there could be matched against public adverts', async () => {
  const {env, objects} = await phoneWorld();
  await yes(env);
  const weak = `focus:${(await sha('followup|https://jobs.example/3')).slice(0, 16)}`, set = {title: 'Follow up', order: 0};
  const first = await call(env, {ops: [push('lists', weak, set), push('lists', 'applying:session-7', {urlKey: 'k3', step: 'needs', order: 0})]});
  assert.deepEqual(first.results.map(one => [one.status, one.id]), [['ok', weak], ['ok', 'applying:session-7']], 'the computer goes on calling a row by its own id');
  const db = [...objects.values()][0].state.storage.db;
  const held = () => db.prepare('SELECT id, deleted FROM lists ORDER BY id').all();
  assert.ok(held().every(row => /^(focus|applying):[0-9a-f]{64}$/.test(row.id)), JSON.stringify(held()));
  const again = await call(env, {ops: [{...push('lists', weak, {...set, title: 'Follow up today'}), base: first.results[0].rev}]});
  assert.equal(again.results[0].status, 'ok');
  assert.equal(held().length, 2, 'the same row, not a second one');
  await give(env, true);
  assert.deepEqual((await read(env)).items.filter(one => one.list === 'focus').map(one => [one.id, one.title]), [[weak.slice('focus:'.length), 'Follow up today']]);
  const gone = await call(env, {ops: [{opId: 'op-delete01', table: 'lists', id: weak, base: again.results[0].rev, delete: true}]});
  assert.equal(gone.results[0].status, 'ok');
  assert.equal(held().filter(row => row.deleted).length, 1);
});

test('a list record holds only what the phone was approved to see', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const bad = [push('lists', 'jobs:1', {role: 'x'}), push('lists', 'focus:1', {title: 'x', salary: '1'}), push('lists', 'applying:1', {mark: 'x'.repeat(301)}), push('lists', 'applying:2', {urlKey: 'x'.repeat(2001)}), push('lists', 'focus:2', {title: {cv: 'x'}})];
  assert.deepEqual((await call(env, {ops: bad})).results.map(one => one.why), Array(5).fill('not for the phone'));
});

test('taking the view back, taking the yes back, and disconnecting each end the reading', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  await call(env, {});
  await give(env, true);
  assert.equal((await give(env, false)).status, 200);
  assert.equal((await read(env)).error, 'not allowed');
  await give(env, true);
  await call(env, {erase: true});
  assert.equal((await read(env)).error, 'no consent');
  env.STATS.db.exec('DELETE FROM phones');
  assert.equal((await read(env)).status, 410);
});

test('the handover asks of the object: a claim, its end, "not sent" and when a computer was seen, only with the yes', async () => {
  const {env} = await world();
  const ask = async body => {
    const answer = await env.ACCOUNT_STORE.jurisdiction('eu').get('acc_a').fetch('https://store/handover', {method: 'POST', body: JSON.stringify({account: 'acc_a', versions: words, ...body})});
    return {status: answer.status, ...await answer.json()};
  };
  assert.equal((await ask({here: ONE})).status, 403);
  await yes(env);
  assert.equal((await ask({away: true})).lastSeen, '');
  assert.ok((await ask({here: ONE})).lastSeen);
  const got = await ask({claim: {urlKey: 'k', writer: 'server', attempt: 'one'}});
  assert.equal(got.ok, true);
  assert.equal((await ask({finish: {urlKey: 'k', claim: got.claim, state: 'unknown'}})).ok, true);
  assert.equal((await ask({notSent: {urlKey: 'k', attempt: 'one'}})).ok, true);
  assert.equal((await ask({claim: {urlKey: 'k', writer: 'mac', by: 'person'}})).ok, true);
  // A server run keeps the store it started on: another one here stops its next step and its claim, but how a Send ended is still recorded.
  const {store} = await ask({away: true});
  assert.match(store, /^[0-9a-f-]{36}$/);
  for (const step of [{away: true}, {claim: {urlKey: 'z', writer: 'server'}}]) assert.deepEqual([(await ask({...step, known: 'another'})).status, (await ask({...step, known: store})).status], [409, 200]);
  assert.equal((await ask({known: 'another', notSent: {urlKey: 'k'}})).status, 200);
});

test('giving a phone the view never lets a computer claim a store it does not name', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const turnOn = async (allow, store) => {
    const base = await request(env, ONE, null, '/api/app/phone/store');
    const answer = await phoneStore(new Request(base.url, {method: 'PUT', headers: base.headers, body: JSON.stringify({id: PHONE, allow, store})}), env, new Date(), words);
    return {status: answer.status, ...await answer.json()};
  };
  assert.equal((await turnOn(true)).error, 'taken', 'no writer yet, no id: the place is not claimed');
  assert.equal((await turnOn(true, 'the-deleted-one')).error, 'store changed');
  const {store} = await call(env, {}, TWO);
  assert.equal((await turnOn(true, store)).error, 'taken', 'the writer is the other computer');
  assert.equal((await turnOn(false, 'the-deleted-one')).status, 200, 'taking back is never refused for an old id');
});

test('with the store named, the first computer may turn a phone on before it has sent anything, and becomes the writer', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const turnOn = async (install, store) => {
    const base = await request(env, install, null, '/api/app/phone/store');
    const answer = await phoneStore(new Request(base.url, {method: 'PUT', headers: base.headers, body: JSON.stringify({id: PHONE, allow: true, store})}), env, new Date(), words);
    return {status: answer.status, ...await answer.json()};
  };
  const {store} = await turnOn(ONE, 'not-this-one');   // the refusal names the store that is here
  assert.equal((await turnOn(ONE, store)).status, 200);
  assert.equal((await call(env, {}, TWO)).error, 'taken', 'the place is that computer\'s now');
  assert.equal((await turnOn(ONE)).status, 200, 'and the writer needs no id');
});

test('an empty store id is a bad request, not a request without one', async () => {
  const {env} = await phoneWorld(), base = await request(env, ONE, null, '/api/app/phone/store');
  const answer = await phoneStore(new Request(base.url, {method: 'PUT', headers: base.headers, body: JSON.stringify({id: PHONE, allow: true, store: ''})}), env, new Date(), words);   // clock: relative only the refusal of the body is asked
  assert.deepEqual([answer.status, (await answer.json()).error], [400, 'bad body']);
});

test('Focus is worked out from the records, in the person\'s time zone or else the phone\'s, behind the same gates', async () => {
  const {env} = await phoneWorld(), now = new Date('2026-12-31T20:00:00Z');
  const focus = async (tz = '', world = env) => {
    const answer = await phoneStore(new Request(`https://x/api/store/focus?tz=${tz}`, {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), world, now, words);
    return {status: answer.status, ...await answer.json()};
  };
  assert.equal((await focus('', {...env, STORE: 'off'})).status, 404);
  assert.equal((await focus()).error, 'no consent');
  await yes(env);
  await call(env, {ops: [push('applications', 'a9', {url: 'https://jobs.example/9', title: 'Role 9', company: 'Example', stage: 'Interview scheduled', next_interview: '2027-01-01T23:30:00Z', notes: 'a private note'}, 'k9')]});
  assert.equal((await focus()).error, 'not allowed');
  await give(env, true);
  const utc = await focus();
  assert.deepEqual([Object.keys(utc).sort(), utc.items.map(one => [one.kind, one.app, one.title])], [['board', 'items', 'ok', 'rev', 'status'], [['prepare', 'a9', 'Prepare for Example']]]);
  assert.match(utc.rev, /^[0-9a-f]{12}$/);
  assert.equal(utc.items[0].due, 'Interview Fri 23:30');
  assert.equal((await focus('Asia/Tokyo')).items[0].due, 'Interview Sat 08:30', 'no zone of the person yet: the phone\'s');
  assert.equal((await focus('Not/AZone')).items[0].due, 'Interview Fri 23:30');
  await call(env, {ops: [push('settings', 'preferences', {time_zone: 'Europe/Zurich'})]});
  assert.equal((await focus('Asia/Tokyo')).items[0].due, 'Interview Sat 00:30', 'the person\'s own zone wins');
  assert.ok(!/private note/.test(JSON.stringify(utc)));
  assert.equal(utc.board.yourMove.items[0].title, 'Prepare for Example', 'the three lists reach the phone through the store and the API');
  await call(env, {ops: [push('events', 'q1', {needs_you: true, kind: 'Reply received', note: 'words from the e-mail', at: '2026-12-31T10:00:00Z'}, 'kq')]});
  assert.ok(!/words from the e-mail/.test(JSON.stringify(await focus())), 'a which-job row never carries the e-mail');
  await call(env, {ops: ['b1', 'b2'].map(id => push('applications', id, {url: `https://jobs.example/${id}`, title: 'Role', company: {toString: 1}, stage: 'Interviewing'}, `k${id}`))});
  const odd = await focus();
  assert.deepEqual([odd.status, odd.items.length > 0, odd.board], [200, true, undefined], 'lists that cannot be built cost only themselves');
});

test('a press is written only once the account has moved, and a sent or prepared job is never reopened from the phone', async () => {
  const {env, objects} = await phoneWorld();
  const act = async (what, job, opId, world = env) => {
    const answer = await phoneStore(new Request('https://x/api/phone/act', {method: 'POST', headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}, body: JSON.stringify({opId, job, what})}), world, new Date('2026-12-31T20:00:00Z'), words);
    return {status: answer.status, ...await answer.json()};
  };
  const [open, sent, ready] = await Promise.all([1, 2, 3].map(i => jobCode(`https://jobs.example/${i}`)));
  assert.equal((await act('save', open, 'press-0001', {...env, STORE: 'off'})).status, 404);
  assert.equal((await act('save', open, 'press-0001')).error, 'no consent');
  await yes(env);
  await call(env, {ops: [...job(1), ...job(2, 'Applied'), ...job(3, 'Kit ready')]});
  assert.equal((await act('save', open, 'press-0001')).error, 'not allowed');
  await give(env, true);
  const held = await act('save', open, 'press-0001');
  assert.deepEqual([held.status, held.error], [409, 'not here'], 'the computer still holds the data');
  const storage = [...objects.values()][0].state.storage;
  const move = state => storage.db.prepare("INSERT INTO meta (name, value) VALUES ('move', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(JSON.stringify({state}));
  move('moving');
  assert.deepEqual([(await act('save', open, 'press-0001')).error], ['moving']);
  move('moved');
  const stages = async () => (await read(env)).items.filter(one => one.list === 'jobs').map(one => [one.role, one.saved]).sort();
  assert.equal((await act('save', open, 'press-0001')).status, 200);
  assert.ok((await stages()).some(([role, saved]) => role === 'Role 1' && saved));
  assert.equal((await act('save', open, 'press-0001')).status, 200, 'the same press again changes nothing');
  for (const [what, code] of [['save', sent], ['unsave', sent], ['dismiss', sent], ['unsave', ready], ['dismiss', ready]]) {
    const refused = await act(what, code, `press-${what}-${code}`);
    assert.deepEqual([refused.status, refused.error], [409, 'sent'], `${what} on a job that is sent or prepared`);
  }
  assert.equal((await act('dismiss', 'ffffffff', 'press-0002')).status, 404);
  assert.equal((await act('apply', open, 'press-0003')).status, 400);
  storage.sql.databaseSize = LIMITS.databaseBytes;
  const full = await act('dismiss', open, 'press-0005');
  assert.deepEqual([full.status, full.error], [503, 'full'], 'a full database takes no new write from the phone either');
  assert.equal((await act('save', open, 'press-0001')).status, 200, 'a press already written is answered as before');
  env.STATS.db.exec('DELETE FROM phones');
  assert.equal((await act('save', open, 'press-0004')).status, 410);
});

test('Save on a job Always on found lands in the database though the computer has not synced it', async () => {
  const {env, objects} = await phoneWorld();
  await yes(env);
  await call(env, {ops: job(1)});
  await give(env, true);
  [...objects.values()][0].state.storage.db.prepare("INSERT INTO meta (name, value) VALUES ('move', ?)").run(JSON.stringify({state: 'moved'}));
  // Always on's own tables, as far as live() asks them.
  env.HOSTED_ALWAYS_ON = 'on'; env.HOSTED_STATE = {head: async () => null, get: async () => null, list: async () => ({objects: []})};
  const real = env.STATS, rows = [{id: 'f1', payload: JSON.stringify({title: 'Found role', company: 'Northwind', url: 'https://jobs.example/found', fit: 80,
    line: 'Fits your platform work.', description: 'What the posting says.', posted: '2026-12-30', salary: 'CHF 120,000', contract: 'Permanent', seniority: 'Senior', languages: 'English'}), at: '2026-12-31T09:00:00Z'}];
  env.STATS = {...real, prepare: text => (/hosted_|pro_accounts|mail_/.test(text)
    ? {bind() { return this; }, first: async () => (/hosted_schedules/.test(text) ? {state: 'on'} : /pro_accounts/.test(text) ? {id: 'acc_a'} : null), all: async () => ({results: /hosted_inbox/.test(text) ? rows : []}), run: async () => ({meta: {}})}
    : real.prepare(text))};
  const answer = await phoneStore(new Request('https://x/api/phone/act', {method: 'POST', headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}, body: JSON.stringify({opId: 'press-0001', job: await jobCode('https://jobs.example/found'), what: 'save'})}), env, new Date('2026-12-31T20:00:00Z'), words);
  assert.equal(answer.status, 200);
  const opened = async () => (await phoneStore(new Request('https://x/api/phone/store?after=', {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), env, new Date('2026-12-31T20:00:00Z'), words).then(said => said.json())).items.find(one => one.list === 'jobs' && one.role === 'Found role');
  const said = one => [one.saved, one.reason, one.about, one.posted, one.salary, one.contract, one.seniority, one.languages];
  const detail = ['Fits your platform work.', 'What the posting says.', '2026-12-30', 'CHF 120,000', 'Permanent', 'Senior', 'English'];
  assert.deepEqual(said(await opened()), [true, ...detail], 'a saved find opens with what Always on read of it');
  const press2 = async (opId, what) => (await phoneStore(new Request('https://x/api/phone/act', {method: 'POST', headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}, body: JSON.stringify({opId, job: await jobCode('https://jobs.example/found'), what})}), env, new Date('2026-12-31T20:00:00Z'), words)).status;
  assert.equal(await press2('press-0009', 'unsave'), 200);
  const listed = (await phoneStore(new Request('https://x/api/phone/store?after=', {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), env, new Date('2026-12-31T20:00:00Z'), words).then(said => said.json())).items;
  assert.ok(listed.some(one => one.list === 'jobs' && one.role === 'Found role' && !one.saved), 'undone Save leaves the find on the list');
  assert.deepEqual(said(await opened()), [false, ...detail], 'and so does one not saved');
  assert.equal(await press2('press-0010', 'save'), 200);
  // The lookup failing: a job in the records is still written, and an unknown one is kept by the phone to try again.
  env.HOSTED_STATE = {}; env.STATS = {...real, prepare: text => { if (/hosted_/.test(text)) throw new Error('down'); return real.prepare(text); }};
  const press = async (opId, link) => (await phoneStore(new Request('https://x/api/phone/act', {method: 'POST', headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}, body: JSON.stringify({opId, job: await jobCode(link), what: 'save'})}), env, new Date('2026-12-31T20:00:00Z'), words)).status;
  assert.deepEqual([await press('press-0002', 'https://jobs.example/1'), await press('press-0003', 'https://jobs.example/unknown')], [200, 503]);
  env.STATS = real; env.HOSTED_ALWAYS_ON = 'off';
  assert.ok((await read(env)).items.some(one => one.list === 'jobs' && one.role === 'Found role' && one.saved));
});

// The same three cases as the computer's builder (jobadabra desktop/test/unit/main/phone-lists.test.js), so the two cannot drift.
const SHARES = [{saved: 89, unsaved: 368, gives: [89, 30]}, {saved: 120, unsaved: 50, gives: [100, 30]}, {saved: 0, unsaved: 140, gives: [0, 100]}];
test('saved jobs never take every place: new matches keep at least 30, the strong ones first', async () => {
  for (const {saved, unsaved, gives} of SHARES) {
    const {env} = await phoneWorld();
    await yes(env);
    const ops = [...Array.from({length: saved}, (_, i) => job(i + 1, 'Saved')).flat(),
      ...Array.from({length: unsaved}, (_, i) => push('matches', undefined, {url: `https://jobs.example/n${i}`, title: `New ${i}`, status: 'Open', fit: i < 5 ? 90 : 10, first_seen: i < 5 ? '2026-12-01' : '2026-12-31'}, `n${i}`))];
    for (let at = 0; at < ops.length; at += 100) assert.ok((await call(env, {ops: ops.slice(at, at + 100)})).results.every(one => one.status === 'ok'));
    await give(env, true);
    const jobs = (await read(env)).items.filter(one => one.list === 'jobs');
    assert.deepEqual([jobs.filter(one => one.saved).length, jobs.filter(one => !one.saved).length], gives, `${saved} saved, ${unsaved} new`);
    assert.equal(jobs.slice(0, 100).filter(one => !one.saved).length, Math.min(gives[1], Math.max(30, 100 - saved)), 'a phone that keeps the first 100 still gets the new ones');
    assert.equal(jobs.filter(one => !one.saved && one.fit === 90).length, Math.min(unsaved, 5), 'an older strong match is not pushed out by newer weak ones');
  }
});

test('a job carries what its posting says, and Applying shows the job\'s current fit', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const url = 'https://jobs.example/1';
  const done = await call(env, {ops: [push('matches', undefined, {url, title: 'Role', status: 'Open', fit: 92, first_seen: '2026-12-30', posting_text: 'What the posting says.', salary: 'CHF 120,000', contract: 'Permanent',
    workload: '100%', seniority: 'Senior', languages: ['English', 'German +'], technologies: ['Go', 'Kubernetes'], responsibilities: 'Run it; Fix it', remote_scope: 'Europe', visa: 'No', on_call: 'Yes', deadline: '2027-01-20'}, 'k1'),
    push('applications', 'a1', {url, title: 'Role', stage: 'Saved', fit: 84}, 'k1'), push('lists', 'applying:s1', {urlKey: 'k1', step: 'ready', order: 0})]});
  assert.ok(done.results.every(one => one.status === 'ok'), JSON.stringify(done.results));
  await give(env, true);
  const items = (await read(env)).items, [one] = items.filter(item => item.list === 'jobs');
  assert.deepEqual([one.about, one.salary, one.contract, one.workload, one.seniority, one.languages, one.technologies, one.does, one.remote, one.visa, one.onCall, one.deadline],
    ['What the posting says.', 'CHF 120,000', 'Permanent', '100%', 'Senior', 'English, German (a plus)', 'Go, Kubernetes', ['Run it', 'Fix it'], 'Europe', 'No', 'Yes', '2027-01-20']);
  assert.equal(items.find(item => item.list === 'applying').fit, 92);
});

// The public repo's shared list (jobadabra desktop/test/unit/main/phone-lists.test.js reads the same file), so the computer's copy and this one choose the same jobs in the same order.
test('the shared list: which jobs go to the phone, and in what order', async () => {
  const {cases} = JSON.parse(readFileSync(new URL('desktop/test/fixtures/phone-jobs-order.json', ROOT), 'utf8'));
  assert.ok(cases?.length >= 2, 'the shared list has its cases');
  for (const {name, jobs, order} of cases) {
    const {env} = await phoneWorld();
    await yes(env);
    const ops = [...jobs].reverse().flatMap((one, i) => [push('matches', undefined, {url: one.url, title: `Role ${i}`, status: 'Open', fit: one.fit, first_seen: one.day}, `o${i}`),
      ...(one.saved ? [push('applications', `o${i}`, {url: one.url, title: `Role ${i}`, stage: 'Saved'}, `o${i}`)] : [])]);
    for (let at = 0; at < ops.length; at += 100) assert.ok((await call(env, {ops: ops.slice(at, at + 100)})).results.every(done => done.status === 'ok'));
    await give(env, true);
    assert.deepEqual((await read(env)).items.filter(one => one.list === 'jobs').map(one => one.link), order, name);
  }
});

// Why (1 Jan 2027): the store object has 128 MB, and the list held thousands of postings at once. Only what chooses is kept, and an unchanged account builds nothing again.
test('many matches: the chosen jobs carry their posting, and the list is built again only after a change', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const ops = Array.from({length: 240}, (_, i) => push('matches', undefined, {url: `https://x.test/${i}`, title: `Role ${i}`, status: 'Open', fit: i % 100, first_seen: '2027-01-01', posting_text: `posting ${i}`}, `o${i}`));
  for (let at = 0; at < ops.length; at += 100) assert.ok((await call(env, {ops: ops.slice(at, at + 100)})).results.every(done => done.status === 'ok'));
  await give(env, true);
  const [one, two] = await Promise.all([read(env), read(env)]);
  const jobs = one.items.filter(item => item.list === 'jobs');
  assert.equal(jobs.length, 100);
  assert.ok(jobs.every(item => item.about === `posting ${item.link.split('/').pop()}`));
  assert.deepEqual(two.items, one.items);
  assert.ok((await call(env, {ops: [push('matches', undefined, {url: 'https://x.test/new', title: 'Newest', status: 'Open', fit: 99, first_seen: '2027-01-02'}, 'new')]})).results[0].status === 'ok');
  assert.equal((await read(env)).items.find(item => item.list === 'jobs').role, 'Newest');
});

// Why (2 Jan 2027, the owner's iPhone after the move): the computer's lists name a job by its match, so its copy said "Perplexity"; the server took the application's "perplexity".
test('Jobs, Applying, Focus and the board name an application\'s company as its match does, whatever the match\'s status', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const urls = ['https://jobs.example/open', 'https://jobs.example/done', 'https://jobs.example/none'];
  await call(env, {ops: [
    push('matches', 'm1', {url: urls[0], title: 'Role', company: 'Perplexity', status: 'Open'}, 'k1'),
    push('matches', 'm2', {url: urls[1], title: 'Role', company: 'Fundamental', status: 'Applied'}, 'k2'),
    push('applications', 'a1', {url: urls[0], title: 'Role', company: 'perplexity', stage: 'Saved'}, 'k1'),
    push('applications', 'a2', {url: urls[1], title: 'Role', company: 'fundamental', stage: 'Saved'}, 'k2'),
    push('applications', 'a3', {url: urls[2], title: 'Role', company: 'herdify', stage: 'Saved'}, 'k3'),
    push('applications', 'a4', {url: 'https://jobs.example/talk', title: 'Role', company: 'northwind', stage: 'Interview scheduled', next_interview: new Date(Date.now() + 3_600_000).toISOString()}, 'k4'),   // clock: relative to Focus, which reads the real clock
    push('matches', 'm4', {url: 'https://jobs.example/talk', title: 'Role', company: 'Northwind', status: 'Applied'}, 'k4'),
    ...['k1', 'k2', 'k3'].map((urlKey, order) => push('lists', `applying:s${order}`, {urlKey, step: 'ready', order})),
  ]});
  await give(env, true);
  const {items} = await read(env), of = list => items.filter(one => one.list === list).map(one => one.company).sort();
  assert.deepEqual(of('applying'), ['Fundamental', 'Perplexity', 'herdify']);
  assert.deepEqual(of('jobs'), ['Fundamental', 'Perplexity', 'herdify']);
  const focus = await (await phoneStore(new Request('https://x/api/store/focus', {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), env, new Date(), words)).json();   // clock: relative beside give(), which stamps rows with the real clock
  const said = JSON.stringify([focus.items, focus.board]);
  assert.ok(/Northwind/.test(JSON.stringify(focus.items)) && !/northwind|perplexity|fundamental/.test(said.replace(/https:[^"]*/g, '')), said);
});

// Why (2 Jan 2027, the owner's iPhone): "Open job" on a Focus row left the app for Chrome, for an application that is in neither Jobs nor Applying.
test('one application has its own page: what its match says, its stage, and no more than the lists show', async () => {
  const {env} = await phoneWorld();
  const page = async app => {
    const answer = await phoneStore(new Request(`https://x/api/store/job?app=${app}`, {headers: {authorization: `Bearer JPH1.${PHONE}.${KEY}`}}), env, new Date(), words);   // clock: relative beside give(), which stamps rows with the real clock
    return {status: answer.status, ...await answer.json()};
  };
  assert.equal((await page('a1')).error, 'no consent');
  await yes(env);
  await call(env, {ops: [
    push('matches', 'm1', {url: 'https://jobs.example/1', title: 'Role', company: 'Northwind', status: 'Applied', fit: 80, posting_text: 'What the posting says.', salary: 'CHF 1', notes: 'a private note'}, 'k1'),
    push('applications', 'a1', {url: 'https://jobs.example/1', title: 'Role', company: 'northwind', stage: 'Interviewing', notes: 'a private note'}, 'k1'),
    push('applications', 'a2', {url: 'https://mail.google.com/mail/u/0/#inbox/abc', title: 'Recruited', company: 'Harbor', stage: 'Recruiter lead'}, 'k2'),
  ]});
  assert.equal((await page('a1')).error, 'not allowed');
  await give(env, true);
  const {job} = await page('a1');
  assert.deepEqual([job.id, job.role, job.company, job.stage, job.about, job.salary, job.fit, job.link], ['a1', 'Role', 'Northwind', 'Interviewing', 'What the posting says.', 'CHF 1', 80, 'https://jobs.example/1']);
  assert.ok(!/private note/.test(JSON.stringify(job)));
  assert.equal((await page('a2')).job.link, '', 'a mail is not the job\'s posting');
  assert.deepEqual([(await page('nothing')).status, (await page('')).status], [404, 400]);
});

test('a job stored under its board code is shown under the employer\'s real name, and stays stored under the code', async () => {
  const {env} = await phoneWorld();
  await yes(env);
  const url = 'https://job-boards.greenhouse.io/ably30/jobs/1';
  env.STATS.db.prepare("INSERT INTO index_feeds (ats, slug, regions, body, generated) VALUES ('greenhouse', 'ably30', '', ?, 'x')").run(JSON.stringify({company: 'Ably30', name: 'Ably (UK)', ats: 'greenhouse', slug: 'ably30'}));
  const row = {url, title: 'Engineer', company: 'Ably30'};
  await call(env, {ops: [push('matches', undefined, {...row, status: 'Open', fit: 80, first_seen: '2026-12-30'}, 'kn'), push('applications', 'an', {...row, stage: 'Applied', applied_on: new Date().toISOString().slice(0, 10)}, 'kn'),   // clock: relative, a sent job leaves Applying some days after the real today
    push('matches', undefined, {url: 'https://jobs.example/9', title: 'Other', company: 'Ably30', status: 'Open', fit: 70, first_seen: '2026-12-30'}, 'ko'),
    push('matches', undefined, {url: 'http://job-boards.greenhouse.io/ably30/jobs/2', title: 'Plain', company: 'Ably30', status: 'Open', fit: 60, first_seen: '2026-12-30'}, 'kp')]});
  await give(env, true);
  const {items} = await read(env);
  assert.deepEqual(items.filter(one => one.list === 'jobs').map(one => [one.role, one.company]), [['Other', 'Ably30'], ['Plain', 'Ably (UK)']]);
  assert.deepEqual(items.filter(one => one.list === 'applying').map(one => one.company), ['Ably (UK)']);
});

// Guard (2 Jan 2027, found by the Phone app session): once the account has moved, the computer's key is refused, so the app gives the phone its view and keeps its Applying steps with its own sign-in.
// Made-up data; the move is a real one through /api/store/move.
test('after a move the signed-in computer gives the phone its view and keeps its steps; its key and other devices are refused; moved back, the key works again', async () => {
  const {env} = await phoneWorld();
  env.DEVICE_SIGNIN = 'owner';
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_b', 'i', 'b@example.com', 'x', 'pro')").run();
  const token = n => `DT1.dev_${String(n).repeat(32)}.${String(n).repeat(64)}`, MAC = token(1), STRANGER = token(2), GONE = token(3);
  for (const [n, account] of [[1, 'acc_a'], [2, 'acc_b']]) env.STATS.db.prepare("INSERT INTO devices VALUES (?, ?, ?, 'mac', 'Demo Mac', 'x', 'x')").run(`dev_${String(n).repeat(32)}`, account, await secretHash(String(n).repeat(64)));
  await yes(env);
  const signed = async (route, who, method, path, body, ...more) => {
    const answer = await route(new Request(`https://x${path}`, {method, headers: {authorization: `Bearer ${who}`}, body: JSON.stringify(body)}), env, ...more);
    return {status: answer.status, ...await answer.json()};
  };
  const moving = (what, moveId, extra = {}) => signed(move, MAC, 'POST', '/api/store/move', {do: what, moveId, ...extra}, words);
  const kept = (ops, who = MAC, extra = {}) => signed(sync, who, 'POST', '/api/store/sync', {ops, ...extra}, words);
  const allow = (who, on = true) => signed(phoneStore, who, 'PUT', '/api/app/phone/store', {id: PHONE, allow: on}, new Date(), words);   // clock: relative beside give() and read(), which stamp rows by the real clock

  assert.equal((await moving('begin', 'move-aaaa')).state, 'moving');
  assert.equal((await kept(job(1, 'Kit ready'), MAC, {move: 'move-aaaa'})).results[1].status, 'ok');
  const counts = {...Object.fromEntries(COUNTED.map(table => [table, 0])), matches: 1, applications: 1};
  assert.equal((await moving('commit', 'move-aaaa', {counts})).state, 'moved');

  assert.deepEqual([(await give(env, true)).error, (await call(env, {ops: []})).error], ['moved', 'moved'], 'the key is refused on both calls');
  assert.deepEqual([(await allow(GONE)).status, (await allow(STRANGER)).status, (await kept([], GONE)).status, (await kept([], STRANGER)).status], [401, 404, 401, 404]);
  assert.equal((await allow(MAC)).status, 200);
  const step = push('lists', 'applying:s1', {step: 'filling', order: 0, urlKey: 'k1'}, 'k1');
  assert.equal((await kept([step])).results[0].status, 'ok');
  const shown = await read(env);
  assert.deepEqual([shown.moved, shown.items.filter(one => one.list === 'applying').map(one => [one.role, one.step])], [true, [['Role 1', 'filling']]]);

  assert.equal((await moving('begin', 'move-bbbb', {to: 'mac'})).state, 'moving');
  assert.equal((await moving('commit', 'move-bbbb', {counts})).state, 'mac');
  assert.equal((await call(env, {ops: []})).status, 200, 'the old way again');
  assert.equal((await give(env, true)).status, 200, 'and once it has synced, as before a move, its key gives the view too');
});
