// Joining an address another install already uses (api/pro-signin.js joinStart, joinVerify): the mailed code proves the person reads that inbox; then this install gets the address's mail. Fake sender only.
// Why (13 Dec 2026, owner): he typed his own address in Settings → Notifications and was refused, because an older install of his held it; the sign-in by code was for Pro accounts only and is hidden while PRO_PLAN is "promo".
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {address, notify} from '../../../api/account-email.js';
import {JOINS_PER_DAY, JOIN_ADDRESSES_PER_DAY, MAX_TRIES, joinStart, joinVerify, start} from '../../../api/pro-signin.js';
import {tokenFor} from '../../../shared/guard.js';
import {inbox, schedule} from '../../../shared/hosted.js';
import {createAccount, link} from '../../../shared/pro.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0002_telemetry.sql', '0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_mail.sql', '0084_pro_codes.sql', '0085_mail_held.sql', '0170_join_asks.sql', '0135_mail_on.sql', '0141_notification_language.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  const statement = (text, args = []) => ({bind: (...values) => statement(text, values), run: async () => { const done = db.prepare(text).run(...args); return {...done, meta: {changes: Number(done.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args)}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, prepare: text => statement(text)};
}
const now = new Date('2026-12-13T10:00:00Z'), ME = 'me@example.com';
const setup = () => { const sent = []; return {sent, e: {MAIL: 'on', PRO_PLAN: 'promo', STATS: d1(), STATS_SALT: 'salt', EMAIL: {send: async m => { sent.push(m); return {messageId: `m${sent.length}`}; }}}}; };
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const ask = async (fn, e, install, body, {method = 'POST', at = now} = {}) => { const r = await fn(new Request('https://x/api', {method, headers: {'x-api-key': await keyOf(install)}, body: JSON.stringify(body)}), e, at); return {status: r.status, ...await r.json()}; };
const codeIn = sent => /\b(\d{6})\b/.exec(sent.at(-1).text)[1];
const devices = (e, account) => e.STATS.db.prepare('SELECT install FROM pro_devices WHERE account = ? ORDER BY install').all(account).map(row => row.install);
async function held(e, installs = ['install-old1']) {
  const id = await createAccount(e, ME, now, {plan: 'trial'});
  for (const [i, install] of installs.entries()) await link(e, id, install, new Date(now.getTime() - (10 - i) * 86400000));
  return id;
}

test('the owner\'s case: a taken address, a code to that inbox, and this install gets its mail', async () => {
  const {e, sent} = setup(), id = await held(e);
  assert.equal((await ask(address, e, 'install-new1', {email: ME}, {method: 'PUT'})).error, 'taken');
  assert.equal((await ask(joinStart, e, 'install-new1', {email: ' Me@Example.com '})).ok, true, 'also while paying is off');
  assert.equal(sent.at(-1).to, ME);
  assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code: codeIn(sent)})).ok, true);
  assert.deepEqual(devices(e, id), ['install-new1', 'install-old1'], 'the older install keeps its mail');
  assert.ok(e.STATS.db.prepare('SELECT email_confirmed_at AS at FROM pro_accounts WHERE id = ?').get(id).at, 'the code read from the inbox confirms the address');
  assert.equal((await ask(address, e, 'install-new1', {email: ME}, {method: 'PUT'})).ok, true);
  assert.equal((await ask(notify, e, 'install-new1', {subject: 'Hi', html: '<b>Hi</b>'})).ok, true);
});

test('nobody joins an address without its inbox', async () => {
  const {e, sent} = setup(), id = await held(e);
  await ask(joinStart, e, 'install-new1', {email: ME});
  const code = codeIn(sent), wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await ask(joinVerify, e, 'install-thief', {email: ME, code})).error, 'expired', 'the code is for the install that asked');
  for (let i = 1; i <= MAX_TRIES; i++) assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code: wrong})).left, MAX_TRIES - i);
  assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code})).error, 'locked');
  assert.deepEqual(devices(e, id), ['install-old1']);
  assert.equal((await joinStart(new Request('https://x/api', {method: 'POST', body: '{}'}), e, now)).status, 401);
});

