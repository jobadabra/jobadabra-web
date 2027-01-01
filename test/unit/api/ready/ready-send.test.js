// Guard: money and privacy — without it one application could go twice from two computers of one person, or a job that never went could stay locked for good.
// Plays POST /api/ready/send through the real routes and databases. Everyone here is made up.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {ME, SITE, keyOf, later, now, trial} from './held-trial.js';

const hex = text => createHash('sha256').update(text).digest('hex');
const NAMES = [`link:${hex('https://jobs.example/acme')}`, 'code:1a2b3c4d'];
const writer = name => ({'x-store-writer': hex(name).slice(0, 32), 'x-store-writer-secret': hex(`${name} secret`)});

function records() {
  const db = new DatabaseSync(':memory:'), folder = new URL('../../../../db/record-migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) db.exec(readFileSync(new URL(file, folder), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), now: () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}), async run() { return this.now(); },
    first: async () => db.prepare(text).get(...args) ?? null, all: async () => ({results: db.prepare(text).all(...args)})});
  const batch = async list => { db.exec('BEGIN'); try { const done = list.map(one => one.now()); db.exec('COMMIT'); return done; } catch (error) { db.exec('ROLLBACK'); throw error; } };
  return {db, prepare: text => statement(text), batch};
}
function site() {
  const w = trial('', {});
  w.e.RECORDS = records();
  w.e.SENT_KEY = 'k'.repeat(32);
  w.e.SEND_RECORD = 'on';
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES ('acc_a', 'h', 'a@example.com', 'pro', 'active', 'x')").run();
  w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(ME);
  return w;
}
const post = async (w, path, body, headers = {}, at = now) => {
  const response = await ready(new Request(`${SITE}/api/ready/${path}`, {method: 'POST', headers: {...await keyOf(ME), ...headers}, body: JSON.stringify(body)}), w.e, at);
  return {status: response.status, ...(await response.json())};
};
const send = (w, body, at = now, machine = 'mac') => post(w, 'send', {job: 'j1', names: NAMES, ...body}, writer(machine), at);
async function held() { const w = site(), got = await post(w, 'lock', {do: 'take', job: 'j1'}); return {w, turn: got.turn}; }
const ask = (w, turn, press, by = 'automatic', at = now, machine = 'mac') => send(w, {do: 'ask', press, turn, by}, at, machine);
const old = w => w.e.STATS.db.prepare('SELECT attempt, ended FROM ready_attempts').all().map(row => ({...row}));
const lines = w => w.e.RECORDS.db.prepare('SELECT state FROM send_record ORDER BY at, state').all().map(row => row.state);

test('a yes writes both the record and the old lock; asked again under the same press it is refused', async () => {
  const {w, turn} = await held(), press = randomUUID();
  assert.equal((await ask(w, turn, press)).status, 200);
  assert.deepEqual([lines(w), old(w)], [['open'], [{attempt: press, ended: null}]]);
  assert.deepEqual(await ask(w, turn, press).then(got => [got.status, got.why]), [409, 'used']);
});

test('a second machine with a copy of the app\'s data is refused, is told where, and its word frees nothing', async () => {
  const {w, turn} = await held(), press = randomUUID();
  await ask(w, turn, press);
  const other = await ask(w, turn, randomUUID(), 'person', now, 'second');
  assert.deepEqual([other.status, other.why, other.press, other.where], [409, 'open', press, 'computer']);
  await send(w, {do: 'ended', press, how: 'nothing_pressed'}, now, 'second');
  assert.deepEqual([lines(w), old(w)], [['open'], [{attempt: press, ended: null}]]);
});

test('nothing pressed: the next press may go, also automatic; said again late, it does not free that next one', async () => {
  const {w, turn} = await held(), one = randomUUID(), two = randomUUID();
  await ask(w, turn, one);
  await send(w, {do: 'ended', press: one, how: 'nothing_pressed'});
  assert.equal((await ask(w, turn, two)).status, 200);
  assert.equal((await send(w, {do: 'ended', press: one, how: 'nothing_pressed'})).status, 200);
  assert.deepEqual([old(w)[0].ended, (await ask(w, turn, randomUUID(), 'person')).why], [null, 'open']);
});

test('sent is final for both; "No" waits while the press may be on its way, then only their own press goes', async () => {
  const {w, turn} = await held(), one = randomUUID();
  await ask(w, turn, one);
  assert.equal((await send(w, {do: 'answer', press: one, sent: false})).why, 'young');
  await send(w, {do: 'ended', press: one, how: 'no_word'});
  assert.equal((await send(w, {do: 'answer', press: one, sent: false}, later(5))).status, 200);
  await post(w, 'lock', {do: 'take', job: 'j1'}, {}, later(5));
  const turn2 = w.e.STATS.db.prepare('SELECT turn FROM ready_locks WHERE job = \'j1\'').get().turn;
  assert.equal((await ask(w, turn2, randomUUID(), 'automatic', later(5))).why, 'not_sent');
  const two = randomUUID(), mine = await ask(w, turn2, two, 'person', later(5));
  assert.equal(mine.status, 200, JSON.stringify(mine));
  await send(w, {do: 'ended', press: two, how: 'sent'}, later(5));
  assert.deepEqual([old(w)[0].ended, (await ask(w, turn2, randomUUID(), 'person', later(9))).why], ['confirmed', 'sent']);
});

test('the old lock refuses: the record takes the press back', async () => {
  const {w, turn} = await held();
  const got = await ask(w, turn + 1, randomUUID());
  assert.deepEqual([got.status, got.why, lines(w)], [409, 'old_turn', ['nothing_pressed']]);
});

test('a press in their own browser is recorded for both, and nothing sends it again', async () => {
  const {w, turn} = await held();
  assert.equal((await send(w, {do: 'pressed', press: randomUUID()})).status, 200);
  const got = await ask(w, turn, randomUUID(), 'person');
  assert.deepEqual([got.why, got.where], ['open', 'here']);
  assert.equal((await send(w, {do: 'list'}, now, 'second')).presses[0].where, 'browser');
});

test('no record, no send; no writer, no account or a bad name: never a yes', async () => {
  const {w, turn} = await held();
  delete w.e.SENT_KEY;
  assert.equal((await ask(w, turn, randomUUID())).status, 503);
  assert.deepEqual(old(w), []);
  w.e.SENT_KEY = 'k'.repeat(32);
  assert.equal((await post(w, 'send', {do: 'ask', job: 'j1', press: randomUUID(), names: NAMES, turn, by: 'person'})).status, 400);
  assert.equal((await send(w, {do: 'ask', press: randomUUID(), names: ['https://jobs.example/acme'], turn, by: 'person'})).status, 400);
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  assert.equal((await ask(w, turn, randomUUID())).status, 401);
});

test('asked through this route, a Send another computer made before the switch is refused too; if it cannot be carried over, "later"', async () => {
  const {w, turn} = await held(), other = '99999999-2222-4333-8444-555555555555';
  w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(other);
  w.e.STATS.db.prepare("INSERT INTO ready_attempts (install, session, job, attempt, batch, at, state, ended) VALUES (?, 'computer', 'j1', ?, '', 'x', 'submitted', 'confirmed')").run(other, randomUUID());
  const real = w.e.RECORDS.batch;
  w.e.RECORDS.batch = async () => { throw new Error('down'); };
  assert.equal((await ask(w, turn, randomUUID(), 'person')).status, 503);
  w.e.RECORDS.batch = real;
  const got = await ask(w, turn, randomUUID(), 'person');
  assert.deepEqual([got.status, got.why], [409, 'sent']);
});
