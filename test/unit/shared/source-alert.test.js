// The source alert (shared/source-alert.js): a fixed source that stops working is told to the owner once after two bad days in a row, and once when it is back.
// Fake sites, fake Telegram, real tables. Run: tools/site-run.sh node --test test/unit/shared/source-alert.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {SOURCES, tick} from '../../../shared/source-alert.js';
import {connect} from '../../../shared/notify.js';
import {alertOf} from '../../../shared/notify-registry.js';

function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))};
}
const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const at = (day, time = '19:00') => new Date(`2026-12-${day}T${time}:00Z`);

async function world() {
  const sends = [], asked = [], sites = {}, net = {down: false};
  const telegram = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)?.[1], body = JSON.parse(init?.body || '{}');
    const reply = (ok, result) => new Response(JSON.stringify({ok, result}), {status: ok ? 200 : 400});
    if (method === 'sendMessage') { if (net.down) return reply(false, {}); sends.push(body.text); return reply(true, {message_id: sends.length}); }
    if (method === 'getMe') return reply(true, {username: 'a_bot'});
    if (method === 'getChat') return reply(true, {title: 'x', id: body.chat_id});
    if (method === 'getUpdates') return reply(true, [{message: {chat: {id: 777}}}]);
    return reply(true, {});
  };
  const fetcher = async (url, init) => {
    if (String(url).startsWith('https://api.telegram.org/')) return telegram(url, init);
    const source = SOURCES.find(item => item.url === url);
    asked.push(source.id);
    const answer = sites[source.id] || {};
    if (answer.throws) throw new Error('fetch failed');
    const response = new Response(answer.body ?? `<x>${source.has}</x>`, {status: answer.status || 200});
    Object.defineProperty(response, 'url', {value: answer.url || url});
    return response;
  };
  const env = {WAITLIST: kv(), STATS: d1(), NOTIFY_SECRET: 'vault'};
  await connect(env, 'engineering', BOT, '', telegram, at('01'));
  sends.length = 0;
  const read = (who, day, board, failed) => env.STATS.db.prepare('INSERT OR REPLACE INTO board_reads (install, day, board, roles, regions, failed) VALUES (?, ?, ?, \'\', \'\', ?)').run(who, `2026-12-${day}`, board, failed ? 1 : 0);
  const used = (who, day, list, failed) => env.STATS.db.prepare('INSERT OR REPLACE INTO finder_reads (install, day, list, failed) VALUES (?, ?, ?, ?)').run(who, `2026-12-${day}`, list, failed ? 1 : 0);
  return {env, sends, asked, sites, net, read, used, tick: (day, time) => tick(env, at(day, time), fetcher)};
}

test('the alert is a registry event on Engineering, wired and on', () => {
  const alert = alertOf('source-down');
  assert.deepEqual([alert?.channel, alert?.wired, alert?.on, alert?.mode], ['engineering', true, true, 'changes']);
});

test('SwissDevJobs, 12 Dec 2026: a source that moves to another site is told after two days, once, with where it went; then once when it is back', async () => {
  const w = await world();
  w.sites.techtree = {url: 'https://other-company.example/sign-up?from=techtree'};
  await w.tick('02'); assert.deepEqual(w.sends, [], 'one bad day can be a short outage');
  await w.tick('03'); assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /🔴/); assert.match(w.sends[0], /TechTree/); assert.match(w.sends[0], /other-company\.example/); assert.ok(!/sign-up/.test(w.sends[0]), 'the site, not the whole address');
  await w.tick('04'); await w.tick('05'); assert.equal(w.sends.length, 1, 'one message while it stays down');
  delete w.sites.techtree;
  await w.tick('06'); assert.equal(w.sends.length, 2); assert.match(w.sends[1], /🟢/); assert.match(w.sends[1], /TechTree/);
  await w.tick('07'); assert.equal(w.sends.length, 2);
});

