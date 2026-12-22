// The alert of a problem the app noticed by itself (shared/problem-alert.js): one 🔴 per cause and version on its first report, one 🟢 when it is quiet for 7 days in a version still in use.
// Reports go in through the real route; fake Telegram only. Run: tools/site-run.sh node --test test/unit/shared/problem-alert.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {collect} from '../../../api/telemetry.js';
import {alertOf} from '../../../shared/notify-registry.js';
import {connect} from '../../../shared/notify.js';
import {tick} from '../../../shared/problem-alert.js';

function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Date.parse('2026-12-21T10:00:00Z');

async function world() {
  const sends = [], net = {down: false};
  const fetcher = async (url, init) => {
    const method = /\/(\w+)$/.exec(url)?.[1], body = JSON.parse(init?.body || '{}'), reply = (ok, result) => new Response(JSON.stringify({ok, result}), {status: ok ? 200 : 400});
    if (method === 'sendMessage') { if (net.down) return reply(false, {}); sends.push(body.text); return reply(true, {message_id: sends.length}); }
    if (method === 'getMe') return reply(true, {username: 'a_bot'});
    if (method === 'getChat') return reply(true, {title: 'x', id: body.chat_id});
    return reply(true, method === 'getUpdates' ? [{message: {chat: {id: 777}}}] : {});
  };
  const env = {WAITLIST: kv(), STATS: d1(), STATS_SALT: 'salt', NOTIFY_SECRET: 'vault'};
  await connect(env, 'engineering', BOT, '', fetcher, new Date(T0));
  sends.length = 0;
  /** One report that arrived at T0 + at; `made` is the app's own time when it differs. */
  const send = async (at, fields = {}, made = at) => {
    const event = {kind: 'problem', install: 'install-aaaa', version: '0.9.81', platform: 'darwin', at: new Date(T0 + made).toISOString(), signal: 'state', check: 'step-without-page', flow: 'background', step: 'fill', code: 'no-form', attempt: 'aaaa1111', ...fields};
    assert.equal((await collect(new Request('https://x/report/telemetry', {method: 'POST', body: JSON.stringify({events: [event]})}), env, new Date(T0 + at))).status, 200);
  };
  return {env, sends, net, send, alive: (at, version = '0.9.81') => send(at, {kind: 'health', version}), judge: at => tick(env, new Date(T0 + at), fetcher)};
}

test('the alert is a registry event on Engineering, wired and on, and names no address', () => {
  const alert = alertOf('app-problem');
  assert.deepEqual([alert?.channel, alert?.wired, alert?.on, alert?.mode, alert?.namesAddress], ['engineering', true, true, 'changes', undefined]);
});

test('the first report is told with true numbers and no rate; the same cause is not told again, also from another person', async () => {
  const w = await world();
  await w.judge(0); assert.deepEqual(w.sends, []);
  await w.send(MIN); await w.judge(5 * MIN);
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /^🔴 <b>A step needs a page that is closed \(0\.9\.81\)<\/b>/);
  assert.match(w.sends[0], /📍 no application form was found \(fill: no-form\)/);
  assert.match(w.sends[0], /📊 1 install, 1 time$/m);
  assert.match(w.sends[0], /👤 install install- · v0\.9\.81 · macOS$/m);
  assert.doesNotMatch(w.sends[0], /never|%| of \d/);
  await w.send(6 * MIN, {install: 'install-bbbb', attempt: 'bbbb2222'}); await w.judge(10 * MIN); await w.judge(3 * DAY);
  assert.equal(w.sends.length, 1);
});

test('one attempt is told once per check, also when a later report of it has another code; another attempt, check or version is news', async () => {
  const w = await world();
  await w.send(MIN, {code: 'other'}); await w.judge(5 * MIN);
  await w.send(6 * MIN, {code: 'unclear'}); await w.judge(10 * MIN); assert.equal(w.sends.length, 1);
  await w.send(11 * MIN, {code: 'unclear', attempt: 'bbbb2222'}); await w.judge(15 * MIN); assert.equal(w.sends.length, 2);
  await w.send(16 * MIN, {check: 'kept-missing'}); await w.send(16 * MIN, {version: '0.9.82', code: 'other'}); await w.judge(20 * MIN); assert.equal(w.sends.length, 4);
});

