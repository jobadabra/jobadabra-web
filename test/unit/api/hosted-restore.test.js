// Restore from Always on (api/hosted-restore.js): the mailed code gives a new computer the stored profile, once, and the person hears of it. Fake sender, fake storage.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {LIST_DAYS, PERMIT_MINUTES, notices, start, take, verify} from '../../../api/hosted-restore.js';
import {wipe} from '../../../api/hosted-state.js';
import {JOINS_PER_DAY, JOIN_ADDRESSES_PER_DAY, joinStart, joinVerify} from '../../../api/pro-signin.js';
import {tokenFor} from '../../../shared/guard.js';
import {read, write} from '../../../shared/hosted-storage.js';
import {createAccount, link} from '../../../shared/pro.js';
import {misfit} from '../../../shared/shape.js';
import {HOSTED} from '../../../admin/api-list/hosted.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
const MIGRATIONS = ['0002_telemetry.sql', '0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0083_mail.sql', '0084_pro_codes.sql', '0085_mail_held.sql', '0170_join_asks.sql', '0135_mail_on.sql',
  '0141_notification_language.sql', '0196_hosted_restores.sql', '0199_restore_writer.sql'];
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of MIGRATIONS) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who)); CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, created_at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS install_names (install TEXT PRIMARY KEY, profile TEXT, computer TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...values) => statement(text, values), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args)}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, prepare: text => statement(text)};
}
const COPIED = new Date('2026-12-24T18:06:00Z');
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k).slice().buffer} : null), head: async k => (m.has(k) ? {uploaded: COPIED} : null), delete: async k => { m.delete(k); }, list: async () => ({objects: [], truncated: false})}; };
const now = new Date('2026-12-30T10:00:00Z'), ME = 'me@example.com', NEW = 'install-new1', OLD = 'install-old1';
const later = minutes => new Date(now.getTime() + minutes * 60000);
const CONFIG = {search: {target_roles: ['Nurse']}, profile: 'Demo profile', boards: [{url: 'https://jobs.example.com/', name: 'Demo'}]};
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const ask = async (fn, e, install, body, {method = 'POST', at = now} = {}) => {
  const r = await fn(new Request('https://x/api', {method, headers: {'x-api-key': await keyOf(install)}, ...(method === 'GET' ? {} : {body: JSON.stringify(body || {})})}), e, at);
  const said = await r.json(), row = HOSTED.find(one => one.fn === fn.name && one.file === 'api/hosted-restore.js');
  if (row && r.status === 200 && said.ok) assert.equal(misfit(row.shape[method].out, said), null, `${row.path}: the answer the endpoint list describes`);
  return {status: r.status, ...said};
};
const codeIn = sent => /\b(\d{6})\b/.exec(sent.at(-1).text)[1];
const devices = (e, account) => e.STATS.db.prepare('SELECT install FROM pro_devices WHERE account = ? ORDER BY install').all(account).map(row => row.install);
async function setup({installs = [OLD], stored = true} = {}) {
  const sent = [], e = {MAIL: 'on', PRO_PLAN: 'promo', HOSTED_ALWAYS_ON: 'on', HOSTED_RESTORE: 'on', HOSTED_KEK: 'kek-for-tests', HOSTED_STATE: r2(), STATS: d1(), STATS_SALT: 'salt', EMAIL: {send: async m => { sent.push(m); return {messageId: `m${sent.length}`}; }}};
  const id = await createAccount(e, ME, now, {plan: 'trial'});
  for (const install of installs) await link(e, id, install, now);
  if (stored) {
    await write(e, id, 'config.json', new TextEncoder().encode(JSON.stringify(CONFIG)));
    e.STATS.db.prepare("INSERT INTO hosted_inbox (account, run, job, payload, at) VALUES (?, 'r', 'j1', '{}', ?)").run(id, now.toISOString());
  }
  return {e, id, sent};
}
const enter = async (e, sent, body = {}) => { await ask(start, e, NEW, {email: ME}); return ask(verify, e, NEW, {email: ME, code: codeIn(sent), computer: 'New Mac', ...body}); };

