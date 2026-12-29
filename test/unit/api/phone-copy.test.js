// Guard: privacy, safety — without it a phone nobody allowed could get a person's jobs or the key to them, a disconnected or lost phone could go on reading, or a copy could stay on our server after "Delete everything" (api/phone-copy.js).
// Everyone and every job here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {after, before, test} from 'node:test';
import {MAX_PHONES, phoneCopy, sweepPhones} from '../../../api/phone-copy.js';
import {tokenFor} from '../../../shared/guard.js';
import {SECRET_HEADER, register} from '../../../shared/install-proof.js';
import {PHONE} from '../../../admin/api-list/phone.js';
import {misfit} from '../../../shared/shape.js';

// Every answer this file gets has the shape the endpoint list says (admin/api-list/phone.js).
function fits(base, method, path, given) {
  const out = PHONE.find(one => one.path === base + path.split('?')[0]).shape[method].out;
  assert.equal(misfit(out, given), null, `${method} ${path}: the answer does not have the listed shape`);
}

const ME = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555', T0 = new Date('2026-12-24T10:00:00Z');
const MINE = 'a1'.repeat(32), THEIRS = 'b2'.repeat(32);   // the secrets two computers made for themselves
const MINUTE = 60_000, DAY = 86400_000, at = ms => new Date(T0.getTime() + ms);
const real = {log: console.log, error: console.error}, said = [];
before(() => { for (const name of ['log', 'error']) console[name] = (...line) => { if (!/ExperimentalWarning/.test(line[0])) said.push(line.join(' ')); }; });
after(() => Object.assign(console, real));

function site(extra = {}) {
  const db = new DatabaseSync(':memory:'), files = new Map();
  db.exec(readFileSync(new URL('../../../db/migrations/0191_phone_copy.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../../../db/migrations/0192_install_proof.sql', import.meta.url), 'utf8'));
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  const statement = (sql, args = []) => ({bind: (...given) => statement(sql, given), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args).map(row => ({...row}))}), first: async () => { const row = db.prepare(sql).get(...args); return row ? {...row} : null; }});
  const w = {db, files, now: T0, hook: null};
  w.env = {PHONE_COPY: 'on', STATS_SALT: 'salt', STATS: {prepare: sql => statement(sql), batch: async list => { const done = []; for (const one of list) done.push(await one.run()); return done; }},
    HOSTED_STATE: {put: async (key, bytes) => { files.set(key, {bytes: new Uint8Array(bytes), uploaded: w.now}); await w.hook?.(); }, get: async key => (files.has(key) ? {arrayBuffer: async () => files.get(key).bytes.slice().buffer} : null),
      delete: async keys => { if (w.storeDown) throw new Error('store down'); for (const key of [keys].flat()) files.delete(key); },
      list: async ({prefix, cursor}) => { const keys = [...files.keys()].filter(key => key.startsWith(prefix)).sort(), from = Number(cursor || 0); return {objects: keys.slice(from, from + 2).map(key => ({key, uploaded: files.get(key).uploaded})), truncated: from + 2 < keys.length, cursor: String(from + 2)}; }}, ...extra};
  const send = async (base, method, path, body, headers) => { const reply = await phoneCopy(new Request(`https://x${base}${path}`, {method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)}), w.env, w.now); const given = await reply.json(); if (reply.ok) fits(base, method, path, given); return {status: reply.status, ...given}; };
  // A computer registers its secret before its first call, as the app does. `secret`: '' sends the key alone.
  w.key = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, w.env, 'ai')}`});
  w.computer = async (method, path, body, install = ME, secret = MINE) => {
    const headers = {...await w.key(install), ...(secret ? {[SECRET_HEADER]: secret} : {})};
    if (secret === MINE) assert.equal((await register(new Request('https://x/api/install-proof', {method: 'POST', headers}), w.env, w.now)).status, 200);
    return send('/api/app/phone/', method, path, body, headers);
  };
  w.phone = (token, method, path, body) => send('/api/phone/', method, path, body, token ? {authorization: `Bearer ${token}`} : {});
  w.count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  w.asks = async (install = ME, model = 'iPhone 16') => { const {link} = await w.computer('POST', 'link', {agreed: 1}, install); return w.phone('', 'POST', 'ask', {link, pledge: 'cGxlZGdl', model}); };
  w.shows = async (install = ME) => { const one = await w.asks(install); await w.computer('PUT', 'phones', {id: one.id, hello: 'aGVsbG8='}, install); await w.phone(one.phone, 'POST', 'keys', {keys: 'a2V5cw=='}); return one; };
  w.allowed = async (install = ME) => { const one = await w.shows(install); assert.equal((await w.computer('PUT', 'phones', {id: one.id, lock: 'bG9jaw==', key: 'key-0001'}, install)).status, 200); return one; };
  w.copies = (n = 1, more = {}, install = ME) => w.computer('PUT', 'copy', {n, key: 'key-0001', copy: `bG9ja2Vk${n}`, ...more}, install);
  return w;
}
const nothingLeft = w => { for (const table of ['phone_yes', 'phone_links', 'phones', 'phone_copies', 'phone_presses']) assert.equal(w.count(table), 0, table); assert.equal(w.files.size, 0); };

test('each side has its own address: neither is served under the other\'s', async () => {
  const w = site(), status = async path => (await phoneCopy(new Request(`https://x${path}`, {method: 'POST'}), w.env, w.now)).status;
  assert.deepEqual([await status('/api/phone/link'), await status('/api/app/phone/ask')], [404, 404]);
});