test('two causes that begin with the same 60 characters are both told', async () => {
  const w = await world(), long = 'a-reason-with-many-many-many-letters-';
  await w.send(MIN, {code: `${long}a`}); await w.send(MIN, {code: `${long}b`, attempt: 'bbbb2222'}); await w.judge(5 * MIN);
  assert.equal(w.sends.length, 2);
});

test('an attempt whose flow failed is told by the flow alert alone; one whose flow ended well, was offline, or has no attempt id is told here', async () => {
  const w = await world(), end = (attempt, outcome, reason, flow = 'background') => ({kind: 'flow', act: 'end', attempt, outcome, reason, flow});
  await w.send(MIN, end('aaaa1111', 'failed', 'no-form')); await w.send(MIN); await w.judge(5 * MIN); assert.deepEqual(w.sends, []);
  await w.send(6 * MIN, end('bbbb2222', 'ok')); await w.send(6 * MIN, {attempt: 'bbbb2222'}); await w.judge(10 * MIN); assert.equal(w.sends.length, 1);
  await w.send(11 * MIN, end('cccc3333', 'failed', 'offline')); await w.send(11 * MIN, {attempt: 'cccc3333', check: 'two-states'}); await w.judge(15 * MIN); assert.equal(w.sends.length, 2);
  await w.send(16 * MIN, {attempt: undefined, check: 'counter-rows'}); await w.judge(20 * MIN); assert.equal(w.sends.length, 3);
});

test('a failed flow that arrives too late for the flow alert leaves its problem to this one; one the flow alert told stays told on the days after', async () => {
  const w = await world(), failed = {kind: 'flow', act: 'end', outcome: 'failed', reason: 'no-form', check: undefined, signal: undefined};
  await w.send(2 * DAY, failed, 0); await w.send(2 * DAY, {}, 0); await w.judge(2 * DAY + MIN);
  assert.equal(w.sends.length, 1, 'the app was offline for two days: nobody else tells it');
  const later = {attempt: 'bbbb2222', check: 'kept-missing'};
  await w.send(3 * DAY, {...failed, attempt: 'bbbb2222'}); await w.send(3 * DAY, later);
  for (const at of [3 * DAY + MIN, 4 * DAY + HOUR, 10 * DAY]) await w.judge(at);
  assert.equal(w.sends.length, 1, 'told by the flow alert on its day, and not a second time when that day is over');
});

test('quiet again after 7 days without a report, only while the version still reports anything; told once', async () => {
  const w = await world();
  await w.send(0); await w.judge(5 * MIN);
  await w.judge(8 * DAY); assert.equal(w.sends.length, 1, 'nobody uses this version any more: silence proves nothing');
  await w.alive(8 * DAY, '0.9.82'); await w.judge(8 * DAY + MIN); assert.equal(w.sends.length, 1, 'another version proves nothing either');
  await w.alive(8 * DAY); await w.judge(8 * DAY + 5 * MIN); await w.judge(8 * DAY + 10 * MIN);
  assert.equal(w.sends.length, 2);
  assert.match(w.sends[1], /^🟢 <b>Quiet again: A step needs a page that is closed \(0\.9\.81\)<\/b>/);
});

test('a report in those 7 days keeps it open, with no second message', async () => {
  const w = await world();
  await w.send(0); await w.judge(5 * MIN);
  await w.send(4 * DAY, {attempt: 'bbbb2222'}); await w.alive(8 * DAY); await w.judge(8 * DAY + MIN); assert.equal(w.sends.length, 1);
  await w.alive(11 * DAY); await w.judge(11 * DAY + MIN); assert.equal(w.sends.length, 2);
});

