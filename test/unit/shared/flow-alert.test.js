// The flow health alert (shared/flow-alert.js): a key flow that breaks for people is told once per flow and app version, and once when it works again; what a person chose to stop is never an alert.
// Reports go in through the real route; fake Telegram only. Run: tools/site-run.sh node --test test/unit/shared/flow-alert.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {tick} from '../../../shared/flow-alert.js';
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
const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const T0 = Date.now() - 2 * DAY;   // the route stamps the day of receipt with the real clock, so the story plays in the last days

async function world() {
  const sends = [], net = {down: false};
  const fetcher = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)?.[1], body = JSON.parse(init?.body || '{}');
    const reply = (ok, result) => new Response(JSON.stringify({ok, result}), {status: ok ? 200 : 400});
    if (method === 'sendMessage') { if (net.down) return reply(false, {}); sends.push(body.text); return reply(true, {message_id: sends.length}); }
    if (method === 'getMe') return reply(true, {username: 'a_bot'});
    if (method === 'getChat') return reply(true, {title: 'x', id: body.chat_id});
    if (method === 'getUpdates') return reply(true, [{message: {chat: {id: 777}}}]);
    return reply(true, {});
  };
  const env = {WAITLIST: kv(), STATS: d1(), STATS_SALT: 'salt', STATS_KEY: 'k3y', NOTIFY_SECRET: 'vault', ASSETS: {fetch: () => new Response('asset')}};
  await connect(env, 'engineering', BOT, '', fetcher, new Date(T0));
  sends.length = 0;
  let n = 0;
  /** One whole attempt by `who` that ended at T0 + at. */
  const end = async (who, at, outcome, {flow = 'gmail', version = '0.9.50', ...rest} = {}) => {
    const base = {kind: 'flow', install: `install-${who}`, version, platform: 'darwin', flow, attempt: String(++n).padStart(8, 'a'), at: new Date(T0 + at).toISOString()};
    const response = await worker.fetch(new Request('https://www.jobadabra.top/report/telemetry', {method: 'POST', body: JSON.stringify({events: [{...base, act: 'start'}, {...base, act: 'end', outcome, ...rest}]})}), env, {});
    assert.equal(response.status, 200);
  };
  return {env, sends, net, end, judge: at => tick(env, new Date(T0 + at), fetcher)};
}
const hung = {step: 'consent', reason: 'no-answer', seconds: 720};

test('the alert is a registry event on Engineering, wired and on', () => {
  const alert = alertOf('flow-broken');
  assert.deepEqual([alert?.channel, alert?.wired, alert?.on, alert?.mode], ['engineering', true, true, 'changes']);
});

test('a flow that never worked in this version: one card at its first failure, naming flow, version and step; nothing more while it stays broken', async () => {
  const w = await world();
  await w.judge(0); assert.deepEqual(w.sends, [], 'no reports, no card');
  await w.end('aaaa', 1 * MIN, 'abandoned', hung);
  await w.judge(5 * MIN);
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /🔴/); assert.match(w.sends[0], /Connect Gmail/); assert.match(w.sends[0], /0\.9\.50/); assert.match(w.sends[0], /consent: no-answer/);
  assert.ok(!/install-/.test(w.sends[0]), 'no install id in the message');
  await w.end('bbbb', 6 * MIN, 'failed', {step: 'link', reason: 'site'});
  await w.judge(10 * MIN); await w.judge(15 * MIN);
  assert.equal(w.sends.length, 1);
});

test('a flow that worked in this version: one failure is quiet, a second person\'s within 24 h is told, two a day apart are not', async () => {
  const w = await world();
  await w.end('cccc', 0, 'ok', {step: 'save'});
  await w.end('aaaa', 1 * MIN, 'failed', {step: 'link', reason: 'site'});
  await w.judge(5 * MIN); assert.deepEqual(w.sends, []);
  await w.end('bbbb', 26 * HOUR, 'failed', {step: 'link', reason: 'site'});
  await w.judge(26 * HOUR + MIN); assert.deepEqual(w.sends, [], 'the first is older than 24 h');
  await w.end('dddd', 27 * HOUR, 'abandoned', hung);
  await w.judge(27 * HOUR + MIN); assert.equal(w.sends.length, 1); assert.match(w.sends[0], /2 people/);
});

test('one person failing 3 times in a row is told; a success in between is not a row', async () => {
  const w = await world();
  await w.end('aaaa', 0, 'ok');
  for (const at of [1, 2]) await w.end('aaaa', at * MIN, 'failed', {step: 'save', reason: 'failed'});
  await w.end('aaaa', 3 * MIN, 'ok'); await w.end('aaaa', 4 * MIN, 'failed', {step: 'save', reason: 'failed'});
  await w.judge(5 * MIN); assert.deepEqual(w.sends, []);
  for (const at of [6, 7]) await w.end('aaaa', at * MIN, 'failed', {step: 'save', reason: 'failed'});
  await w.judge(8 * MIN); assert.equal(w.sends.length, 1); assert.match(w.sends[0], /3 times in a row/);
});

test('a quick cancel, a hand-over and being offline are never an alert; cancelling after a minute is what a stuck person does and counts for the row', async () => {
  const w = await world();
  for (const who of ['aaaa', 'bbbb', 'cccc']) { await w.end(who, MIN, 'cancelled', {step: 'consent', seconds: 8}); await w.end(who, 2 * MIN, 'handoff'); await w.end(who, 3 * MIN, 'failed', {step: 'save', reason: 'offline'}); }
  await w.end('aaaa', 4 * MIN, 'cancelled', {step: 'consent', seconds: 200});
  await w.judge(5 * MIN); assert.deepEqual(w.sends, [], 'one slow cancel alone is not "never worked"');
  await w.end('bbbb', 6 * MIN, 'cancelled', {step: 'consent', seconds: 200});
  await w.judge(7 * MIN); assert.equal(w.sends.length, 1);
});

