// Signing a device in with a mailed code (api/device.js, shared/device-token.js): the limits, who gets a code, the credential and signing out. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {DEVICES_MAX, HOURLY, device} from '../../../api/device.js';
import {remember} from '../../../shared/address-history.js';
import {deviceOf} from '../../../shared/device-token.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {addrOf} from '../../../shared/mail.js';

const DIR = new URL('../../../db/migrations/', import.meta.url);
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...v) => statement(sql, v), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args).map(row => ({...row}))}), first: async () => { const row = db.prepare(sql).get(...args); return row ? {...row} : null; }});
  return {db, prepare: sql => statement(sql)};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const NOW = new Date('2027-01-01T10:00:00Z'), EMAIL = 'a@example.com', later = hours => new Date(NOW.getTime() + hours * 3600000);

async function world() {
  const mails = [];
  const env = {DEVICE_SIGNIN: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', MAIL: 'on', STATS: d1(), HOSTED_KEK: 'kek-for-tests', STATS_SALT: 'salt', WAITLIST: kv(), EMAIL: {send: async mail => { mails.push(mail); return {messageId: 'm'}; }}};
  for (const [id, mail] of [['acc_a', EMAIL], ['acc_b', 'b@example.com']])
    env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, email_confirmed_at, created_at, plan) VALUES (?, ?, ?, ?, 'x', 'pro')").run(id, await addrOf(mail), mail, later(-2400).toISOString());
  const call = async (path, body, {method = 'POST', token, ip = '10.0.0.1', now = NOW} = {}) => {
    const answer = await device(new Request(`https://x${path}`, {method, headers: {'cf-connecting-ip': ip, ...(token && {authorization: `Bearer ${token}`})}, ...(method !== 'GET' && {body: JSON.stringify(body || {})})}), env, now);
    return {status: answer.status, ...(answer.status === 404 && path !== '/api/device' ? {} : await answer.json())};
  };
  const code = () => /\b\d{6}\b/.exec(mails.at(-1).text)[0];
  const signIn = async (kind = 'mac', opts = {}) => {
    const {ask} = await call('/api/device/start', {email: EMAIL}, opts);
    return call('/api/device/verify', {email: EMAIL, code: code(), ask, kind, name: 'Demo Mac'}, opts);
  };
  return {env, mails, call, code, signIn};
}

test('switched off, there are no such routes', async () => {
  const {env, call, mails} = await world();
  env.DEVICE_SIGNIN = 'off';
  assert.equal((await call('/api/device/start', {email: EMAIL})).status, 404);
  assert.equal(mails.length, 0);
});

test('a code signs a device in; its token names the account, and only its hash is kept', async () => {
  const {env, signIn, mails} = await world();
  const got = await signIn();
  assert.deepEqual([got.status, got.account], [200, 'acc_a']);
  assert.equal(mails.length, 2);   // the code, then the word that a device signed in
  const me = await deviceOf(new Request('https://x', {headers: {authorization: `Bearer ${got.token}`}}), env);
  assert.deepEqual(me, {state: 'ok', device: got.device, account: 'acc_a', kind: 'mac'});
  assert.ok(!JSON.stringify(env.STATS.db.prepare('SELECT * FROM devices').all()).includes(got.token.split('.').at(-1)));
  const wrong = await deviceOf(new Request('https://x', {headers: {authorization: `Bearer ${got.token.slice(0, -1)}${got.token.endsWith('0') ? '1' : '0'}`}}), env);
  assert.equal(wrong.state, 'out');
});

test('an unknown address, another account while only the owner may, and a recently changed address get the same answer and no code', async () => {
  const {env, call, mails} = await world();
  const same = async email => { const {status, ok, minutes, ask} = await call('/api/device/start', {email}); assert.deepEqual([status, ok, minutes, ask.length, mails.map(m => m.to)], [200, true, 10, 32, []], email); };
  await same('nobody@example.com');
  await same('b@example.com');
  env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES ('i', 'acc_a', 'x', 'x')").run();   // the history is kept per computer, and the one that changes an address is one
  await remember(env, 'acc_a', NOW);
  env.STATS.db.prepare("UPDATE pro_accounts SET email = 'new@example.com', email_hash = ? WHERE id = 'acc_a'").run(await addrOf('new@example.com'));
  await same('new@example.com');
  assert.equal(mails.length, 0);
});

