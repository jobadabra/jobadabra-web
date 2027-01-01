// Guard: installed apps send their profile at start without asking — that must not bring back deleted data, nor let an older computer replace a newer one's profile.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {config, own} from '../../../api/hosted-state.js';
import {schedule} from '../../../shared/hosted.js';
import {OWNER_SILENT_DAYS} from '../../../shared/hosted-owner.js';
import {open} from '../../../shared/hosted-storage.js';
import {tokenFor} from '../../../shared/guard.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS hosted_restores (id TEXT PRIMARY KEY, account TEXT, install TEXT, at TEXT, until TEXT, taken_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
function r2() {
  const m = new Map();
  const one = m2 => ({customMetadata: m2.customMetadata, arrayBuffer: async () => new Uint8Array(m2.bytes).slice().buffer});
  return {m, during: null,
    async put(k, v, options) { await this.during?.(k); m.set(k, {bytes: new Uint8Array(v).slice(), customMetadata: options?.customMetadata || {}}); return {}; },
    get: async k => (m.has(k) ? one(m.get(k)) : null),
    head: async k => (m.has(k) ? {customMetadata: m.get(k).customMetadata} : null),
    delete: async k => { m.delete(k); },
    list: async ({prefix = ''} = {}) => ({truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({key, customMetadata: o.customMetadata}))})};
}
const start = new Date('2027-01-01T10:00:00Z'), days = n => new Date(start.getTime() + n * 86400000);
const A = 'install-aaaa-1', B = 'install-bbbb-2', MAIL = 'a@example.com';
async function world({fresh = false} = {}) {
  const e = {STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', HOSTED_KEK: 'kek-for-tests', HOSTED_ALWAYS_ON: 'on'};
  if (!fresh) await e.HOSTED_STATE.put('hosted-owner-since', new Uint8Array(0), {customMetadata: {at: days(-100).toISOString()}});   // long after this shipped
  e.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES ('acc_a', 'h', ?, 'pro', 'active', 'x')").run(MAIL);
  for (const install of [A, B]) e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', ?)").run(install, start.toISOString());
  const request = async (install, method, body) => new Request('https://x/h', {method, headers: {'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`}, ...(body ? {body: JSON.stringify(body)} : {})});
  const push = async (install, profile, {at = start, ...extra} = {}) => (await config(await request(install, 'PUT', {search: {words: profile}, profile, ...extra}), e, at)).status;
  const turnOn = async (install, {at = start, ...extra} = {}) => (await schedule(await request(install, 'PUT', {on: true, email: MAIL, freqHours: 24, ...extra}), e, at)).status;
  const hours = async (install, freqHours, at = start) => (await schedule(await request(install, 'PUT', {on: true, freqHours}), e, at)).status;
  const ask = async (install, at = start) => (await schedule(await request(install, 'GET'), e, at)).json();
  const erase = async (install, at = start) => (await own(await request(install, 'DELETE'), e, at)).status;
  const stored = async () => { const o = await e.HOSTED_STATE.get('hosted/acc_a/config.json'); return o ? JSON.parse(new TextDecoder().decode(await open(e, 'acc_a', new Uint8Array(await o.arrayBuffer())))).profile : null; };
  const row = () => { const r = e.STATS.db.prepare("SELECT install, freq_hours FROM hosted_schedules WHERE account = 'acc_a'").get(); return r ? {...r} : null; };
  const seenLong = (install, at) => e.STATS.db.prepare('UPDATE pro_devices SET last_seen = ? WHERE install = ?').run(at.toISOString(), install);
  return {e, push, turnOn, hours, ask, erase, stored, row, seenLong};
}

test('the older computer\'s start does not replace the profile of the one turned on after it', async () => {
  const w = await world();
  await w.turnOn(A); await w.push(A, 'from A');
  await w.turnOn(B); await w.push(B, 'from B');
  assert.equal(await w.push(A, 'A again'), 409);
  assert.equal(await w.hours(A, 12), 200, 'its hours are still the person\'s setting');
  assert.deepEqual([await w.stored(), w.row()], ['from B', {install: B, freq_hours: 12}]);
});

test('an app that sends replace takes another computer\'s copy only with replace: true', async () => {
  const w = await world();
  await w.turnOn(B); await w.push(B, 'from B');
  assert.deepEqual([(await w.ask(A)).yours, (await w.ask(B)).yours, (await w.ask(A)).copy], [false, true, true]);
  assert.equal(await w.turnOn(A, {replace: false}), 200, 'a changed address keeps working');
  assert.equal(await w.push(A, 'from A', {replace: false}), 409);
  assert.equal(await w.stored(), 'from B');
  assert.equal(await w.turnOn(A, {replace: true}), 200);
  assert.equal(await w.push(A, 'from A', {replace: false}), 200);
  assert.deepEqual([await w.stored(), w.row().install], ['from A', A]);
});

test('after delete nothing is stored again by another computer\'s start, until a person turns it on', async () => {
  const w = await world();
  await w.turnOn(A); await w.push(A, 'from A'); await w.turnOn(B);
  assert.equal(await w.erase(A), 200);
  assert.equal(await w.push(B, 'B starts'), 410);
  assert.equal(await w.hours(B, 12), 410);
  assert.deepEqual([await w.stored(), w.row()], [null, null]);
  assert.equal(await w.turnOn(B), 200);
  assert.equal(await w.push(B, 'B, turned on'), 200);
  assert.equal(await w.stored(), 'B, turned on');
});

test('a delete while another computer\'s upload is being written leaves nothing', async () => {
  const w = await world();
  await w.turnOn(A); await w.push(A, 'from A');
  w.e.HOSTED_STATE.during = async key => {
    if (key !== 'hosted/acc_a/config.json') return;
    w.e.HOSTED_STATE.during = null;
    await w.erase(B);
  };
  assert.equal(await w.push(A, 'late'), 410);
  assert.deepEqual([...w.e.HOSTED_STATE.m.keys()].filter(k => k !== 'hosted-owner-since'), ['hosted-deleted/acc_a']);
});

test('a copy with no schedule is still the writer\'s, and said so', async () => {
  const w = await world();
  await w.push(B, 'from B');
  assert.deepEqual(await w.ask(A), {ok: true, copy: true, yours: false, schedule: null});
  assert.equal(await w.push(A, 'from A'), 409);
  assert.equal(await w.stored(), 'from B');
});

test(`a computer not heard from for ${OWNER_SILENT_DAYS} days no longer holds the copy`, async () => {
  const w = await world();
  await w.turnOn(A); await w.push(A, 'from A');
  w.seenLong(A, start);
  assert.equal(await w.push(B, 'too soon', {at: days(OWNER_SILENT_DAYS - 1)}), 409);
  assert.equal(await w.push(B, 'from B', {at: days(OWNER_SILENT_DAYS)}), 200);
  assert.deepEqual([await w.stored(), w.row().install], ['from B', B]);
  assert.equal(await w.push(A, 'A is back', {at: days(OWNER_SILENT_DAYS + 1)}), 409);
});

test('a restore hands the copy over with the hours push, without an e-mail', async () => {
  const w = await world();
  await w.turnOn(A); await w.push(A, 'from A');
  w.e.STATS.db.prepare("INSERT INTO hosted_restores (id, account, install, at, until, taken_at) VALUES ('r1', 'acc_a', ?, 'x', 'x', ?)").run(B, days(1).toISOString());
  assert.equal(await w.hours(B, 24, days(1)), 200);
  assert.equal(await w.push(B, 'restored on B', {at: days(1)}), 200);
  assert.equal(await w.push(A, 'A again', {at: days(1)}), 409);
  await w.turnOn(A, {at: days(2)});
  assert.equal(await w.hours(B, 12, days(2)), 200);
  assert.equal(await w.push(B, 'B later', {at: days(2)}), 409, 'the restore is older than that turn-on');
});

test('right after this shipped, a computer last noted long ago still holds the copy for the full days', async () => {
  const w = await world({fresh: true});
  await w.turnOn(A); await w.push(A, 'from A');
  w.seenLong(A, days(-200));
  assert.equal(await w.push(B, 'from B'), 409);
  assert.equal(await w.push(B, 'from B', {at: days(OWNER_SILENT_DAYS - 1)}), 409);
  assert.equal(await w.push(B, 'from B', {at: days(OWNER_SILENT_DAYS)}), 200);
});

test('a restore from long ago takes nothing from a computer the copy was stored by before owners were noted', async () => {
  const w = await world();
  await w.push(A, 'from A');
  w.e.HOSTED_STATE.m.delete('hosted-owner/acc_a');
  w.e.STATS.db.prepare("INSERT INTO hosted_restores (id, account, install, at, until, taken_at) VALUES ('r0', 'acc_a', ?, 'x', 'x', ?)").run(B, days(-101).toISOString());
  assert.equal(await w.push(B, 'B starts'), 409);
  assert.equal(await w.stored(), 'from A');
});

test('a delete while a first upload is noting its computer leaves no note of it', async () => {
  const w = await world();
  await w.turnOn(A);
  w.e.HOSTED_STATE.m.delete('hosted-owner/acc_a');
  w.e.STATS.db.exec('DELETE FROM hosted_schedules');
  w.e.HOSTED_STATE.during = async key => {
    if (key !== 'hosted-owner/acc_a') return;
    w.e.HOSTED_STATE.during = null;
    await w.erase(B);
  };
  assert.equal(await w.push(A, 'late'), 410);
  assert.deepEqual([...w.e.HOSTED_STATE.m.keys()].filter(k => k !== 'hosted-owner-since'), ['hosted-deleted/acc_a']);
});

test('a restore made now takes over from a computer the copy was stored by before owners were noted', async () => {
  const w = await world({fresh: true});
  await w.push(A, 'from A');
  w.e.HOSTED_STATE.m.delete('hosted-owner/acc_a');
  w.e.STATS.db.prepare("INSERT INTO hosted_restores (id, account, install, at, until, taken_at) VALUES ('r2', 'acc_a', ?, 'x', 'x', ?)").run(B, new Date(start.getTime() - 60000).toISOString());
  assert.equal(await w.push(B, 'restored on B'), 200);
});

test('a delete while another computer\'s hours push is looking up whose copy it is answers deleted', async () => {
  const w = await world();
  await w.turnOn(A);
  const head = w.e.HOSTED_STATE.head;
  w.e.HOSTED_STATE.head = async key => {
    if (key === 'hosted-owner-since') { w.e.HOSTED_STATE.head = head; await w.erase(A); }
    return head(key);
  };
  assert.equal(await w.hours(B, 12), 410);
  assert.equal(w.row(), null);
});
