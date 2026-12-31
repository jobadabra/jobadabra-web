// The Always on download (api/hosted-export.js): the computer's secret and a mailed code, to the address from before a recent change; a few a day; nothing secret in the file.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tokenFor} from '../../../shared/guard.js';
import {schedule, startRun} from '../../../shared/hosted.js';
import {register} from '../../../shared/install-proof.js';
import {forgetOld, remember} from '../../../shared/address-history.js';
import {address} from '../../../api/account-email.js';
import {config, state} from '../../../api/hosted-state.js';
import {EXPORTS_PER_DAY, WORDS, start, take} from '../../../api/hosted-export.js';

const DIR = new URL('../../../db/migrations/', import.meta.url);
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text), batch: async list => Promise.all(list.map(one => one.run()))};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => new Uint8Array(m.get(k)).buffer} : null),
  head: async k => (m.has(k) ? {} : null), delete: async k => { m.delete(k); }, list: async () => ({objects: [], truncated: false})}; };
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const now = new Date('2026-10-16T10:00:00Z'), SECRET = 'a'.repeat(64), INSTALL = 'install-aaaa1';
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
  await state(new Request('https://x', {method: 'PUT', headers: {authorization: `Bearer ${run.token}`}, body: 'db'}), env, now);
  await config(new Request('https://x', {method: 'PUT', headers: key, body: JSON.stringify({search: {}, profile: 'private words'})}), env, now);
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
  assert.deepEqual([status, got.config.profile, got.email, got.computers.length, atob(got.stateTgzBase64), got.schedule.state, got.notIncluded.length > 0], [200, 'private words', 'anna@example.com', 1, 'db', 'on', true]);
  assert.ok(!JSON.stringify(got).includes(INSTALL));   // no computer's number in the file
  assert.deepEqual(await ask(take, {code: code()}), refusal('expired'));   // used once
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
  assert.deepEqual(await ask(start, {}, undefined, {...env, WAITLIST: undefined}), refusal('later'));
});
