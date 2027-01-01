// Guard: one application must not go twice. Once an account's data is on our servers, an old copy of the app that shares the install number sees none of it, so only the signed-in device is permitted.
// Plays POST /api/ready/lock and /send through the real route, store object and databases, with what 0.9.112 sends. Everyone here is made up.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {secretHash} from '../../../../shared/device-token.js';
import {AccountStoreObject} from '../../../../shared/store/object.js';
import {ME, SITE, keyOf, now, trial} from './held-trial.js';

const SECRET = 'a'.repeat(64), MINE = `dev_${'1'.repeat(32)}`, THEIRS = `dev_${'2'.repeat(32)}`, token = id => `DT1.${id}.${SECRET}`;

function storage() {
  const db = new DatabaseSync(':memory:');
  return {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }}, transactionSync: work => work()};
}
async function world(state) {
  const w = trial('', {}), held = storage(), object = new AccountStoreObject({storage: held}, w.e);
  w.e.STORE_OWNER_ACCOUNT = 'acc_a';
  w.e.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: (url, init) => object.fetch(new Request(url, init))})})};
  if (state) {
    held.sql.exec('CREATE TABLE meta (name TEXT PRIMARY KEY, value)');
    held.sql.exec("INSERT INTO meta (name, value) VALUES ('move', ?)", JSON.stringify({state}));
  }
  const db = w.e.STATS.db;
  db.exec(readFileSync(new URL('../../../../db/migrations/0203_devices.sql', import.meta.url), 'utf8'));
  db.exec('DELETE FROM pro_devices');
  db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES ('acc_a', 'h', 'a@example.com', 'pro', 'active', 'x')").run();
  db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(ME);
  for (const [id, account] of [[MINE, 'acc_a'], [THEIRS, 'acc_b']]) db.prepare("INSERT INTO devices (id, account, hash, kind, name, created_at, seen_at) VALUES (?, ?, ?, 'mac', 'Made up', 'x', 'x')").run(id, account, await secretHash(SECRET));
  return w;
}
// What 0.9.112 sends: {do, job, turn, attempt, person?} with the install's key; no device header.
const post = async (w, body, device, path = 'lock') => {
  const headers = {...await keyOf(ME), ...(device ? {'x-account-device': device} : {})};
  const response = await ready(new Request(`${SITE}/api/ready/${path}`, {method: 'POST', headers, body: JSON.stringify(body)}), w.e, now);
  return {status: response.status, ...(await response.json())};
};
const job = '1a2b3c4d';

test('not moved: an app with no device token takes and sends as before', async () => {
  const w = await world(), got = await post(w, {do: 'take', job});
  assert.equal(got.status, 200);
  assert.equal((await post(w, {do: 'send', job, turn: got.turn, attempt: randomUUID()})).status, 200);
});

for (const state of ['moving', 'moved']) {
  test(`${state}: only this account's signed-in device is permitted; the old app is never answered 409`, async () => {
    const w = await world(state);
    for (const [device, status] of [[null, 401], [`DT1.${MINE}.${'b'.repeat(64)}`, 401], [token(THEIRS), 403]]) {
      for (const body of [{do: 'take', job}, {do: 'send', job, turn: 1, attempt: randomUUID()}, {do: 'send', job, turn: 1, attempt: randomUUID(), person: true}]) {
        assert.equal((await post(w, body, device)).status, status, `${body.do} ${device}`);
      }
    }
    assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 0);
    const got = await post(w, {do: 'take', job}, token(MINE));
    assert.equal(got.status, 200);
    assert.equal((await post(w, {do: 'send', job, turn: got.turn, attempt: randomUUID()}, token(MINE))).status, 200);
    // How a Send ended is always heard, and a job can always be given back.
    assert.equal((await post(w, {do: 'told', job, attempt: randomUUID(), ended: 'confirmed'})).status, 200);
    assert.equal((await post(w, {do: 'renew', job, turn: got.turn})).status, 200);
    assert.equal((await post(w, {do: 'give', job, turn: got.turn})).status, 200);
  });
}

test('a signed-out device waits like any other; when the store cannot answer a take goes on and the Send waits', async () => {
  const w = await world('moved');
  w.e.STATS.db.prepare('DELETE FROM devices WHERE id = ?').run(MINE);
  assert.equal((await post(w, {do: 'take', job}, token(MINE))).status, 401);
  w.e.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: () => 'x', get: () => ({fetch: async () => { throw new Error('down'); }})})};
  const got = await post(w, {do: 'take', job});
  assert.equal(got.status, 200);
  assert.equal((await post(w, {do: 'send', job, turn: got.turn, attempt: randomUUID()}, token(MINE))).status, 503);
});

test('/api/ready/send asks for the device too before it records a press', async () => {
  const w = await world('moved'), db = new DatabaseSync(':memory:'), folder = new URL('../../../../db/record-migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) db.exec(readFileSync(new URL(file, folder), 'utf8'));
  Object.assign(w.e, {SEND_RECORD: 'on', SENT_KEY: 'k'.repeat(32), RECORDS: {prepare: () => { throw new Error('the record is not to be touched'); }}});
  const headers = {...await keyOf(ME), 'x-store-writer': '1'.repeat(32), 'x-store-writer-secret': 'c'.repeat(64)};
  const response = await ready(new Request(`${SITE}/api/ready/send`, {method: 'POST', headers, body: JSON.stringify({do: 'ask', press: randomUUID(), names: ['code:1a2b3c4d'], job, turn: 1, by: 'person'})}), w.e, now);
  assert.equal(response.status, 401);
});