test('a phone gets nothing before Allow: no copy, no lock, and it can leave no press', async () => {
  const w = site();
  await w.allowed(); await w.copies();
  const {phone, id} = await w.asks();
  for (const step of ['asked', 'answered', 'shown']) {
    const mine = await w.phone(phone, 'GET', 'me');
    assert.equal(mine.state, step);
    assert.ok(!('lock' in mine) && !('key' in mine));
    assert.deepEqual(await w.phone(phone, 'GET', 'lists'), {status: 403, ok: false, error: 'not allowed'});
    assert.equal((await w.phone(phone, 'POST', 'press', {id: 'press-0001', body: 'eA=='})).status, 403);
    if (step === 'asked') await w.computer('PUT', 'phones', {id, hello: 'aGVsbG8='});
    if (step === 'answered') await w.phone(phone, 'POST', 'keys', {keys: 'a2V5cw=='});
  }
  assert.equal((await w.computer('PUT', 'phones', {id, lock: 'bG9jaw==', key: 'key-0001'})).status, 200);
  assert.equal((await w.phone(phone, 'GET', 'lists')).copy, 'bG9ja2Vk1');
});
test('the steps go one way, each once: the phone never shows its keys before the computer\'s, and none is changed after', async () => {
  const w = site(), {phone, id} = await w.asks();
  assert.equal((await w.phone(phone, 'POST', 'keys', {keys: 'a2V5cw=='})).status, 409, 'keys before the hello');
  assert.equal((await w.computer('PUT', 'phones', {id, lock: 'bG9jaw==', key: 'key-0001'})).status, 409, 'Allow before the keys');
  await w.computer('PUT', 'phones', {id, hello: 'aGVsbG8='});
  assert.equal((await w.computer('PUT', 'phones', {id, hello: 'b3RoZXI='})).status, 409);
  await w.phone(phone, 'POST', 'keys', {keys: 'a2V5cw=='});
  assert.equal((await w.phone(phone, 'POST', 'keys', {keys: 'b3RoZXI='})).status, 409);
  const [seen] = (await w.computer('GET', 'phones')).phones;
  assert.deepEqual([seen.pledge, seen.hello, seen.keys, seen.model, seen.allowed], ['cGxlZGdl', 'aGVsbG8=', 'a2V5cw==', 'iPhone 16', null]);
});
test('the code works once, for ten minutes, only after the person\'s yes, and only the newest one', async () => {
  const w = site();
  assert.equal((await w.computer('POST', 'link', {})).status, 403);
  const old = await w.computer('POST', 'link', {agreed: 1}), fresh = await w.computer('POST', 'link', {agreed: 1}), use = link => w.phone('', 'POST', 'ask', {link, pledge: 'cGxlZGdl'});
  assert.equal((await use(old.link)).status, 410);
  assert.equal((await use(fresh.link)).status, 200);
  assert.equal((await use(fresh.link)).status, 410);
  const late = await w.computer('POST', 'link', {agreed: 1});
  w.now = at(11 * MINUTE);
  assert.equal((await use(late.link)).status, 410);
});
test('a request nobody allows ends after ten minutes, and a new one takes the place of the old', async () => {
  const w = site(), first = await w.shows(), second = await w.shows();
  assert.equal((await w.phone(first.phone, 'GET', 'me')).status, 410);
  assert.deepEqual((await w.computer('GET', 'phones')).phones.map(one => one.id), [second.id]);
  w.now = at(11 * MINUTE);
  assert.equal((await w.computer('PUT', 'phones', {id: second.id, lock: 'bG9jaw==', key: 'key-0001'})).status, 409);
  assert.equal((await w.phone(second.phone, 'GET', 'me')).status, 410);
});
test('at most three phones, also when two requests are allowed at the same moment', async () => {
  const w = site();
  for (let n = 1; n < MAX_PHONES; n++) await w.allowed();
  const last = await w.shows();
  w.db.exec("INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, allowed_at, seen_at) SELECT 'x', install, 's', 'm', 'p', asked_at, ends_at, asked_at, seen_at FROM phones LIMIT 1");
  assert.equal((await w.computer('PUT', 'phones', {id: last.id, lock: 'bG9jaw==', key: 'key-0001'})).status, 409);
  assert.deepEqual(await w.computer('POST', 'link', {agreed: 1}), {status: 409, ok: false, error: 'too_many'});
});
test('one copy: a new one takes the place of the old with its new key for the phones that stay, and an older one is refused', async () => {
  const w = site(), a = await w.allowed(), b = await w.allowed();
  await w.copies(5);
  await w.computer('DELETE', `phones?id=${a.id}`);
  assert.equal((await w.copies(6, {key: 'key-0002', locks: {[b.id]: 'bmV3'}})).status, 200);
  assert.equal(w.files.size, 1);
  const got = await w.phone(b.phone, 'GET', 'lists');
  assert.deepEqual([got.n, got.key, got.lock, got.copy], [6, 'key-0002', 'bmV3', 'bG9ja2Vk6']);
  assert.deepEqual(await w.phone(b.phone, 'GET', 'lists?after=6'), {status: 200, ok: true, n: 6, same: true});
  assert.deepEqual(await w.copies(6), {status: 409, ok: false, error: 'older', n: 6});
  assert.equal(w.files.size, 1);
  await w.copies(7, {key: 'key-0003'});
  assert.equal((await w.phone(b.phone, 'GET', 'lists')).lock, null, 'a lock of another key is not handed out as this one\'s');
});
test('an older upload that finishes late never takes the newer copy\'s file away', async () => {
  const w = site(), a = await w.allowed();
  w.hook = async () => { w.hook = null; await w.copies(9); };
  assert.equal((await w.copies(8)).status, 409);
  assert.equal((await w.phone(a.phone, 'GET', 'lists')).copy, 'bG9ja2Vk9');
  assert.equal(w.files.size, 1);
});
test('a disconnected phone is refused at once; with the last one go the copy and the waiting presses', async () => {
  const w = site(), a = await w.allowed(), b = await w.allowed();
  await w.copies(); await w.phone(a.phone, 'POST', 'press', {id: 'press-0001', body: 'eA=='});
  assert.equal((await w.computer('DELETE', `phones?id=${a.id}`)).status, 200);
  assert.deepEqual(await w.phone(a.phone, 'GET', 'lists'), {status: 410, ok: false, error: 'disconnected'});
  assert.deepEqual([w.count('phone_presses'), w.count('phone_copies'), w.files.size], [0, 1, 1]);
  assert.equal((await w.phone(b.phone, 'DELETE', 'me')).status, 200);
  assert.deepEqual([w.count('phones'), w.count('phone_copies'), w.files.size], [0, 0, 0]);
  assert.deepEqual(await w.copies(2), {status: 409, ok: false, error: 'no phone'});
  assert.equal(w.files.size, 0);
});
test('"Delete everything" leaves nothing, also while the switch is off, asked twice, or with a copy just arriving', async () => {
  const w = site(), a = await w.allowed();
  await w.copies(); await w.phone(a.phone, 'POST', 'press', {id: 'press-0001', body: 'eA=='}); await w.computer('POST', 'link', {agreed: 1});
  w.hook = async () => { w.hook = null; await w.computer('DELETE', 'all'); };
  assert.equal((await w.copies(2)).status, 409);
  nothingLeft(w);
  await w.allowed(); await w.copies(3);
  w.env.PHONE_COPY = 'off';
  assert.equal((await w.computer('GET', 'phones')).status, 404);
  for (let n = 0; n < 2; n++) assert.equal((await w.computer('DELETE', 'all')).status, 200);
  nothingLeft(w);
});
test('"owner" opens it for the owner\'s install alone, computer and phone; for everybody else it answers as if it were off', async () => {
  const w = site(); w.env.PHONE_COPY = 'owner'; w.env.READY_OWNER = ME;
  await w.allowed(); await w.copies(); assert.equal(w.count('phones'), 1);
  for (const [method, path, body] of CALLS) assert.deepEqual(await w.computer(method, path, body, OTHER), {status: 404, ok: false, error: 'not found'}, `${method} ${path}`);
  assert.equal((await w.computer('DELETE', 'all', undefined, OTHER)).status, 200, 'deleting stays open to all');
  assert.equal(w.count('phones'), 1);
  for (const owner of [undefined, '', 'x', OTHER]) { w.env.READY_OWNER = owner; assert.equal((await w.computer('GET', 'phones')).status, 404, `${owner}`); }
});
test('a phone whose computer it is no longer on for gets nothing, keeps its connection, and can still disconnect', async () => {
  const w = site(), {phone} = await w.allowed(); await w.copies();
  w.env.PHONE_COPY = 'owner'; w.env.READY_OWNER = OTHER;
  for (const path of ['me', 'lists']) assert.equal((await w.phone(phone, 'GET', path)).status, 404);
  assert.equal(w.count('phones'), 1); assert.equal((await w.phone(phone, 'DELETE', 'me')).status, 200); assert.equal(w.count('phones'), 0);
});
test('a delete the store refuses is never answered as done, and the next one finishes it', async () => {
  const w = site();
  await w.allowed(); await w.copies();
  w.storeDown = true;
  await assert.rejects(w.computer('DELETE', 'all'));
  w.storeDown = false;
  assert.equal((await w.computer('DELETE', 'all')).status, 200);
  nothingLeft(w);
});
test('another person\'s computer and a wrong secret reach nothing', async () => {
  const w = site(), a = await w.allowed();
  await w.copies(); await w.phone(a.phone, 'POST', 'press', {id: 'press-0001', body: 'eA=='});
  assert.deepEqual((await w.computer('GET', 'phones', undefined, OTHER)).phones, []);
  assert.deepEqual((await w.computer('GET', 'presses', undefined, OTHER)).presses, []);
  await w.computer('DELETE', `phones?id=${a.id}`, undefined, OTHER); await w.computer('DELETE', 'all', undefined, OTHER);
  await w.computer('POST', 'presses', {done: [{phone: a.id, id: 'press-0001'}]}, OTHER);
  assert.deepEqual([w.count('phones'), w.count('phone_copies'), w.count('phone_presses')], [1, 1, 1]);
  const [tag, id, secret] = a.phone.split('.'), wrong = secret.slice(0, -1) + (secret.endsWith('A') ? 'B' : 'A');
  for (const token of ['', `${tag}.${id}.${wrong}`, `${tag}.${id}`]) assert.equal((await w.phone(token, 'GET', 'lists')).status, 410);
  assert.equal((await phoneCopy(new Request('https://x/api/app/phone/phones'), w.env, w.now)).status, 401);
});
test('a press waits once for the computer and goes when it is collected', async () => {
  const w = site(), a = await w.allowed(), leave = (id, body = 'eA==') => w.phone(a.phone, 'POST', 'press', {id, body});
  for (const id of ['press-0001', 'press-0001', 'press-0002']) assert.equal((await leave(id)).status, 200);
  assert.deepEqual((await w.computer('GET', 'presses')).presses.map(({phone, id, body}) => [phone, id, body]), [[a.id, 'press-0001', 'eA=='], [a.id, 'press-0002', 'eA==']]);
  await w.computer('POST', 'presses', {done: [{phone: a.id, id: 'press-0001'}]});
  assert.deepEqual((await w.computer('GET', 'presses')).presses.map(one => one.id), ['press-0002']);
  assert.equal((await leave('press-0003', 'not locked: Office Assistant')).status, 400);
});
test('by age: presses 14 days, the copy 30, a phone not seen 90, a lost file an hour', async () => {
  const w = site(), a = await w.allowed();
  await w.copies(); await w.phone(a.phone, 'POST', 'press', {id: 'press-0001', body: 'eA=='});
  w.files.set(`phone/${ME}/0-lost`, {bytes: new Uint8Array(1), uploaded: T0});
  await sweepPhones(w.env, at(MINUTE)); assert.equal(w.files.size, 2);
  await sweepPhones(w.env, at(2 * 3600_000)); assert.deepEqual([w.files.size, w.count('phone_presses'), w.count('phone_copies')], [1, 1, 1]);
  await sweepPhones(w.env, at(15 * DAY)); assert.deepEqual([w.count('phone_presses'), w.count('phone_copies')], [0, 1]);
  w.now = at(31 * DAY); assert.equal((await w.phone(a.phone, 'GET', 'lists')).n, 0, 'too old to hand out, even before the clean-up');
  await sweepPhones(w.env, w.now); assert.deepEqual([w.files.size, w.count('phone_copies'), w.count('phones')], [0, 0, 1]);
  await sweepPhones(w.env, at(130 * DAY)); assert.equal(w.count('phones'), 0);
});
test('no secret is stored as it is, only locked text is taken, and nothing is logged', async () => {
  const w = site(), {link} = await w.computer('POST', 'link', {agreed: 1}), a = await w.phone('', 'POST', 'ask', {link, pledge: 'cGxlZGdl', model: '<b>Alex\'s "iPhone"</b>'});
  const next = await w.computer('POST', 'link', {agreed: 1});
  const rows = JSON.stringify([w.db.prepare('SELECT * FROM phones').all(), w.db.prepare('SELECT * FROM phone_links').all()]);
  for (const secret of [link, next.link, a.phone.split('.')[2]]) assert.ok(!rows.includes(secret));
  assert.equal(w.db.prepare('SELECT model FROM phones').get().model, 'bAlexs iPhoneb');
  await w.allowed();
  for (const copy of [{title: 'Office Assistant'}, 'Office Assistant at Practice Co', '']) assert.equal((await w.copies(1, {copy})).status, 400);
  assert.deepEqual(await w.computer('PUT', 'copy', '{"copy": Office Assistant'), {status: 400, ok: false, error: 'bad request'});
  assert.equal((await w.copies(1, {copy: 'A'.repeat(1_600_000)})).status, 400);
  assert.deepEqual(said, []);
});