test('a new computer gets the profile back, once, and the person is told by mail and on the other computer', async () => {
  const {e, id, sent} = await setup(), before = [...e.HOSTED_STATE.m.values()][0];
  assert.deepEqual(await enter(e, sent), {status: 200, ok: true, minutes: PERMIT_MINUTES});
  assert.match(sent[0].text, /Never share it/, 'the mail says what the code gives away');
  assert.deepEqual(await ask(take, e, NEW), {status: 200, ok: true, found: true, copiedAt: COPIED.toISOString(), config: CONFIG, jobs: 1});
  assert.equal(sent.length, 2);
  assert.equal(sent[1].to, ME);
  assert.match(sent[1].text, /restored on New Mac/);
  assert.equal((await ask(take, e, NEW)).status, 409, 'one code, one hand-over');
  assert.equal([...e.HOSTED_STATE.m.values()][0], before, 'the stored copy is not written');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(await read(e, id, 'config.json'))), CONFIG);
  const {restores} = await ask(notices, e, OLD, null, {method: 'GET'});
  assert.deepEqual(restores.map(({computer, at}) => ({computer, at})), [{computer: 'New Mac', at: now.toISOString()}]);
  assert.deepEqual((await ask(notices, e, NEW, null, {method: 'GET'})).restores, [], 'the computer that restored is not told of itself');
  assert.equal((await ask(notices, e, OLD, {id: 'other'}, {method: 'DELETE'})).status, 404);
  assert.equal((await ask(notices, e, OLD, {id: restores[0].id}, {method: 'DELETE'})).ok, true);
  assert.deepEqual(devices(e, id), [OLD]);
});

test('two calls at the same moment: only one gets the data', async () => {
  const {e, sent} = await setup();
  await enter(e, sent);
  const both = await Promise.all([ask(take, e, NEW), ask(take, e, NEW)]);
  assert.deepEqual(both.map(each => each.status).sort(), [200, 409]);
});

test('no data without the restore code, after its time, or for another computer', async () => {
  const {e, sent} = await setup();
  assert.equal((await ask(take, e, OLD)).status, 409, 'being on the account is not enough');
  assert.equal((await ask(take, e, 'install-thief')).status, 401);
  await ask(joinStart, e, NEW, {email: ME});
  const joinCode = codeIn(sent);
  assert.equal((await ask(verify, e, NEW, {email: ME, code: joinCode})).error, 'expired', 'a join code restores nothing');
  assert.equal((await ask(joinVerify, e, NEW, {email: ME, code: joinCode})).ok, true);
  assert.equal((await ask(take, e, NEW)).status, 409);
  await ask(start, e, NEW, {email: ME});
  assert.equal((await ask(verify, e, 'install-thief', {email: ME, code: codeIn(sent)})).error, 'expired', 'the code is for the computer that asked');
  assert.equal((await ask(joinVerify, e, NEW, {email: ME, code: codeIn(sent)})).error, 'expired', 'and a restore code joins nothing');
  assert.equal((await ask(verify, e, NEW, {email: ME, code: codeIn(sent)})).ok, true);
  assert.equal((await ask(take, e, NEW, null, {at: later(PERMIT_MINUTES)})).status, 409, 'too late');
});

test('the answer to start never says whether an address is known', async () => {
  const {e, sent} = await setup(), said = await ask(start, e, NEW, {email: ME});
  assert.deepEqual(await ask(start, e, NEW, {email: 'nobody@example.com'}), said);
  assert.equal(sent.length, 1, 'and nobody unknown is mailed');
  for (let i = 0; i < JOINS_PER_DAY + 1; i++) assert.deepEqual(await ask(start, e, NEW, {email: ME}), said, 'nor that its codes are used up');
  assert.equal(sent.length, JOINS_PER_DAY);
  assert.equal((await ask(start, e, NEW, {email: 'not an address'})).error, 'bad_address');
  for (let i = 0; i < JOIN_ADDRESSES_PER_DAY; i++) await ask(start, e, 'install-many', {email: `a${i}@example.com`});
  assert.equal((await ask(start, e, 'install-many', {email: ME})).error, 'wait', 'one computer cannot try a list of addresses');
});