test('closed, it opens again only on a report made later: not on an old one that arrives late, nor when its reports are read no more', async () => {
  const w = await world();
  await w.send(0); await w.judge(5 * MIN); await w.alive(8 * DAY); await w.judge(8 * DAY + MIN); assert.equal(w.sends.length, 2);
  await w.send(9 * DAY, {attempt: 'bbbb2222'}, 5 * DAY);
  for (const at of [9 * DAY + MIN, 15 * DAY, 23 * DAY]) await w.judge(at);
  assert.equal(w.sends.length, 2, 'an app that was offline');
  await w.send(23 * DAY + HOUR, {attempt: 'cccc3333'}); await w.judge(23 * DAY + 2 * HOUR);
  assert.equal(w.sends.length, 3); assert.match(w.sends[2], /^🔴/);
});

test('a report that arrives a week late is still told, and is not called quiet five minutes later', async () => {
  const w = await world();
  await w.send(9 * DAY, {}, 0); await w.alive(9 * DAY); await w.judge(9 * DAY + MIN); await w.judge(9 * DAY + 6 * MIN);
  assert.equal(w.sends.length, 1);
});

test('a computer whose clock is a year ahead does not keep a cause open', async () => {
  const w = await world();
  await w.send(0, {}, 365 * DAY); await w.judge(5 * MIN); assert.equal(w.sends.length, 1);
  await w.alive(20 * DAY); await w.judge(20 * DAY + MIN); assert.equal(w.sends.length, 2);
});

test('a card Telegram did not take is tried again at the next tick, the red one and the green one', async () => {
  const w = await world();
  await w.send(0); w.net.down = true; await w.judge(5 * MIN); assert.equal(w.sends.length, 0);
  w.net.down = false; await w.judge(10 * MIN); assert.equal(w.sends.length, 1);
  await w.alive(8 * DAY); w.net.down = true; await w.judge(8 * DAY + MIN); w.net.down = false; await w.judge(8 * DAY + 6 * MIN);
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /^🟢/);
});

test('our own computer is named as such', async () => {
  const w = await world();
  w.env.STATS.db.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').run('install-aaaa', '2026-12-21');
  await w.send(MIN); await w.judge(5 * MIN);
  assert.match(w.sends[0], /👤 .* · 🧪 our own computer$/m);
});

// The owner's card of 22 Dec 2026 16:45: "The notices panel: somebody struggled (…) · circle", red, from a test on their own computer.
test('a struggle says what the person did, and a try on our own computer does not use up the message a real person needs', async () => {
  const w = await world(), circle = {signal: 'struggle', check: undefined, button: 'panel-notices', code: 'circle', n: 3, flow: undefined, step: undefined};
  await w.env.STATS.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').bind('install-ours', new Date(T0).toISOString()).run();
  await w.send(MIN, {...circle, install: 'install-ours'}); await w.judge(5 * MIN);
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /^🟡 <b>Our own computer: The notices panel was opened and closed 3 times in a minute \(0\.9\.81\)<\/b>/);
  assert.doesNotMatch(w.sends[0], /circle|struggled/);
  await w.send(6 * MIN, {...circle, install: 'install-ours', attempt: 'cccc3333'}); await w.judge(10 * MIN);
  assert.equal(w.sends.length, 1, 'ours is told once a week');
  await w.send(11 * MIN, {...circle, attempt: 'bbbb2222'}); await w.judge(15 * MIN);
  assert.equal(w.sends.length, 2, 'the real person is still heard');
  assert.match(w.sends[1], /^🔴 <b>The notices panel was opened and closed 3 times in a minute \(0\.9\.81\)<\/b>/);
  assert.match(w.sends[1], /📊 1 install, 1 time$/m);
  await w.send(8 * DAY, {...circle, install: 'install-ours', attempt: 'dddd4444'}); await w.judge(8 * DAY + 5 * MIN);
  assert.equal(w.sends.filter(text => text.startsWith('🟡')).length, 2, 'ours again after a week');
});