// Why (Gitar on #716): a new code put the tries back to 0, so 5 codes a day were 25 guesses.
test('wrong tries count for the address over the whole day: a new code gives no new guesses', async () => {
  const {e, sent} = setup(); await held(e);
  const wrongFor = code => (code === '000000' ? '111111' : '000000'), at = minutes => ({at: new Date(now.getTime() + minutes * 60000)});
  await ask(joinStart, e, 'install-new1', {email: ME});
  for (let i = 0; i < MAX_TRIES - 1; i++) await ask(joinVerify, e, 'install-new1', {email: ME, code: wrongFor(codeIn(sent))});
  assert.equal((await ask(joinStart, e, 'install-new2', {email: ME}, at(30))).ok, true, 'also for another install, also after the old code ended');
  assert.equal((await ask(joinVerify, e, 'install-new2', {email: ME, code: wrongFor(codeIn(sent))}, at(31))).left, 0);
  assert.equal((await ask(joinVerify, e, 'install-new2', {email: ME, code: codeIn(sent)}, at(31))).error, 'locked');
  const mails = sent.length;
  assert.equal((await ask(joinStart, e, 'install-new1', {email: ME}, at(60))).error, 'locked');
  assert.equal(sent.length, mails, 'no mail that cannot be used');
  assert.equal((await ask(joinStart, e, 'install-new1', {email: ME}, at(31 + 24 * 60))).ok, true, 'a day later');
  assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code: codeIn(sent)}, at(32 + 24 * 60))).ok, true);
});

test('guesses sent at the same moment do not share a try', async () => {
  const {e, sent} = setup(); await held(e);
  await ask(joinStart, e, 'install-new1', {email: ME});
  const wrong = codeIn(sent) === '000000' ? '111111' : '000000';
  const answers = await Promise.all(Array.from({length: 20}, () => ask(joinVerify, e, 'install-new1', {email: ME, code: wrong})));
  assert.deepEqual(answers.filter(answer => answer.error === 'wrong').map(answer => answer.left).sort(), [...Array(MAX_TRIES).keys()], 'each says how many are really left');
});

test('one install mails codes to a few addresses a day, never to a list of people', async () => {
  const {e, sent} = setup();
  for (let i = 0; i <= JOIN_ADDRESSES_PER_DAY; i++) await createAccount(e, `person${i}@example.com`, now, {plan: 'trial'});
  for (let i = 0; i < JOIN_ADDRESSES_PER_DAY; i++) assert.equal((await ask(joinStart, e, 'install-new1', {email: `person${i}@example.com`})).ok, true);
  assert.equal((await ask(joinStart, e, 'install-new1', {email: `person${JOIN_ADDRESSES_PER_DAY}@example.com`})).error, 'wait');
  assert.equal((await ask(joinStart, e, 'install-new1', {email: 'person0@example.com'})).ok, true, 'a new code to an address it already asked for');
  assert.equal(sent.length, JOIN_ADDRESSES_PER_DAY + 1);
  assert.equal((await ask(joinStart, e, 'install-new2', {email: 'person0@example.com'})).ok, true);
  assert.equal((await ask(joinStart, e, 'install-new1', {email: `person${JOIN_ADDRESSES_PER_DAY}@example.com`})).error, 'wait', 'another install asking for the same address frees nothing (Gitar on #717)');
  assert.equal((await ask(joinStart, e, 'install-new1', {email: `person${JOIN_ADDRESSES_PER_DAY}@example.com`}, {at: new Date(now.getTime() + 25 * 3600000)})).ok, true, 'a day later');
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM join_asks').get().n, 1, 'rows of the day before are gone');
});

