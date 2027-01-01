// The Always on download (api/hosted-export.js): the computer's secret and a mailed code, to the address from before a recent change; a few a day; nothing secret in the file.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {gunzipSync, gzipSync} from 'node:zlib';
import {tokenFor} from '../../../shared/guard.js';
import {schedule, startRun} from '../../../shared/hosted.js';
import {register} from '../../../shared/install-proof.js';
import {KEPT_DAYS} from '../../../shared/hosted-kept.js';
import {forgetOld, remember} from '../../../shared/address-history.js';
import {write} from '../../../shared/hosted-storage.js';
import {address} from '../../../api/account-email.js';
import {config, state} from '../../../api/hosted-state.js';
import {EXPORTS_PER_DAY, WORDS, start, take} from '../../../api/hosted-export.js';
import {MAX_TRIES} from '../../../shared/address-codes.js';
import {streamed} from '../../../shared/export-databases.js';

const DIR = new URL('../../../db/migrations/', import.meta.url);
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text), batch: async list => Promise.all(list.map(one => one.run()))};
}
const r2 = () => { const m = new Map(), notes = new Map(), object = k => ({customMetadata: notes.get(k), arrayBuffer: async () => new Uint8Array(m.get(k)).buffer});
  return {m, put: async (k, v, options) => { m.set(k, new Uint8Array(v)); notes.set(k, options?.customMetadata); }, get: async k => (m.has(k) ? object(k) : null),
    head: async k => (m.has(k) ? object(k) : null), delete: async k => { m.delete(k); }, list: async () => ({objects: [], truncated: false})}; };
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const now = new Date('2026-10-16T10:00:00Z'), SECRET = 'a'.repeat(64), INSTALL = 'install-aaaa1';
/** One tar entry as Python writes it. `type`: '0' a file, 'x' a pax block about the next one. */
function entry(name, content, type = '0') {
  const body = Buffer.from(content), block = Buffer.alloc(512);
  block.write(name.slice(0, 100), 0);
  block.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  block.fill(' ', 148, 156);
  block.write(type, 156);
  block.write('ustar\u000000', 257);
  block.write(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([block, body, Buffer.alloc((512 - body.length % 512) % 512)]);
}
const pax = (key, value) => { let n = 0, line; do { line = `${n} ${key}=${value}\n`; n = Buffer.byteLength(line); } while (line !== `${n} ${key}=${value}\n`); return entry('./PaxHeaders/x', line, 'x'); };
const tgz = (...entries) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
/** -> {name: content} of a tar.gz. */
function untar(bytes) {
  const tar = gunzipSync(bytes), found = {};
  for (let at = 0, named = null; tar[at];) {
    const name = tar.toString('utf8', at, at + 100).split('\0')[0], size = parseInt(tar.toString('utf8', at + 124, at + 135), 8), type = String.fromCharCode(tar[at + 156]);
    const content = tar.toString('utf8', at + 512, at + 512 + size);
    if (type === 'x') named = content.match(/ path=([^\n]*)\n/)?.[1] || named;
    else { found[named || name] = content; named = null; }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return found;
}
const LARGE = 'row '.repeat(100_000), LONG = `data/${'n'.repeat(120)}.sqlite`;
// The cloud run's data folder as it is packed: a database, what the engine keeps beside it, and a long name.
const STATE = tgz(pax('mtime', '1700000000.5'), entry('data/jobs.sqlite', LARGE), entry('data/site_tokens.json', '{"recipes":{"value":"SITE-TOKEN"}}'), entry('data/install_id', 'RUN-INSTALL\n'),
  pax('path', 'data/site_tokens.json'), entry('data/x.sqlite', 'SITE-TOKEN'), pax('path', LONG), entry(LONG.slice(0, 100), 'long'), entry('data/jobs.sqlite-wal', 'log'),
  pax('path', 'data/after.sqlite'), entry('././@LongLink', 'a/link/target', 'K'), entry('data/short', 'kept under its own name'),
  entry('config/notes.sqlite', 'not of data'), entry('data/../x.sqlite', 'outside'));
const post = (body, headers) => new Request('https://x/api/hosted/export', {method: 'POST', headers, body: JSON.stringify(body || {})});

const days = n => new Date(now.getTime() + n * 86400000), LONG_AGO = days(-40).toISOString();
async function setup({confirmed = LONG_AGO} = {}) {
  const mails = [];
  const env = {MAIL: 'on', STATS: d1(), HOSTED_STATE: r2(), WAITLIST: kv(), STATS_SALT: 'salt', HOSTED_KEK: 'kek-for-tests', HOSTED_ALWAYS_ON: 'on', HOSTED_EXPORT: 'on',
    EMAIL: {send: async mail => { mails.push(mail); return {messageId: 'm'}; }}};
  const key = {'x-api-key': `JPF1.${INSTALL}.${await tokenFor(INSTALL, env, 'ai')}`}, mine = {...key, 'x-device-secret': SECRET};
  await schedule(new Request('https://x/s', {method: 'PUT', headers: key, body: JSON.stringify({on: true, email: 'anna@example.com'})}), env, now);
  if (confirmed) env.STATS.db.prepare('UPDATE pro_accounts SET email_confirmed_at = ?').run(confirmed);
  const run = await startRun(env, env.STATS.db.prepare('SELECT * FROM hosted_schedules').get(), now);
  await state(new Request('https://x', {method: 'PUT', headers: {authorization: `Bearer ${run.token}`}, body: STATE}), env, now);
  await config(new Request('https://x', {method: 'PUT', headers: key, body: JSON.stringify({search: {target_roles: ['analyst'], board_discovery_keywords: ['data'], sources: [{api_key: 'SEARCH-KEY'}], telegramToken: 'BOT-TOKEN'}, profile: 'private words'})}), env, now);
  await register(new Request('https://x/api/install-proof', {method: 'POST', headers: mine}), env, now);
  const account = env.STATS.db.prepare('SELECT id FROM pro_accounts').get().id;
  const sent = () => mails.filter(mail => /download your data/.test(mail.subject));
  const code = () => sent().at(-1).text.match(/\b\d{6}\b/)[0];
  const ask = async (fn, body, headers = mine, e = env, at = now) => { const got = await fn(post(body, headers), e, at); return [got.status, await got.json()]; };
  return {env, key, mine, account, mails, sent, code, ask};
}
const refusal = name => { const [status, code, error] = WORDS[name]; return [status, {ok: false, code, error}]; };

test('with the secret and the mailed code the person gets the file, and it says what is not in it', async () => {
  const {ask, code, sent} = await setup();
  assert.deepEqual(await ask(start, {}), [200, {ok: true, minutes: 10, to: 'a***@example.com'}]);
  assert.equal(sent().length, 1);
  assert.deepEqual(await ask(take, {code: '000000' === code() ? '111111' : '000000'}), refusal('wrong'));
  const [status, got] = await ask(take, {code: code()});
  assert.deepEqual([status, got.config.profile, got.email, got.computers.length, got.schedule.state, got.notIncluded.length > 0], [200, 'private words', 'anna@example.com', 1, 'on', true]);
  assert.deepEqual(untar(Buffer.from(got.stateTgzBase64, 'base64')), {'data/jobs.sqlite': LARGE, [LONG]: 'long', 'data/jobs.sqlite-wal': 'log', 'data/after.sqlite': 'kept under its own name'});
  assert.deepEqual(got.config.search, {target_roles: ['analyst'], board_discovery_keywords: ['data'], sources: [{}]});
  assert.ok(!JSON.stringify(got).includes(INSTALL));   // no computer's number in the file
  assert.deepEqual(await ask(take, {code: code()}), refusal('expired'));   // used once
});

test('the file has the profile another computer replaced while it is kept, and it too takes the mailed code', async () => {
  const {env, key, account, ask, code} = await setup();
  const other = {'x-api-key': `JPF1.install-bbbb2.${await tokenFor('install-bbbb2', env, 'ai')}`};
  env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES ('install-bbbb2', ?, 'x', 'x')").run(account);
  const push = async (headers, profile, replace) => (await config(new Request('https://x', {method: 'PUT', headers, body: JSON.stringify({search: {telegramToken: 'BOT-TOKEN'}, profile, replace})}), env, now)).status;
  assert.equal(await push(other, 'second words', true), 200);
  await ask(start, {});
  const [status, got] = await ask(take, {code: code()});
  assert.deepEqual([status, got.config.profile, got.previousConfig.config.profile, got.previousConfig.config.search.telegramToken], [200, 'second words', 'private words', undefined]);
  await ask(start, {}, undefined, env, days(KEPT_DAYS));
  assert.equal((await ask(take, {code: code()}, undefined, env, days(KEPT_DAYS)))[1].previousConfig, undefined);
});

test('the switch: off, on, or one account only', async () => {
  const {env, ask, account, sent} = await setup();
  for (const value of ['off', undefined, 'acc_someone_else']) assert.deepEqual(await ask(start, {}, undefined, {...env, HOSTED_EXPORT: value}), refusal('paused'), String(value));
  assert.equal(sent().length, 0);
  assert.equal((await ask(start, {}, undefined, {...env, HOSTED_EXPORT: account}))[0], 200);
});

test('no code and no file without the computer’s own secret', async () => {
  const {env, key, ask, sent} = await setup();
  for (const fn of [start, take]) {
    assert.deepEqual(await ask(fn, {}, key), refusal('register'));
    assert.deepEqual(await ask(fn, {}, {...key, 'x-device-secret': 'b'.repeat(64)}), refusal('other'));
    assert.equal((await ask(fn, {}, {'x-api-key': 'JPF1.nobody1.bad'}))[0], 401);
  }
  env.STATS.db.exec('DELETE FROM install_proof');
  assert.deepEqual(await ask(start, {}), refusal('register'));
  assert.equal(sent().length, 0);
});

const change = (env, key, at = now) => address(new Request('https://x/api/account/email', {method: 'PUT', headers: key, body: JSON.stringify({email: 'other@example.net'})}), env, at, async () => new Response('{}'));
const rows = env => env.STATS.db.prepare('SELECT * FROM install_addresses').all();

test('a change of address is remembered whatever the switch says, encrypted, and does not get the code', async () => {
  const {env, key, ask, sent} = await setup();
  assert.equal((await change({...env, HOSTED_EXPORT: 'off'}, key)).status, 200);
  assert.ok(rows(env).length && !JSON.stringify(rows(env)).includes('anna@example.com'));
  env.STATS.db.exec(`UPDATE pro_accounts SET email_confirmed_at = '${now.toISOString()}'`);   // the new one confirmed
  assert.equal((await ask(start, {}))[1].to, 'a***@example.com');
  assert.equal(sent().at(-1).to, 'anna@example.com');
  await forgetOld(env, days(31));
  assert.equal(rows(env).length, 0);
});

test('a change from an address that was never confirmed leaves nobody to send to', async () => {
  const {env, key, ask} = await setup({confirmed: false});
  assert.deepEqual(await ask(start, {}), refusal('address'));
  await change(env, key);
  env.STATS.db.exec(`UPDATE pro_accounts SET email_confirmed_at = '${now.toISOString()}'`);
  assert.deepEqual(await ask(start, {}), refusal('unsure'));
});

test('in the first 30 days only an older confirmation proves an address; an account the owner opened by name was checked', async () => {
  const {env, account, ask, sent} = await setup({confirmed: days(-3).toISOString()});
  await forgetOld(env, now);
  assert.deepEqual(await ask(start, {}), refusal('unsure'));
  assert.equal((await ask(start, {}, undefined, {...env, HOSTED_EXPORT: account}))[0], 200);
  assert.equal((await ask(start, {}, undefined, env, days(31)))[0], 200);   // by then the history would have shown a change
  assert.equal(sent().length, 2);
  const old = await setup();
  await forgetOld(old.env, now);
  assert.equal((await old.ask(start, {}))[0], 200);
});

test('a few files a day, and nothing goes when the count cannot be kept', async () => {
  const {env, ask, code} = await setup();
  for (let i = 0; i < EXPORTS_PER_DAY; i++) { await ask(start, {}); assert.equal((await ask(take, {code: code()}))[0], 200, `file ${i + 1}`); }
  assert.deepEqual(await ask(take, {code: code()}), refusal('day'));
  assert.deepEqual(await ask(start, {}), refusal('day'));
  env.STATS.db.exec('DROP TABLE export_days');
  assert.deepEqual(await ask(start, {}), refusal('later'));
});

const filesToday = (env, account) => env.STATS.db.prepare('SELECT files FROM export_days WHERE account = ?').get(account)?.files || 0;

test('a saved search that cannot be read costs none of the day\'s files and says to ask for a new code', async () => {
  const {env, ask, code, account} = await setup();
  const broken = {...env, HOSTED_STATE: {...env.HOSTED_STATE, get: async () => { throw new Error('storage down'); }}};
  await ask(start, {});
  assert.deepEqual(await ask(take, {code: code()}, undefined, broken), refusal('again'));
  assert.equal(filesToday(env, account), 0);
  assert.deepEqual(await ask(take, {code: code()}), refusal('expired'));   // used up, on the safe side
  await ask(start, {});
  assert.equal((await ask(take, {code: code()}))[0], 200);
  assert.equal(filesToday(env, account), 1);
});

test('a saved search in another shape is never passed through', async () => {
  for (const bad of [Buffer.from('db SITE-TOKEN'), gzipSync('SITE-TOKEN'.repeat(100)), gzipSync(entry('data/jobs.sqlite', LARGE).subarray(0, 900))]) {
    const {env, ask, code, account} = await setup();
    await write(env, account, 'state.tgz', new Uint8Array(bad));
    await ask(start, {});
    assert.deepEqual(await ask(take, {code: code()}), refusal('again'));
  }
});

test('one code hands out one file, also when it is sent twice at once', async () => {
  const {env, ask, code, account} = await setup();
  await ask(start, {});
  const both = await Promise.all([ask(take, {code: code()}), ask(take, {code: code()})]);
  assert.deepEqual(both.map(([status]) => status).sort(), [200, 400]);
  assert.equal(filesToday(env, account), 1);
});

test('the saved search sent in pieces is the same base64 however the pieces are cut', async () => {
  const bytes = new Uint8Array(1000).map((_, i) => (i * 7) % 256);
  for (const sizes of [[1], [2], [4], [1, 2, 4], [5, 1, 1, 3]]) {
    const pieces = [];
    for (let at = 0, i = 0; at < bytes.length; at += sizes[i++ % sizes.length]) pieces.push(bytes.slice(at, at + sizes[i % sizes.length]));
    const source = new ReadableStream({start(out) { for (const piece of pieces) out.enqueue(piece); out.close(); }});
    assert.equal(await new Response(streamed('<', source, '>')).text(), `<${Buffer.from(bytes).toString('base64')}>`, String(sizes));
  }
});

// Why (1 Jan 2027, review of #931): the limits were read, then the mail awaited, then written back: 10 starts at once sent 10 mails, and reset the wrong tries.
test('calls sent at once get no more codes and no more tries than one after the other', async () => {
  const {ask, code, sent} = await setup();
  const starts = await Promise.all(Array.from({length: 10}, () => ask(start, {})));
  assert.deepEqual([sent().length, starts.filter(([status]) => status === 200).length, starts.filter(([, got]) => got.code === 'wait').length], [5, 5, 5]);
  const wrong = '000000' === code() ? '111111' : '000000';
  const guesses = await Promise.all(Array.from({length: 20}, () => ask(take, {code: wrong})));
  assert.equal(guesses.filter(([, got]) => got.code === 'wrong-code').length, MAX_TRIES);
  assert.deepEqual(await ask(take, {code: code()}), refusal('locked'));
});

test('a start beside wrong guesses does not give the guesses back', async () => {
  const {ask, code, env} = await setup();
  await ask(start, {});
  const wrong = '000000' === code() ? '111111' : '000000';
  await Promise.all([ask(start, {}), ...Array.from({length: MAX_TRIES}, () => ask(take, {code: wrong}))]);
  assert.equal(env.STATS.db.prepare('SELECT tries FROM address_codes').get().tries, MAX_TRIES);
  assert.deepEqual(await ask(start, {}), refusal('locked'));
});

test('a mail that did not go costs none of the day’s codes and leaves the code before it', async () => {
  const {ask, code, env, sent} = await setup();
  await ask(start, {});
  const before = code(), broken = {...env, EMAIL: {send: async () => { throw new Error('down'); }}};
  for (let i = 0; i < 10; i++) assert.equal((await ask(start, {}, undefined, broken))[0], 503);
  assert.equal(env.STATS.db.prepare('SELECT sent FROM address_codes').get().sent, 1);
  assert.equal((await ask(take, {code: before}))[0], 200);
  assert.equal(sent().length, 1);
});
