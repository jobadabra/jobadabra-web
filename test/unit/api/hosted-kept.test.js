// Guard: a person's stored profile — another computer's push must not be able to destroy it: the earlier one is set aside, once, encrypted, for KEPT_DAYS, and goes with every deletion.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {config, own} from '../../../api/hosted-state.js';
import {KEPT_DAYS, readKept, sweepKept} from '../../../shared/hosted-kept.js';
import {tokenFor} from '../../../shared/guard.js';

const sql = file => readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
// R2 with the notes beside an object, which list() gives back only when asked for.
function r2() {
  const m = new Map(), bytes = v => new Uint8Array(v).slice();
  return {m,
    put: async (k, v, options) => { m.set(k, {bytes: bytes(v), customMetadata: options?.customMetadata || {}}); return {}; },
    get: async k => (m.has(k) ? {customMetadata: m.get(k).customMetadata, arrayBuffer: async () => bytes(m.get(k).bytes).buffer} : null),
    head: async k => (m.has(k) ? {customMetadata: m.get(k).customMetadata} : null),
    delete: async k => { m.delete(k); },
    list: async ({prefix = '', include = []} = {}) => ({truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([key, one]) => ({key, ...(include.includes('customMetadata') ? {customMetadata: one.customMetadata} : {})}))})};
}
const now = new Date('2027-01-01T10:00:00Z'), days = n => new Date(now.getTime() + n * 86400000);
const OLD = 'install-old-1', NEW = 'install-new-2';
async function world() {
  const e = {STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', HOSTED_KEK: 'kek-for-tests', HOSTED_ALWAYS_ON: 'on'};
  e.STATS.db.exec("INSERT INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES ('acc_a', 'h', 'a@example.com', 'pro', 'active', 'x')");
  for (const install of [OLD, NEW]) e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
  await e.HOSTED_STATE.put('hosted-owner-since', new Uint8Array(0), {customMetadata: {at: days(-100).toISOString()}});   // long after shared/hosted-owner.js shipped, neither computer heard from
  const key = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
  const push = async (install, profile, at = now) => (await config(new Request('https://x/c', {method: 'PUT', headers: await key(install), body: JSON.stringify({search: {words: profile}, profile})}), e, at)).status;
  const kept = async at => (await readKept(e, 'acc_a', at || now))?.config.profile ?? null;
  const call = async (method, at = now) => own(new Request('https://x/d', {method, headers: await key(NEW)}), e, at);
  return {e, push, kept, call, keys: () => [...e.HOSTED_STATE.m.keys()].filter(k => k.startsWith('hosted-kept/'))};
}

test('another computer\'s profile replaces the stored one, which is kept, encrypted; the same computer\'s own changes keep nothing', async () => {
  const w = await world();
  assert.equal(await w.push(OLD, 'first words'), 200);
  assert.equal(await w.push(OLD, 'my real profile'), 200);
  assert.deepEqual(w.keys(), []);
  assert.equal(await w.push(NEW, ''), 200, 'nothing is refused');
  assert.equal(await w.kept(), 'my real profile');
  const stored = w.e.HOSTED_STATE.m.get(w.keys()[0]);
  assert.ok(!new TextDecoder().decode(stored.bytes).includes('real profile'));
});

test('a second replace within the days does not push out the real old copy', async () => {
  const w = await world();
  await w.push(OLD, 'my real profile');
  await w.push(NEW, 'nearly empty');
  await w.push(OLD, 'again', days(1));
  await w.push(NEW, 'empty again', days(2));
  assert.equal(await w.kept(days(2)), 'my real profile');
});

test('a copy stored before this, with no note of who wrote it, is kept once', async () => {
  const w = await world();
  await w.push(OLD, 'my real profile');
  w.e.HOSTED_STATE.m.get('hosted/acc_a/config.json').customMetadata = {};
  await w.push(NEW, '');
  assert.equal(await w.kept(), 'my real profile');
});

test('past its days it is handed to nobody, the sweep deletes it, and a later replace may keep the current one', async () => {
  const w = await world();
  await w.push(OLD, 'my real profile');
  await w.push(NEW, 'second');
  assert.equal(await sweepKept(w.e, days(KEPT_DAYS - 1)), 0);
  assert.equal(await w.kept(days(KEPT_DAYS)), null);
  await w.push(OLD, 'third', days(KEPT_DAYS + 1));
  assert.equal(await w.kept(days(KEPT_DAYS + 1)), 'second');
  assert.equal(await sweepKept(w.e, days(2 * KEPT_DAYS + 2)), 1);
  assert.deepEqual(w.keys(), []);
});

test('deleting everything (what turning Always on off does) deletes the kept copy too', async () => {
  const w = await world();
  await w.push(OLD, 'my real profile');
  await w.push(NEW, '');
  assert.equal((await w.call('DELETE')).status, 200);
  assert.deepEqual([...w.e.HOSTED_STATE.m.keys()].filter(k => k !== 'hosted-owner-since'), ['hosted-deleted/acc_a']);   // only that it was deleted (shared/hosted-owner.js)
});

test('when the earlier one cannot be set aside, nothing is written over it', async () => {
  const w = await world(), put = w.e.HOSTED_STATE.put;
  await w.push(OLD, 'my real profile');
  w.e.HOSTED_STATE.put = async (k, ...rest) => { if (k.startsWith('hosted-kept/')) throw new Error('down'); return put(k, ...rest); };
  await assert.rejects(() => w.push(NEW, ''));
  w.e.HOSTED_STATE.put = put;
  await w.push(NEW, '');
  assert.equal(await w.kept(), 'my real profile');
});

test('the person\'s download has the kept copy while it lasts', async () => {
  const w = await world();
  await w.push(OLD, 'my real profile');
  await w.push(NEW, 'second');
  w.e.HOSTED_EXPORT = 'on';
  w.e.STATS.db.exec('CREATE TABLE IF NOT EXISTS hosted_inbox (id INTEGER PRIMARY KEY, account TEXT, job TEXT, payload TEXT, at TEXT)');
  assert.equal((await (await w.call('GET')).json()).previousConfig.config.profile, 'my real profile');
  assert.equal((await (await w.call('GET', days(KEPT_DAYS))).json()).previousConfig, undefined);
});