test('a full account drops the install not seen for the longest, by its own reports, without a question', async () => {
  const {e, sent} = setup(), id = await held(e, ['install-old1', 'install-old2', 'install-old3']);
  const seen = e.STATS.db.prepare("INSERT INTO telemetry (day, kind, version, platform, fingerprint, summary, data, install, at) VALUES ('', 'health', '', '', '', '', '', ?, ?)");
  seen.run('install-old1', '2026-12-13T09:00:00Z'); seen.run('install-old2', '2026-12-01T09:00:00Z'); seen.run('install-old3', '2026-12-12T09:00:00Z');
  await ask(joinStart, e, 'install-new1', {email: ME});
  assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code: codeIn(sent)})).ok, true);
  assert.deepEqual(devices(e, id), ['install-new1', 'install-old1', 'install-old3'], 'old1 was added first and is still in use: it stays');
});

test('a full Pro account still asks which computer to remove', async () => {
  const {e, sent} = setup(), id = await held(e, ['install-old1', 'install-old2', 'install-old3']);
  e.STATS.db.prepare("UPDATE pro_accounts SET plan = 'pro' WHERE id = ?").run(id);
  await ask(joinStart, e, 'install-new1', {email: ME});
  assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code: codeIn(sent)})).error, 'devices');
  assert.equal(devices(e, id).length, 3);
});

test('codes to one address stop after a few a day, and the app is told when none went', async () => {
  const {e, sent} = setup(); await held(e);
  for (let i = 0; i < JOINS_PER_DAY; i++) assert.equal((await ask(joinStart, e, 'install-new1', {email: ME})).ok, true);
  assert.equal((await ask(joinStart, e, 'install-new1', {email: ME})).error, 'wait');
  assert.equal(sent.length, JOINS_PER_DAY);
  const off = setup(); await held(off.e); off.e.MAIL = 'off';
  assert.equal((await ask(joinStart, off.e, 'install-new1', {email: ME})).error, 'not_sent');
});

test('the Pro sign-in stays hidden while paying is off', async () => {
  const {e} = setup();
  assert.equal((await start(new Request('https://x/api', {method: 'POST', headers: {'x-api-key': await keyOf('install-new1')}, body: '{}'}), e, now)).status, 404);
});

test('Always on with a taken address: refused, then on once the code is entered', async () => {
  const {e, sent} = setup(), id = await held(e), on = () => ask(schedule, e, 'install-new1', {on: true, email: ME}, {method: 'PUT'});
  e.HOSTED_ALWAYS_ON = 'on';
  e.STATS.db.exec(sql('0083_hosted.sql'));
  assert.equal((await on()).code, 'taken');
  assert.deepEqual(devices(e, id), ['install-old1']);
  await ask(joinStart, e, 'install-new1', {email: ME});
  assert.equal((await ask(joinVerify, e, 'install-new1', {email: ME, code: codeIn(sent)})).ok, true);
  assert.equal((await on()).ok, true);
});

test('a changed address: the account keeps its Always on data, and a new account with the old address starts empty', async () => {
  const {e} = setup(), on = (install, email) => ask(schedule, e, install, {on: true, email}, {method: 'PUT'});
  e.HOSTED_ALWAYS_ON = 'on';
  e.STATS.db.exec(sql('0083_hosted.sql'));
  await on('install-old1', ME);
  e.STATS.db.exec("INSERT INTO hosted_inbox (account, run, job, payload, at) SELECT id, 'r', 'j', '{}', 'x' FROM pro_accounts");
  assert.equal((await ask(address, e, 'install-old1', {email: 'new@example.com'}, {method: 'PUT'})).ok, true);
  assert.equal((await on('install-new1', ME)).ok, true, 'the old address is free again');
  const seen = async install => (await (await inbox(new Request('https://x/i', {headers: {'x-api-key': await keyOf(install)}}), e, now)).json()).matches.length;
  assert.deepEqual([await seen('install-old1'), await seen('install-new1')], [1, 0]);
});
