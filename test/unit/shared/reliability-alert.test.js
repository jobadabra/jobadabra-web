// The three alerts about applying (shared/reliability-alert.js): once each until it is over, real users only, the approved words.
// Guard: data — without it an alert could repeat every five minutes, count our own computers, or fire on one form.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {heldCard} from '../../../shared/owner-cards.js';
import {connect} from '../../../shared/notify.js';
import {checkRise, nothingLearned, tick} from '../../../shared/reliability-alert.js';

const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', NOW = new Date('2026-12-23T12:00:00Z');
function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
async function world() {
  const sends = [];
  const fetcher = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)?.[1], body = JSON.parse(init?.body || '{}');
    const reply = result => new Response(JSON.stringify({ok: true, result}));
    if (method === 'sendMessage') { sends.push(body.text); return reply({message_id: sends.length}); }
    if (method === 'getMe') return reply({username: 'a_bot'});
    if (method === 'getChat') return reply({title: 'x', id: body.chat_id});
    if (method === 'getUpdates') return reply([{message: {chat: {id: 777}}}]);
    return reply({});
  };
  const env = {WAITLIST: kv(), STATS: d1(), NOTIFY_SECRET: 'vault'};
  await connect(env, 'engineering', BOT, '', fetcher, NOW);
  sends.length = 0;
  const add = (install, data, at = '2026-12-23T09:00:00Z') => env.STATS.db.prepare("INSERT INTO telemetry (at, day, install, version, platform, kind, fingerprint, summary, data) VALUES (?, ?, ?, '0.9.107', 'darwin', 'application', 'application', 'Application counts', ?)")
    .run(at, at.slice(0, 10), install, JSON.stringify(data));
  return {env, sends, add, run: (now = NOW) => tick(env, now, fetcher)};
}

test('a held answer is told once, again only after a day with none; our own computer never', async () => {
  const w = await world();
  w.env.STATS.db.prepare("INSERT INTO not_users (install, at) VALUES ('install-mine-1', '2026-12-01')").run();
  w.add('install-mine-1', {job: 'j0', held: {our_mark: 1}});
  assert.deepEqual(await w.run(), []);
  w.add('install-user-1', {job: 'j1', problems: ['held'], held: {our_mark: 1}});
  assert.deepEqual(await w.run(), ['held']);
  assert.match(w.sends[0], /1 form: the answer still had one of our internal notes in it\./);
  assert.match(w.sends[0], /Version 0\.9\.107\./);
  assert.deepEqual(await w.run(), []);
  assert.deepEqual(await w.run(new Date('2026-12-25T12:00:00Z')), []);   // a day with none: over
  w.add('install-user-1', {job: 'j2', held: {old_date: 1}}, '2026-12-25T12:30:00Z');
  assert.deepEqual(await w.run(new Date('2026-12-25T13:00:00Z')), ['held']);
  assert.match(w.sends[1], /the answer gave a date that has already passed\./);
});

test('nothing learned: 10 forms in a row with AI answers, a form that learned starts again, an unsaid one neither', () => {
  const form = (n, more) => ({install: 'a', first: String(n).padStart(2, '0'), last: '2026-12-23T09:00:00Z', from: {ai: 1}, learned: {gained: 0}, ...more});
  const nine = Array.from({length: 9}, (_, n) => form(n));
  assert.equal(nothingLearned(nine), null);
  assert.equal(nothingLearned([...nine, form(9, {learned: undefined})]), null);
  assert.deepEqual(nothingLearned([...nine, form(9)]), {installs: 1, last: '2026-12-23T09:00:00Z'});
  assert.equal(nothingLearned([...nine, form(9), form(10, {learned: {added: 1}})]), null);
});

test('site checks: a rise of 20 points on enough applications from enough installations, never on one form', () => {
  const versions = [['0.9.99', 30, 2, 3], ['0.9.100', 20, 6, 3]], before = {of: 30, stopped: 2, installs: 3};
  assert.deepEqual(checkRise({versions, before}), {version: '0.9.100', after: {stopped: 6, of: 20}, before: {stopped: 2, of: 30}});
  assert.equal(checkRise({versions: [['0.9.100', 1, 1, 1]], before}), null);
  assert.equal(checkRise({versions: [['0.9.100', 20, 4, 3]], before}), null);
  assert.equal(checkRise({versions, before: {of: 30, stopped: 2, installs: 2}}), null);
});

test('a held report that names no kind still says something', () => {
  assert.match(heldCard({forms: 2, reasons: [], version: '0.9.107'}).text, /2 forms: our last check stopped the answer\. The reason was not recorded\./);
});