// Found in review on #791: the switchboard holds a message whose state equals the last one, so ours, alone, was never told again.
test('our own repeat a week later is told even when nothing else was told in between', async () => {
  const w = await world(), circle = {signal: 'struggle', check: undefined, button: 'panel-notices', code: 'circle', n: 3, flow: undefined, step: undefined, install: 'install-ours'};
  await w.env.STATS.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').bind('install-ours', new Date(T0).toISOString()).run();
  await w.send(MIN, circle); await w.judge(5 * MIN);
  await w.send(8 * DAY, {...circle, attempt: 'dddd4444'}); await w.judge(8 * DAY + 5 * MIN);
  assert.equal(w.sends.length, 2);
});

// The owner's two cards of 22 Dec 18:40 (0.9.97) and 23 Dec 07:25 (0.9.98): "Ours is told once a week", told twice in 13 hours, because each version counted as a new cause.
test('our own computer is told of a problem once a week, whatever version it runs; a real person is told at once, for each version', async () => {
  const w = await world(), stood = {check: 'sent-unknown-long', flow: undefined, step: undefined, code: 'day', install: 'install-ours'};
  await w.env.STATS.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').bind('install-ours', new Date(T0).toISOString()).run();
  await w.send(MIN, {...stood, version: '0.9.97'}); await w.judge(5 * MIN);
  await w.send(13 * HOUR, {...stood, version: '0.9.98', attempt: 'bbbb2222'}); await w.judge(13 * HOUR + 5 * MIN);
  assert.equal(w.sends.length, 1, 'an update of the app does not make it news again');
  await w.send(14 * HOUR, {...stood, version: '0.9.98', install: 'install-aaaa', attempt: 'cccc3333'}); await w.judge(14 * HOUR + 5 * MIN);
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /^🔴 .*\(0\.9\.98\)/, 'the real person is told at once');
  await w.send(8 * DAY, {...stood, version: '0.9.99', attempt: 'dddd4444'}); await w.judge(8 * DAY + 5 * MIN);
  assert.equal(w.sends.length, 3); assert.match(w.sends[2], /^🟡 .*\(0\.9\.99\)/, 'ours again after a week, with the version it runs now');
});

test('what was told of our own computer before this change still counts for its week', async () => {
  const w = await world(), at = T0 + MIN;
  await w.env.STATS.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').bind('install-ours', new Date(T0).toISOString()).run();
  await w.env.WAITLIST.put('problem:alerts', JSON.stringify({causes: {}, left: {}, ours: {'0.9.97|sent-unknown-long|state||||day': at}}));
  await w.send(HOUR, {check: 'sent-unknown-long', flow: undefined, step: undefined, code: 'day', install: 'install-ours', version: '0.9.98'}); await w.judge(HOUR + 5 * MIN);
  assert.equal(w.sends.length, 0);
});

test('a "Was it sent?" that stands says why in plain words, with how long Gmail was not read', async () => {
  const said = async fields => { const w = await world(); await w.send(MIN, {check: 'sent-unknown-long', flow: undefined, step: undefined, ...fields}); await w.judge(5 * MIN); return /📍 (.*)/.exec(w.sends[0])?.[1]; };
  assert.equal(await said({code: 'gmail-old', n: 75}), 'Gmail has not been read on this computer for 3 days');
  assert.equal(await said({code: 'gmail-old'}), 'Gmail has not been read on this computer for more than a day', 'without the hours nothing is made up');
  assert.equal(await said({code: 'gmail-never'}), 'Gmail has never been read on this computer');
  assert.equal(await said({code: 'gmail-off'}), 'Gmail is not connected, or its checks are off');
  assert.equal(await said({code: 'not-settled'}), 'The answer could not be saved, twice in a row');
  assert.equal(await said({code: 'earlier-end'}), 'The job was already closed before (rejected, withdrawn or no response)');
  assert.equal(await said({code: 'day'}), 'This version reports it before it checks Gmail; it may be settled by now');
});