test('a wrong code counts; after five the code is locked, and only who asked can spend a try', async () => {
  const {call, code} = await world();
  const {ask} = await call('/api/device/start', {email: EMAIL});
  const wrong = code() === '000000' ? '111111' : '000000', send = (given, more = {}) => call('/api/device/verify', {email: EMAIL, code: given, ask, kind: 'mac', name: 'x', ...more});
  for (let i = 0; i < 7; i++) assert.equal((await send(wrong, {ask: 'f'.repeat(32)})).error, 'expired');
  for (let i = 0; i < 5; i++) assert.equal((await send(wrong)).error, 'wrong');
  assert.deepEqual([(await send(code())).status, (await send(code())).error], [429, 'locked']);
});

test('per hour: codes per address, codes per network, and tries per network', async () => {
  const {env, call} = await world();
  const ask = (email, ip = '10.0.0.1', now = NOW) => call('/api/device/start', {email}, {ip, now});
  for (let i = 0; i < HOURLY.startAddress; i++) assert.equal((await ask(EMAIL, `10.0.1.${i}`)).status, 200);
  assert.equal((await ask(EMAIL, '10.0.1.99')).status, 429);
  assert.equal((await ask(EMAIL, '10.0.1.99', later(1))).status, 200);
  assert.equal(env.STATS.db.prepare('SELECT COUNT(DISTINCT hour) AS n FROM device_asks').get().n, 1);   // the hour before has aged out
  for (let i = 0; i < HOURLY.startNetwork; i++) assert.equal((await ask(`p${i}@example.com`, '10.0.2.1')).status, 200);
  assert.equal((await ask('one-more@example.com', '10.0.2.1')).status, 429);
  const tried = () => call('/api/device/verify', {email: EMAIL, code: '1', ask: 'f'.repeat(32), kind: 'mac', name: 'x'}, {ip: '10.0.3.1'});
  for (let i = 0; i < HOURLY.verifyNetwork; i++) assert.notEqual((await tried()).status, 429);
  assert.equal((await tried()).status, 429);
});

test('the list, signing one out, another account\'s device is not to be signed out, and no more than the most', async () => {
  const {env, call, signIn} = await world();
  const first = await signIn(), second = await signIn('iphone');
  const list = await call('/api/device', null, {method: 'GET', token: first.token});
  assert.deepEqual(list.devices.map(d => [d.kind, d.this]), [['mac', true], ['iphone', false]]);
  env.STATS.db.prepare("INSERT INTO devices VALUES ('dev_other', 'acc_b', 'h', 'mac', 'n', 'x', 'x')").run();
  assert.equal((await call('/api/device', {id: 'dev_other'}, {method: 'DELETE', token: first.token})).status, 404);
  assert.equal((await call('/api/device', {id: second.device}, {method: 'DELETE', token: first.token})).status, 200);
  assert.equal((await call('/api/device', null, {method: 'GET', token: second.token})).error, 'signed out');
  assert.equal((await call('/api/device', null, {method: 'GET'})).offered, false);   // only the owner may, and this asks without a proven install
  for (let i = 1; i < DEVICES_MAX; i++) env.STATS.db.prepare("INSERT INTO devices VALUES (?, 'acc_a', 'h', 'mac', 'n', 'x', 'x')").run(`dev_${i}`);
  const full = await signIn('windows', {now: later(2)});
  assert.deepEqual([full.status, full.error, full.devices.length, Object.keys(full.devices[0]).sort()], [409, 'devices', DEVICES_MAX, ['name', 'seen']]);
});

