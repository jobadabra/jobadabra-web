// Guard: privacy — without it a phone could read a mail's sender or subject, another person's jobs, or go on reading after Always on was turned off (api/phone-live.js).
// Everyone and every job here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {PHONE} from '../../../admin/api-list/phone.js';
import {NAME} from '../../../api/hosted-gmail.js';
import {phoneCopy} from '../../../api/phone-copy.js';
import {write} from '../../../shared/hosted-storage.js';
import {schedule} from '../../../shared/hosted.js';
import {tokenFor} from '../../../shared/guard.js';
import {accountOf} from '../../../shared/pro.js';
import {misfit} from '../../../shared/shape.js';

const ME = 'install-aaaa1', NOW = new Date('2026-12-30T12:00:00Z'), PHONE_ID = 'p'.repeat(22), SECRET = 's'.repeat(43);
const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
const hex = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');

async function site() {
  const db = new DatabaseSync(':memory:'), files = new Map();
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0130_hosted_test_checks.sql', '0191_phone_copy.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who)); CREATE TABLE revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  const env = {PHONE_COPY: 'on', HOSTED_ALWAYS_ON: 'on', STATS_SALT: 'salt', HOSTED_KEK: 'kek-for-tests', STATS: {prepare: text => statement(text)},
    HOSTED_STATE: {put: async (k, v) => { files.set(k, new Uint8Array(v)); }, head: async k => (files.has(k) ? {} : null), delete: async k => { files.delete(k); },
      get: async k => (files.has(k) ? {arrayBuffer: async () => files.get(k).slice().buffer} : null), list: async ({prefix}) => ({objects: [...files.keys()].filter(k => k.startsWith(prefix)).sort().map(key => ({key})), truncated: false})}};
  const key = `JPF1.${ME}.${await tokenFor(ME, env, 'ai')}`;
  await schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': key}, body: JSON.stringify({on: true, email: 'a@example.com'})}), env, NOW);
  const account = (await accountOf(env, ME)).id;
  db.prepare('INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, allowed_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(PHONE_ID, ME, await hex(SECRET), 'iPhone', 'x', NOW.toISOString(), NOW.toISOString(), NOW.toISOString(), NOW.toISOString());
  const job = (id, at, more = {}, who = account) => db.prepare('INSERT INTO hosted_inbox (account, run, job, payload, at) VALUES (?, ?, ?, ?, ?)')
    .run(who, 'run1', id, JSON.stringify({title: `Role ${id}`, company: 'Northwind', url: 'https://example.com/1', fit: 91, location: 'Zurich', description: 'SECRET TEXT', ...more}), at);
  const get = async () => {
    const reply = await phoneCopy(new Request('https://x/api/phone/live', {headers: {authorization: `Bearer JPH1.${PHONE_ID}.${SECRET}`}}), env, NOW);
    const given = await reply.json();
    if (reply.ok) assert.equal(misfit(PHONE.find(one => one.path === '/api/phone/live').shape.GET.out, given), null);
    return {status: reply.status, ...given};
  };
  const keep = (name, value) => write(env, account, name, new TextEncoder().encode(JSON.stringify(value)));
  return {db, env, files, account, job, get, keep};
}
const decision = (id, more = {}) => ({id, from: 'Hana <hana@contoso.example>', subject: 'SECRET SUBJECT', date: '2026-12-30', kind: 'Interview scheduled', relevant: true, not_hiring: false,
  company: 'Contoso', role: 'DevOps Engineer', summary: 'Interview proposed', interview_at: '2027-01-04T10:00:00', interview_zone: 'Europe/Zurich', ...more});

test('jobs that arrived after the computer\'s copy, newest first, only the named fields, only this account\'s', async () => {
  const w = await site();
  w.db.prepare('INSERT INTO phone_copies (install, n, lock_key, name, at) VALUES (?, 1, ?, ?, ?)').run(ME, 'key-0001', '1-x', '2026-12-30T08:00:00.000Z');
  w.job('old', '2026-12-30T07:00:00.000Z');   // the copy holds it
  w.job('justbefore', '2026-12-30T07:45:00.000Z');   // the computer may not have pulled it before its copy
  w.job('new', '2026-12-30T09:00:00.000Z');
  w.job('newer', '2026-12-30T10:00:00.000Z', {url: 'javascript:alert(1)', fit: null});
  w.job('theirs', '2026-12-30T11:00:00.000Z', {}, 'acc_someone_else');
  const got = await w.get();
  assert.equal(got.on, true);
  assert.deepEqual(got.jobs.map(j => [j.title, j.link, j.fit]), [['Role newer', '', null], ['Role new', 'https://example.com/1', 91], ['Role justbefore', 'https://example.com/1', 91]]);
  assert.ok(!JSON.stringify(got).includes('SECRET'));
  assert.equal(got.mail, null, 'Gmail is not read on our servers');
});