test('a full account asks which computer to take off, and drops none unasked', async () => {
  const {e, id, sent} = await setup({installs: [OLD, 'install-old2', 'install-old3']});
  const asked = await enter(e, sent);
  assert.equal(asked.error, 'choose');
  assert.equal(asked.installs.length, 3);
  assert.equal(devices(e, id).length, 3);
  assert.equal((await ask(take, e, NEW)).status, 401);
  assert.equal((await ask(verify, e, NEW, {email: ME, code: codeIn(sent), stop: [asked.installs[0].id]})).ok, true, 'the same code goes with the choice');
  assert.equal(devices(e, id).length, 3);
  assert.equal((await ask(take, e, NEW)).found, true);
});

test('nothing stored: said after the code, and no mail claims a restore', async () => {
  const {e, sent} = await setup({stored: false});
  await enter(e, sent);
  assert.deepEqual(await ask(take, e, NEW), {status: 200, ok: true, found: false});
  assert.equal(sent.length, 1);
  assert.deepEqual((await ask(notices, e, OLD, null, {method: 'GET'})).restores, []);
});

test('a copy that could not be read hands over nothing and keeps the permit', async () => {
  const {e, sent} = await setup();
  await enter(e, sent);
  assert.equal((await ask(take, {...e, HOSTED_KEK: 'another'}, NEW)).status, 503);
  assert.equal(sent.length, 1, 'no mail for data that never left');
  assert.equal((await ask(take, e, NEW)).found, true);
});

test('off by default, and an old restore is forgotten', async () => {
  const {e, sent} = await setup();
  for (const value of ['off', undefined]) for (const fn of [start, verify, take, notices]) assert.equal((await ask(fn, {...e, HOSTED_RESTORE: value}, NEW, {email: ME})).status, 404);
  await enter(e, sent);
  await ask(take, e, NEW);
  assert.deepEqual((await ask(notices, e, OLD, null, {method: 'GET', at: later(LIST_DAYS * 1440 + 1)})).restores, []);
});

test('"Delete everything" takes the restore rows of that account too, and ends a permit not used yet', async () => {
  const {e, id, sent} = await setup(), rows = () => e.STATS.db.prepare('SELECT account FROM hosted_restores').all().map(row => row.account);
  await enter(e, sent);
  e.STATS.db.prepare("INSERT INTO hosted_restores (id, account, install, at, until) VALUES ('x', 'acc_other', 'install-other', ?, ?)").run(now.toISOString(), now.toISOString());
  await wipe(e, id);
  assert.deepEqual(rows(), ['acc_other']);
  assert.equal((await ask(take, e, NEW)).status, 409);
});

test('the permit remembers the store writer that entered the code (only its secret\'s hash), and nothing when none was sent', async () => {
  for (const [headers, stored] of [[{'x-store-writer': 'ab'.repeat(16), 'x-store-writer-secret': 'cd'.repeat(32)}, /^(ab){16}:[0-9a-f]{64}$/], [{}, null]]) {
    const {e, sent} = await setup();
    await ask(start, e, NEW, {email: ME});
    const made = new Request('https://x/api', {method: 'POST', headers: {'x-api-key': await keyOf(NEW), ...headers}, body: JSON.stringify({email: ME, code: codeIn(sent)})});
    assert.equal((await verify(made, e, now)).status, 200);
    const {writer} = e.STATS.db.prepare('SELECT writer FROM hosted_restores').get();
    if (stored) { assert.match(writer, stored); assert.ok(!writer.includes('cd'.repeat(32))); } else assert.equal(writer, null);
  }
});
