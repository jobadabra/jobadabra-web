// Guard: release — the owner hears of each person whose Always on search fails, once a day, and once when it works again (shared/always-on-alert.js);
// without it one failed search on a quiet day stays silent (13 Dec 2026, run_e7866acb). Real migrations, fake Telegram only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tick} from '../../../shared/always-on-alert.js';
import {connect} from '../../../shared/notify.js';
import {alertOf} from '../../../shared/notify-registry.js';

const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', LOCKED = 'sqlite3.OperationalError: database is locked';
const at = time => new Date(`2026-12-${time}:00.000Z`);

async function world(t) {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url), kept = new Map(), sends = [], net = {down: false};
  t.after(() => db.close());
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  const fetcher = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)?.[1], body = JSON.parse(init?.body || '{}');
    const reply = (ok, result) => new Response(JSON.stringify({ok, result}), {status: ok ? 200 : 400});
    if (method === 'sendMessage') { if (net.down) return reply(false, {}); sends.push(body.text); return reply(true, {message_id: sends.length}); }
    if (method === 'getMe') return reply(true, {username: 'a_bot'});
    if (method === 'getChat') return reply(true, {title: 'x', id: body.chat_id});
    if (method === 'getUpdates') return reply(true, [{message: {chat: {id: 777}}}]);
    return reply(true, {});
  };
  const env = {STATS: {prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))}, STATS_SALT: 'salt', STATS_KEY: 'k3y', NOTIFY_SECRET: 'vault',
    WAITLIST: {get: async key => kept.get(key) ?? null, put: async (key, value) => { kept.set(key, value); }, delete: async key => { kept.delete(key); }}};
  await connect(env, 'engineering', BOT, '', fetcher, at('13T00:00'));
  sends.length = 0;
  let n = 0;
  /** One ended search of `who`; a failed one carries `error` (null: it gave no reason). */
  const ended = (who, time, status, error = null, slot = '') => db.prepare('INSERT INTO hosted_runs (id, account, slot, started_at, expires_at, finished_at, status, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(`run_${++n}`, `account-${who}`, slot || `slot-${n}`, at(time).toISOString(), at(time).toISOString(), at(time).toISOString(), status, error);
  return {env, sends, net, ended, tick: time => tick(env, at(time), fetcher)};
}

test('the alert is a registry event on Engineering, wired and on', () => {
  const alert = alertOf('always-on-failed');
  assert.deepEqual([alert.on, alert.wired, alert.channel], [true, true, 'engineering']);
});

test('one failed search sends one card with its reason and no person in it, and nothing more at the next ticks', async t => {
  const w = await world(t);
  w.ended('ann', '13T22:12', 'failed', LOCKED);
  await w.tick('13T22:15');
  await w.tick('13T22:20');
  await w.tick('14T09:00');
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /Always on search failed/);
  assert.ok(w.sends[0].includes(LOCKED) && w.sends[0].includes('run_1'), w.sends[0]);
  assert.doesNotMatch(w.sends[0], /account-ann/);
});

test('a person is told about at most once a day; another person has their own card', async t => {
  const w = await world(t);
  w.ended('ann', '13T08:00', 'failed', LOCKED);
  await w.tick('13T08:05');
  w.ended('ann', '13T12:00', 'failed', LOCKED);
  w.ended('bob', '13T12:00', 'failed', null);
  await w.tick('13T12:05');
  assert.equal(w.sends.length, 2);
  assert.match(w.sends[1], /gave no reason/);
  await w.tick('14T01:00');
  assert.equal(w.sends.length, 2, "yesterday's second failure is not told today");
  w.ended('ann', '14T08:00', 'failed', LOCKED);
  await w.tick('14T08:05');
  assert.equal(w.sends.length, 3);
});

test('the next good search says it works again, once; a person who never failed sends nothing', async t => {
  const w = await world(t);
  w.ended('ann', '13T08:00', 'failed', LOCKED);
  w.ended('bob', '13T08:00', 'ok');
  await w.tick('13T08:05');
  w.ended('ann', '14T08:00', 'ok');
  await w.tick('14T08:05');
  await w.tick('14T08:10');
  assert.equal(w.sends.length, 2);
  assert.match(w.sends[1], /works again/);
});

test('a failure kept quiet because the day had its card brings no "works again" of its own', async t => {
  const w = await world(t);
  for (const [time, status] of [['13T04:00', 'failed'], ['13T08:00', 'ok'], ['13T12:00', 'failed'], ['13T16:00', 'ok']]) {
    w.ended('ann', time, status, status === 'failed' ? LOCKED : null);
    await w.tick(time.replace(':00', ':05'));
  }
  assert.equal(w.sends.length, 2);
});

test('a card nobody could deliver is tried again; the person\'s own Test press is not an alert', async t => {
  const w = await world(t);
  w.ended('bob', '13T08:00', 'failed', LOCKED, 'test-2026-12-13T08:00');
  w.ended('ann', '13T08:00', 'failed', LOCKED);
  w.net.down = true;
  await w.tick('13T08:05');
  assert.equal(w.sends.length, 0);
  w.net.down = false;
  await w.tick('13T08:10');
  assert.equal(w.sends.length, 1);
});