test('mail: what it meant, never who wrote or the subject; reading takes nothing from the computer', async () => {
  const w = await site();
  await w.keep(NAME, {tenant: 't', account: 'a'});
  await w.keep('gmail-decisions/20261230090000-aaaaaaaa1', decision('aaaaaaaa1'));
  await w.keep('gmail-decisions/20261230100000-aaaaaaaa2', decision('aaaaaaaa2', {kind: 'Rejected'}));
  await w.keep('gmail-decisions/20261230110000-aaaaaaaa3', decision('aaaaaaaa3', {relevant: false}));
  await w.keep('gmail-decisions/20261230110001-aaaaaaaa4', decision('aaaaaaaa4', {kind: 'Other'}));
  const before = w.files.size, got = await w.get();
  assert.deepEqual(got.mail.map(m => m.kind), ['Rejected', 'Interview scheduled']);
  assert.ok(!/SECRET|hana/i.test(JSON.stringify(got)));
  assert.equal(w.files.size, before);
});

test('Always on off ends the live part; a paused search says so and stays paused', async () => {
  const w = await site();
  w.job('new', '2026-12-30T09:00:00.000Z');
  w.db.exec("UPDATE hosted_schedules SET state = 'paused', pause_reason = 'inactive'");
  assert.equal((await w.get()).paused, true);
  assert.equal(w.db.prepare('SELECT state FROM hosted_schedules').get().state, 'paused', 'the phone is not app contact');
  w.db.exec("UPDATE hosted_schedules SET state = 'off'");
  const off = await w.get();
  assert.deepEqual([off.on, off.jobs, off.mail], [false, undefined, undefined]);
});

test('a phone not allowed, disconnected, or a switch turned off gets nothing', async () => {
  const w = await site();
  w.job('new', '2026-12-30T09:00:00.000Z');
  w.db.exec('UPDATE phones SET allowed_at = NULL, ends_at = \'2027-01-01\'');
  assert.equal((await w.get()).status, 403);
  w.env.PHONE_COPY = 'off';
  assert.equal((await w.get()).status, 404);
  w.env.PHONE_COPY = 'on';
  w.db.exec('DELETE FROM phones');
  assert.equal((await w.get()).status, 410);
});

test('an expired copy hides nothing; a disconnect or a switch-off during the read gives nothing; a failed lookup is not "off"', async () => {
  const w = await site();
  w.db.prepare('INSERT INTO phone_copies (install, n, lock_key, name, at) VALUES (?, 1, ?, ?, ?)').run(ME, 'key-0001', '1-x', '2026-11-01T08:00:00.000Z');
  w.job('old', '2026-10-30T07:00:00.000Z');
  assert.equal((await w.get()).jobs.length, 1);
  await w.keep(NAME, {tenant: 't', account: 'a'});
  await w.keep('gmail-decisions/20261230090000-aaaaaaaa1', decision('aaaaaaaa1'));
  const read = w.env.HOSTED_STATE.get, during = sql => { w.env.HOSTED_STATE.get = async key => { w.db.exec(sql); return read(key); }; };
  during("UPDATE hosted_schedules SET state = 'off'");
  assert.deepEqual([(await w.get()).on], [false]);
  w.db.exec("UPDATE hosted_schedules SET state = 'on'");
  during('DELETE FROM phones');
  const gone = await w.get();
  assert.deepEqual([gone.status, gone.jobs], [410, undefined]);
});

test('a lookup that fails is an error, never "Always on is off"', async () => {
  const w = await site(), prepare = w.env.STATS.prepare;
  w.env.STATS.prepare = text => { if (/pro_(accounts|devices|installs)/.test(text)) throw new Error('D1 down'); return prepare(text); };
  await assert.rejects(w.get(), /D1 down/);
});