test('it works again: one 🟢 when a person it failed for succeeds, the old failures do not open it again, new ones do', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'abandoned', hung); await w.end('bbbb', 2 * MIN, 'abandoned', hung);
  await w.judge(5 * MIN); assert.equal(w.sends.length, 1);
  await w.end('cccc', 6 * MIN, 'ok'); await w.judge(7 * MIN); assert.equal(w.sends.length, 1, 'one success of somebody else is not proof');
  await w.end('aaaa', 8 * MIN, 'ok');
  await w.judge(10 * MIN); await w.judge(15 * MIN); await w.judge(20 * MIN);
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /🟢[\s\S]*works again/);
  await w.end('aaaa', 30 * MIN, 'failed', {step: 'link', reason: 'site'}); await w.end('bbbb', 31 * MIN, 'failed', {step: 'link', reason: 'site'});
  await w.judge(35 * MIN); assert.equal(w.sends.length, 3); assert.match(w.sends[2], /🔴/);
});

test('each flow and each version has its own card', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', {step: 'link', reason: 'site'}); await w.end('aaaa', 2 * MIN, 'failed', {flow: 'google', step: 'save', reason: 'failed'}); await w.end('bbbb', 3 * MIN, 'failed', {version: '0.9.51', step: 'link', reason: 'site'});
  await w.judge(5 * MIN); await w.judge(10 * MIN);
  assert.equal(w.sends.length, 3);
});

test('a card Telegram did not take is tried again at the next tick', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', {step: 'link', reason: 'site'});
  w.net.down = true; await w.judge(5 * MIN); assert.equal(w.sends.length, 0);
  w.net.down = false; await w.judge(10 * MIN); assert.equal(w.sends.length, 1);
});

test('success 20 points below the week before is told once, with 10 attempts from 3 people in both weeks; a small sample is not', async () => {
  const {judge} = await import('../../../shared/flow-alert.js');
  const now = Date.parse('2026-12-12T12:00:00Z');
  // Spread over days and people, so neither "2 people in 24 h" nor "3 in a row" is what fires.
  const week = (back, bad, total, people = 5) => Array.from({length: total}, (_, i) => ({install: `p${i % people}`, flow: 'cv', version: '0.9.50', attempt: `${back}${i}`, at: new Date(now - back * DAY - (i % 6) * DAY - 2 * HOUR - i * MIN).toISOString(),
    outcome: i < bad ? 'failed' : 'ok', step: 'read', reason: 'failed', seconds: 3}));
  const rates = list => judge(list, now, {}).events.filter(event => event.rule === 'rate');
  const [event] = rates([...week(7, 0, 12), ...week(0, 4, 12)]);
  assert.deepEqual([event.before, event.after], [1, 2 / 3]);
  const opened = judge([...week(7, 0, 12), ...week(0, 4, 12)], now, {});
  assert.deepEqual(judge([...week(7, 0, 12), ...week(0, 4, 12)], now + 5 * MIN, opened.state).events, [], 'told once');
  const later = list => judge(list, now + 5 * MIN, opened.state).events.map(event => event.kind);
  assert.deepEqual(later([...week(7, 0, 12), ...week(0, 4, 9)]), [], 'a quiet week is no recovery');
  assert.deepEqual(later([...week(7, 0, 12), ...week(0, 2, 12)]), [], '17 points below: not told as a recovery, so it cannot flap on the line');
  assert.deepEqual(later([...week(7, 4, 12), ...week(0, 4, 12)]), [], 'the bad week became the week before: still broken');
  assert.deepEqual(later([...week(7, 4, 12), ...week(0, 1, 12)]), ['up'], 'back within 10 points of what it was');
  assert.deepEqual(rates([...week(7, 0, 12), ...week(0, 2, 12)]), [], '17 points');
  assert.deepEqual(rates([...week(7, 0, 12), ...week(0, 4, 9)]), [], '9 attempts');
  assert.deepEqual(rates([...week(7, 0, 3), ...week(0, 4, 12)]), [], 'the week before says too little');
  assert.deepEqual(rates([...week(7, 0, 12), ...week(0, 4, 12, 2)]), [], '2 people');
});

test('setup is told only when fewer finish than the week before: people who leave it, even in a row or on the same day, are no alert', async () => {
  const {judge} = await import('../../../shared/flow-alert.js');
  const now = Date.parse('2026-12-12T12:00:00Z');
  const week = (back, left, total) => Array.from({length: total}, (_, i) => ({install: `s${back}-${i}`, flow: 'setup', version: '0.9.50', attempt: 'setup', at: new Date(now - back * DAY - (i % 6) * HOUR - HOUR).toISOString(),
    outcome: i < left ? 'abandoned' : 'ok', step: 'cv', reason: i < left ? 'not-finished' : null, seconds: null}));
  assert.deepEqual(judge(week(0, 4, 4), now, {}).events, []);
  assert.deepEqual(judge([...week(7, 5, 10), ...week(0, 8, 10)], now, {}).events.map(event => [event.kind, event.flow, event.rule]), [['down', 'setup', 'rate']]);
});