test('a database that does not answer is "later", never "signed out"', async () => {
  const {env, call, signIn} = await world();
  const {token} = await signIn();
  env.STATS = {prepare: () => { throw new Error('down'); }};
  assert.deepEqual(await call('/api/device', null, {method: 'GET', token}), {status: 503, ok: false, error: 'later'});
});

test('start answers before it looks anyone up or mails, so its time tells nobody who has an account', async () => {
  const {env, mails} = await world(), later_ = [];
  let release;
  env.EMAIL = {send: () => new Promise(done => { release = () => { mails.push(1); done({messageId: 'm'}); }; })};
  const answer = await device(new Request('https://x/api/device/start', {method: 'POST', body: JSON.stringify({email: EMAIL})}), env, NOW, {waitUntil: work => later_.push(work)});
  assert.deepEqual([answer.status, mails.length, later_.length], [200, 0, 1]);
  while (!release) await new Promise(done => setImmediate(done));
  release();
  await later_[0];
  assert.equal(mails.length, 1);
});

test('sign-in is offered to a proven computer of the owner only, while only the owner may', async () => {
  const {env} = await world();
  const install = '11111111-2222-4333-8444-555555555555';
  env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
  const headers = {'x-api-key': `JPF1.${install}.${(await tokenFor(install, env, 'ai')).split('.').at(-1)}`, 'x-device-secret': 'a'.repeat(64)};
  await register(new Request('https://x/api/install-proof', {method: 'POST', headers}), env);
  const ask = async () => (await device(new Request('https://x/api/device', {headers}), env, NOW)).json();
  assert.equal((await ask()).offered, true);
  env.STORE_OWNER_ACCOUNT = 'acc_b';
  assert.equal((await ask()).offered, false);
});

test('a database that does not answer while asking whether sign-in is offered is "later", never "not offered"', async () => {
  const {env} = await world();
  const real = env.STATS.prepare.bind(env.STATS);
  env.STATS.prepare = sql => { if (/install_proof|pro_devices|pro_accounts/.test(sql)) throw new Error('down'); return real(sql); };
  const headers = {'x-api-key': `JPF1.11111111-2222-4333-8444-555555555555.${(await tokenFor('11111111-2222-4333-8444-555555555555', env, 'ai')).split('.').at(-1)}`, 'x-device-secret': 'a'.repeat(64)};
  const answer = await device(new Request('https://x/api/device', {headers}), env, NOW);
  assert.deepEqual([answer.status, (await answer.json()).error], [503, 'later']);
});

const NOTICE = 'A new device signed in to Jobadabra';
const notices = mails => mails.filter(mail => mail.subject === NOTICE);

test('a signed-in device is told to the proven address once, in the account\'s time zone, with no link that signs anything out', async () => {
  const {env, signIn, mails, call, code} = await world();
  env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES ('inst1', 'acc_a', 'x', 'x')").run();
  env.STATS.db.prepare("INSERT INTO daily_lists (install, at, tz, came_at, parts) VALUES ('inst1', ?, 'Europe/Zurich', 'x', '[]')").run(NOW.toISOString());
  assert.equal((await signIn()).status, 200);
  const [mail, more] = notices(mails);
  assert.equal(more, undefined);
  assert.equal(mail.to, EMAIL);
  assert.ok(mail.text.includes('Demo Mac signed in to your account on 1 January 2027, 11:00. If this was you, there is nothing to do. If not, open Settings → Always on → Devices on a device you trust and sign it out.'), mail.text);
  assert.ok(!/\/api\/|sign-?out|token=/i.test(mail.html + mail.text));
  // The same code again makes no device and no second word.
  const {ask} = await call('/api/device/start', {email: EMAIL});
  const digits = code();
  await call('/api/device/verify', {email: EMAIL, code: digits, ask, kind: 'mac', name: 'Demo Mac'});
  await call('/api/device/verify', {email: EMAIL, code: digits, ask, kind: 'mac', name: 'Demo Mac'});
  assert.equal(notices(mails).length, 2);
});