test('an error, no answer, or a page without the jobs each count; a good day between two bad ones starts the count again', async () => {
  const w = await world();
  w.sites.hn = {status: 503}; w.sites.jobicy = {throws: true}; w.sites.arbeitnow = {body: '<html>We moved</html>'}; w.sites.himalayas = {status: 500};
  await w.tick('02');
  delete w.sites.himalayas; await w.tick('03');
  assert.equal(w.sends.length, 3);
  w.sites.himalayas = {status: 500}; await w.tick('04');
  assert.equal(w.sends.length, 3, 'bad, good, bad is not two in a row');
});

test('every source is read once a day, however often the tick runs, also when the day crashed half way', async () => {
  const w = await world();
  await w.tick('02', '09:00'); assert.deepEqual(w.asked, [], 'the reads wait for the evening: the installs of the day have reported');
  for (const time of ['18:00', '18:05', '23:55']) await w.tick('02', time);
  assert.deepEqual([...w.asked].sort(), SOURCES.map(item => item.id).sort());
  w.env.STATS.prepare = () => { throw new Error('database down'); };
  await assert.rejects(w.tick('03', '18:00')); await w.tick('03', '18:05');
  assert.ok(w.asked.length <= 2 * SOURCES.length);
});

test('a site that refuses our server is not "down", and is left alone: 30 days after a 401/403, a day after a 429', async () => {
  const w = await world();
  w.sites.jobsch = {status: 403};
  for (const day of ['02', '03', '04', '05']) await w.tick(day);
  assert.equal(w.asked.filter(id => id === 'jobsch').length, 1);
  assert.deepEqual(w.sends, []);
  w.sites.jobicy = {status: 429};
  await w.tick('06'); await w.tick('07'); await w.tick('08');
  assert.equal(w.asked.filter(id => id === 'jobicy').length, 4 + 2, 'asked on 6 and 8, not on 7');
});

test('people\'s apps: two that failed and none that read it make a bad day, also for a site that refuses our server', async () => {
  const w = await world();
  w.sites.jobsch = {status: 403};
  w.read('aaaa', '02', 'jobsch', true); w.read('bbbb', '02', 'jobsch', true); await w.tick('02');
  w.read('aaaa', '03', 'jobsch', true); w.read('bbbb', '03', 'jobsch', true); await w.tick('03');
  assert.equal(w.sends.length, 1); assert.match(w.sends[0], /jobs\.ch/); assert.match(w.sends[0], /2 people/);
  w.read('aaaa', '04', 'jobsch', false); await w.tick('04');
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /🟢/);
});

test('the employer finder in people\'s apps: a list that fails there is told also when our server is refused, and so are its AI checks, which have no address of their own', async () => {
  const w = await world();
  w.sites.wikidata = {status: 403};
  for (const day of ['02', '03']) {
    for (const who of ['aaaa', 'bbbb']) { w.used(who, day, 'wikidata', true); w.used(who, day, 'ai', true); }
    await w.tick(day);
  }
  assert.equal(w.sends.length, 2);
  assert.match(w.sends.join('\n'), /Wikidata stopped working/); assert.match(w.sends.join('\n'), /The AI checks of new employers stopped working/);
  assert.ok(!w.asked.includes('finder-ai'), 'nothing to read for the AI checks');
  w.used('aaaa', '04', 'ai', false); await w.tick('04');
  assert.equal(w.sends.length, 3); assert.match(w.sends[2], /🟢/); assert.match(w.sends[2], /AI checks/);
});

test('one person\'s failed read proves nothing, and one that read it proves the source is up', async () => {
  const w = await world();
  for (const day of ['02', '03']) { w.read('aaaa', day, 'himalayas', true); await w.tick(day); }
  assert.deepEqual(w.sends, [], 'one person may be offline');
  w.sites.jobicy = {status: 500};
  for (const day of ['04', '05']) { w.read('cccc', day, 'jobicy', false); await w.tick(day); }
  assert.deepEqual(w.sends, [], 'it failed for our server only');
});

test('a message nobody could deliver is sent at a later tick, without reading the sites again', async () => {
  const w = await world();
  w.sites.hn = {status: 500};
  await w.tick('02'); w.net.down = true; await w.tick('03', '18:00');
  const reads = w.asked.length;
  assert.deepEqual(w.sends, []);
  w.net.down = false; await w.tick('03', '20:00');
  assert.equal(w.sends.length, 1); assert.equal(w.asked.length, reads);
});