const CALLS = [['POST', 'link', {agreed: 1}], ['GET', 'phones'], ['PUT', 'phones', {id: 'x'.repeat(22), hello: 'aGVsbG8='}], ['PUT', 'copy', {n: 9, key: 'key-0001', copy: 'bG9ja2Vk'}], ['GET', 'presses'], ['POST', 'presses', {done: []}]];
test('the key alone opens none of the computer\'s calls: only the computer that registered its secret does', async () => {
  const w = site();
  for (const [method, path, body] of CALLS) assert.deepEqual([(await w.computer(method, path, body, ME, '')).status, (await w.computer(method, path, body, ME, '')).code], [403, 'register'], `${method} ${path}: nobody registered yet`);
  assert.deepEqual([w.count('phone_links'), w.count('phone_yes'), w.files.size], [0, 0, 0], 'a refused call leaves nothing');
  await w.allowed(); await w.copies();
  for (const [method, path, body] of CALLS) {
    const alone = await w.computer(method, path, body, ME, ''), other = await w.computer(method, path, body, ME, THEIRS);
    assert.deepEqual([alone.status, alone.code, other.status, other.code], [403, 'register', 403, 'other-computer'], `${method} ${path}`);
    assert.ok(alone.error && other.error && !('phones' in other) && !('link' in other) && !('presses' in other));
  }
  assert.equal((await w.computer('GET', 'phones')).copy.n, 1, 'the refused copy did not replace the kept one');
});
test('the store that holds the secrets does not answer: refused with "later", never let in', async () => {
  const w = site(), prepare = w.env.STATS.prepare;
  await w.allowed();
  w.env.STATS.prepare = sql => { if (/FROM install_proof/.test(sql)) throw new Error('down'); return prepare(sql); };
  const reply = await w.computer('GET', 'phones', undefined, ME, THEIRS);
  assert.deepEqual([reply.status, reply.code], [503, 'later']);
});
test('deleting asks for the key alone: a computer that lost its secret can still end everything, but nobody without the key can', async () => {
  const w = site(), {id} = await w.allowed(); await w.copies();
  assert.equal((await phoneCopy(new Request('https://x/api/app/phone/all', {method: 'DELETE'}), w.env, w.now)).status, 401);
  assert.equal(w.count('phones'), 1);
  assert.equal((await w.computer('DELETE', `phones?id=${id}`, undefined, ME, '')).status, 200);
  assert.equal(w.count('phones'), 0);
  assert.equal((await w.computer('DELETE', 'all', undefined, ME, THEIRS)).status, 200);
  nothingLeft(w);
});