test('a device name carries no link and no markup into the mail; without a known zone the time says UTC', async () => {
  const {call, code, mails} = await world();
  const {ask} = await call('/api/device/start', {email: EMAIL});
  await call('/api/device/verify', {email: EMAIL, code: code(), ask, kind: 'iphone', name: '<a href=x>http://evil.example.com/pay</a>'});
  const [mail] = notices(mails);
  assert.ok(!/evil\.|\.com\/pay|http:\/\/evil|<a href=x/i.test(mail.text + mail.html), mail.text);
  assert.ok(mail.text.includes('1 January 2027, 10:00 UTC'), mail.text);
});

test('a mail that fails, or that takes long, does not hold up or fail the sign-in', async () => {
  const {env, call, code} = await world();
  const {ask} = await call('/api/device/start', {email: EMAIL});
  const digits = code(), waiting = [];
  env.EMAIL = {send: () => new Promise((_, no) => setTimeout(() => no(new Error('provider down')), 20))};
  const answer = await device(new Request('https://x/api/device/verify', {method: 'POST', body: JSON.stringify({email: EMAIL, code: digits, ask, kind: 'mac', name: 'Demo Mac'})}), env, NOW, {waitUntil: work => waiting.push(work)});
  assert.equal(answer.status, 200);
  assert.equal(waiting.length, 1);
  await Promise.all(waiting);
});

test('the word is in the account\'s saved language, whatever the signing device says', async () => {
  const {env, call, code, mails} = await world();
  env.STATS.db.prepare("UPDATE pro_accounts SET notification_language = 'de' WHERE id = 'acc_a'").run();
  const {ask} = await call('/api/device/start', {email: EMAIL, language: 'fr'});
  await call('/api/device/verify', {email: EMAIL, code: code(), ask, kind: 'mac', name: 'Demo Mac', language: 'fr'});
  assert.equal(mails.at(-1).subject, 'Ein neues Gerät hat sich bei Jobadabra angemeldet');
});

test('wrong codes answer the same whether or not the address may sign in, and only the real one is mailed', async () => {
  const {env, call, code, mails} = await world();
  const told = async (email, ip) => {
    const {ask} = await call('/api/device/start', {email}, {ip});
    const typed = email === EMAIL && code() === '000000' ? '111111' : '000000';
    const send = async (more = {}, opts = {}) => { const {status, error} = await call('/api/device/verify', {email, code: typed, ask, kind: 'mac', name: 'x', ...more}, {ip, ...opts}); return `${status} ${error}`; };
    const heard = [await send({ask: 'f'.repeat(32)}), await send({}, {now: later(1)})];
    for (let i = 0; i < 7; i++) heard.push(await send());
    return heard;
  };
  const real = await told(EMAIL, '10.0.0.1');
  assert.deepEqual(real, ['400 expired', '400 expired', ...Array(5).fill('400 wrong'), '429 locked', '429 locked']);
  assert.deepEqual(await told('nobody@example.com', '10.0.0.2'), real);
  assert.deepEqual(await told('b@example.com', '10.0.0.3'), real);
  assert.deepEqual(mails.map(m => m.to), [EMAIL]);
  assert.equal(env.STATS.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 0);
});

test('a typed address stays no longer than its day: any later ask removes it, the account\'s own row stays', async () => {
  const {env, call} = await world();
  const bound = () => env.STATS.db.prepare('SELECT bound FROM address_codes ORDER BY bound').all().map(row => row.bound);
  const ask = (email, now) => call('/api/device/start', {email}, {now});
  await ask('nobody@example.com', new Date('2027-01-01T23:55:00Z'));
  await ask(EMAIL, new Date('2027-01-01T23:56:00Z'));
  await ask('other@example.com', new Date('2027-01-02T00:01:00Z'));
  assert.deepEqual(bound(), ['', '', 'acc_a'], 'a code still running past midnight is kept, like the real one');
  await ask(EMAIL, later(48));
  assert.deepEqual(bound(), ['acc_a']);
});
