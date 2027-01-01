// The flow health alert (shared/flow-alert.js): the first failure of a key flow is told, once per flow, app version and cause, with the numbers; once when it works again; what a person chose to stop is never an alert.
// Reports go in through the real route; fake Telegram only. Run: tools/site-run.sh node --test test/unit/shared/flow-alert.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {tick} from '../../../shared/flow-alert.js';
import {connect} from '../../../shared/notify.js';
import {alertOf} from '../../../shared/notify-registry.js';
import {stopWords} from '../../../shared/flow-words.js';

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

const site = {step: 'link', reason: 'site'}, noForm = {flow: 'background', step: 'queue', reason: 'no-form'}, filled = {flow: 'background', step: 'fill', reason: 'incomplete-or-uncertain'};

test('the owner\'s batch of 21 Dec 2026: 1 background form of 5 had no form and 4 were filled up to the person\'s questions, so the card says 1 of 5, never "it never worked"', async () => {
  const w = await world();
  await w.end('aaaa', 1 * MIN, 'handoff', filled); await w.end('aaaa', 2 * MIN, 'failed', noForm);
  for (const at of [3, 4, 5]) await w.end('aaaa', at * MIN, 'handoff', filled);
  await w.judge(6 * MIN);
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /🔴 <b>Apply in the background is broken in 0\.9\.50<\/b>/);
  assert.match(w.sends[0], /📍 no application form was found \(queue: no-form\) ×1/);
  assert.match(w.sends[0], /📊 1 of 5 tries failed in 24 h$/m);
  assert.match(w.sends[0], /👤 install install- · v0\.9\.50 · macOS$/m);
  assert.doesNotMatch(w.sends[0], /never worked/);
});

test('one failure is told also where the flow already worked; the same cause is not told again, another cause is', async () => {
  const w = await world(), kit = {flow: 'kit', step: 'draft', reason: 'failed'};
  await w.judge(0); assert.deepEqual(w.sends, [], 'no reports, no card');
  await w.end('cccc', 0, 'ok', {flow: 'kit'});
  await w.end('aaaa', 1 * MIN, 'failed', kit);
  await w.judge(5 * MIN); assert.equal(w.sends.length, 1); assert.match(w.sends[0], /1 of 2 tries failed/);
  await w.end('bbbb', 6 * MIN, 'failed', kit); await w.end('aaaa', 30 * HOUR, 'failed', kit);
  await w.judge(10 * MIN); await w.judge(30 * HOUR + MIN); assert.equal(w.sends.length, 1, 'the same bug, another person, a day later');
  await w.end('aaaa', 31 * HOUR, 'failed', {...kit, reason: 'no-posting'});
  await w.judge(31 * HOUR + MIN); assert.equal(w.sends.length, 2); assert.match(w.sends[1], /2 of 2 tries failed/); assert.match(w.sends[1], /the job posting could not be read \(draft: no-posting\) ×1/);
});

test('causes found at the same tick share one card', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', {flow: 'kit', step: 'draft', reason: 'failed'}); await w.end('bbbb', 2 * MIN, 'failed', {flow: 'kit', step: 'draft', reason: 'offline-odd'});
  await w.judge(5 * MIN); await w.judge(10 * MIN);
  assert.equal(w.sends.length, 1); assert.match(w.sends[0], /2 of 2 tries failed in 24 h · 2 people/); assert.match(w.sends[0], /📍 draft: offline-odd ×1/, 'a code without words is shown as it is');
});

test('a hang told as "never finished" whose app later says why is the same failure: one card', async () => {
  const w = await world(), base = {kind: 'flow', install: 'install-aaaa', version: '0.9.50', platform: 'darwin', flow: 'mail', attempt: 'mail0001', act: 'end', step: 'read'};
  const send = (at, rest) => worker.fetch(new Request('https://www.jobadabra.top/report/telemetry', {method: 'POST', body: JSON.stringify({events: [{...base, at: new Date(T0 + at).toISOString(), ...rest}]})}), w.env, {});
  await send(MIN, {outcome: 'abandoned', reason: 'no-answer'}); await w.judge(5 * MIN);
  assert.equal(w.sends.length, 1); assert.match(w.sends[0], /it never finished \(read: no-answer\)/);
  await send(3 * HOUR, {outcome: 'failed', reason: 'unreachable'}); await w.judge(3 * HOUR + MIN);
  assert.equal(w.sends.length, 1);
});

test('a step a person does once is yellow at its first failure, never red, also when many fail', async () => {
  const w = await world();
  for (const [flow, step, reason] of [['gmail', 'consent', 'no-answer'], ['google', 'save', 'failed'], ['ai', 'verify', 'broken'], ['cv', 'read', 'refused']]) for (const who of ['aaaa', 'bbbb', 'cccc']) await w.end(who, MIN, 'failed', {flow, step, reason});
  await w.judge(5 * MIN);
  assert.equal(w.sends.length, 4);
  for (const text of w.sends) { assert.match(text, /^🟡 <b>.+ failed for 3 people in 0\.9\.50<\/b>/); assert.doesNotMatch(text, /🔴|broken in/); }
});

test('a quick cancel, a hand-over and being offline are never an alert, nor is one slow cancel; two people\'s slow cancels are', async () => {
  const w = await world();
  for (const who of ['aaaa', 'bbbb', 'cccc']) { await w.end(who, MIN, 'cancelled', {step: 'consent', seconds: 8}); await w.end(who, 2 * MIN, 'handoff'); await w.end(who, 3 * MIN, 'failed', {step: 'save', reason: 'offline'}); }
  await w.end('aaaa', 4 * MIN, 'handoff', {...filled, reason: 'captcha-runtime'});
  await w.end('aaaa', 4 * MIN, 'cancelled', {step: 'consent', seconds: 200});
  await w.judge(5 * MIN); assert.deepEqual(w.sends, []);
  await w.end('bbbb', 6 * MIN, 'cancelled', {step: 'consent', seconds: 200});
  await w.judge(7 * MIN); assert.equal(w.sends.length, 1); assert.match(w.sends[0], /the person cancelled after more than a minute/);
});

test('one person who cancels slowly 3 times in a row is told; a success in between is not a row', async () => {
  const w = await world(), slow = {step: 'consent', seconds: 200};
  for (const at of [1, 2]) await w.end('aaaa', at * MIN, 'cancelled', slow);
  await w.end('aaaa', 3 * MIN, 'ok'); await w.end('aaaa', 4 * MIN, 'cancelled', slow);
  await w.judge(5 * MIN); assert.deepEqual(w.sends, []);
  for (const at of [6, 7]) await w.end('aaaa', at * MIN, 'cancelled', slow);
  await w.judge(8 * MIN); assert.equal(w.sends.length, 1);
});

test('it works again: one 🟢 after 3 good tries in a row, the old failures do not open it again, a new one does', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', noForm); await w.judge(2 * MIN); assert.equal(w.sends.length, 1);
  for (const at of [3, 4]) await w.end('aaaa', at * MIN, 'handoff', filled);
  await w.judge(5 * MIN); assert.equal(w.sends.length, 1, 'two good forms prove nothing about a cause one form in five meets');
  await w.end('bbbb', 6 * MIN, 'ok', {flow: 'background', step: 'ready'});
  await w.judge(7 * MIN); await w.judge(12 * MIN);
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /🟢[\s\S]*works again in 0\.9\.50/);
  await w.end('aaaa', 30 * MIN, 'failed', noForm);
  await w.judge(35 * MIN); assert.equal(w.sends.length, 3); assert.match(w.sends[2], /🔴/);
});

test('a step done once works again when somebody it failed for got through; one success of somebody else is not proof', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'abandoned', hung); await w.judge(5 * MIN);
  await w.end('cccc', 6 * MIN, 'ok'); await w.judge(7 * MIN); assert.equal(w.sends.length, 1);
  await w.end('aaaa', 8 * MIN, 'ok'); await w.judge(10 * MIN); await w.judge(15 * MIN);
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /🟢/);
});

test('two long causes together: their 🟢 is not held back as the same news as their 🔴', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', {flow: 'background', step: 'fill', reason: 'page-changed-or-incomplete'}); await w.end('aaaa', MIN, 'failed', {flow: 'background', step: 'fill', reason: 'submission-outcome-unknown'});
  await w.judge(2 * MIN);
  for (const at of [3, 4, 5]) await w.end('aaaa', at * MIN, 'handoff', filled);
  await w.judge(6 * MIN);
  assert.deepEqual(w.sends.map(text => [...text][0]), ['🔴', '🟢']);
});

test('our own computer is named as such, and its failure is still told', async () => {
  const w = await world();
  w.env.STATS.db.prepare('INSERT INTO not_users (install, at) VALUES (?, ?)').run('install-aaaa', '2026-12-21');
  await w.end('aaaa', MIN, 'failed', noForm); await w.judge(5 * MIN);
  assert.match(w.sends[0], /🔴[\s\S]*👤 .* · 🧪 our own computer$/m);
  await w.end('bbbb', 6 * MIN, 'failed', {flow: 'kit', step: 'draft', reason: 'failed'}); await w.judge(10 * MIN);
  assert.doesNotMatch(w.sends[1], /our own/);
});

test('what was told before the causes had their own cards is not told again', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', noForm);
  await w.env.WAITLIST.put('flow:alerts', JSON.stringify({'background 0.9.50': {open: true, at: T0 + 2 * MIN, installs: ['install-aaaa']}}));
  await w.judge(5 * MIN); assert.deepEqual(w.sends, []);
  await w.end('aaaa', 6 * MIN, 'failed', noForm); await w.judge(10 * MIN); assert.equal(w.sends.length, 1);
});

test('each flow and each version has its own card', async () => {
  const w = await world();
  await w.end('aaaa', MIN, 'failed', site); await w.end('aaaa', 2 * MIN, 'failed', {flow: 'google', step: 'save', reason: 'failed'}); await w.end('bbbb', 3 * MIN, 'failed', {version: '0.9.51', ...site});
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

// The owner's alert of 22 Dec 2026 16:40, "Application kit works less often: 63%, was 85% (draft: failed ×44)": every failure was 15-17 Dec, on 0.9.57-0.9.63.
test('a falling rate is told only while the flow still fails, and says when it last did and on which version', async () => {
  const {judge} = await import('../../../shared/flow-alert.js');
  const now = Date.parse('2026-12-22T16:40:00Z');
  let n = 0;
  const tries = (from, count, outcome, version, installs = 5) => Array.from({length: count}, (_, i) => ({install: `p${i % installs}`, flow: 'kit', version, attempt: `d${++n}`,
    at: new Date(Date.parse(from) + i * 20 * MIN).toISOString(), outcome, step: 'draft', reason: outcome === 'ok' ? null : 'failed', seconds: 3}));
  const before = [...tries('2026-12-09T08:00:00Z', 34, 'ok', '0.9.50'), ...tries('2026-12-12T08:00:00Z', 6, 'failed', '0.9.50')];
  const bad = [...tries('2026-12-15T17:00:00Z', 24, 'ok', '0.9.57'), ...tries('2026-12-16T01:00:00Z', 30, 'failed', '0.9.57', 2), ...tries('2026-12-17T01:00:00Z', 14, 'failed', '0.9.63', 2)];
  const since = [...tries('2026-12-18T08:00:00Z', 30, 'ok', '0.9.70'), ...tries('2026-12-20T08:00:00Z', 1, 'abandoned', '0.9.80'), ...tries('2026-12-21T08:00:00Z', 24, 'ok', '0.9.89')];
  const rates = list => judge(list, now, {}).events.filter(event => event.rule === 'rate');
  assert.deepEqual(rates([...before, ...bad, ...since]), [], 'the last 3 tries worked: it stopped failing days ago');
  const [event] = rates([...before, ...bad, ...since, ...tries('2026-12-22T12:00:00Z', 1, 'failed', '0.9.89')]);
  assert.deepEqual([Math.round(event.before * 100), event.lastFailed], [85, {at: '2026-12-22T12:00:00.000Z', version: '0.9.89'}], 'still falling now: told');
  const {flowBrokenCard} = await import('../../../shared/owner-cards.js');
  assert.match(flowBrokenCard({...event, label: 'Application kit', who: []}).text, /last failed 22 Dec 12:00 UTC on 0\.9\.89/);
});

// The owner's words (23 Dec 2026, "Yes, use both"): sent and confirmed, only our record failed, is not "broken". Any other failure beside it keeps today's card.
test('applications sent but not saved as Sent have their own words, only when every failure is that', async () => {
  const {flowBrokenCard} = await import('../../../shared/owner-cards.js');
  const facts = {label: 'Apply in the background', version: '0.9.106', rule: 'broken', installs: 1, failed: 2, tries: 3, stops: [['send: not-saved', 2]], who: []};
  const card = flowBrokenCard(facts).text;
  assert.match(card, /<b>Sent, but not saved as Sent \(0\.9\.106\)<\/b>/);
  assert.match(card, /2 of 3 tries: the site confirmed the application, but Jobadabra could not record it\./);
  assert.match(card, /It may still show as not sent\./);
  assert.doesNotMatch(card, /broken|What went wrong/);
  for (const stops of [[['send: not-saved', 1], ['send: review-answer-unread', 1]], [['queue: not-saved', 2]], [['send: not-saved', 1]]]) {
    assert.match(flowBrokenCard({...facts, stops}).text, /is broken in 0\.9\.106/, JSON.stringify(stops));
  }
});

test('a failed Continue that only offered earlier answers is told in words, with its code', () => {
  assert.equal(stopWords('press: answers-offered'), 'the restored form only offered the earlier answers (press: answers-offered)');
});

test('looking for an update is told only when 3 computers fail in a day, never by its rate, and works again after 2 quiet days', async () => {
  const {judge} = await import('../../../shared/flow-alert.js');
  const now = Date.parse('2026-12-31T12:00:00Z'), HOURS = 3600_000;
  let n = 0;
  const tried = (install, ago, outcome = 'failed') => ({install, flow: 'update-check', version: '0.9.121', attempt: `u${++n}`, at: new Date(now - ago * HOURS).toISOString(), outcome, step: 'check', reason: outcome === 'ok' ? 'offered' : 'server', seconds: 0});
  const one = Array.from({length: 8}, (_, i) => tried('a', 24 * i + 1));
  assert.deepEqual(judge([...one, tried('b', 2)], now, {}).events, [], '2 computers, however often');
  const opened = judge([...one, tried('b', 2), tried('c', 3)], now, {});
  assert.deepEqual(opened.events.map(event => [event.kind, event.flow, event.rule, event.installs]), [['down', 'update-check', 'failed', 3]]);
  const list = [...one, tried('b', 2), tried('c', 3)];
  const another = {...tried('d', 0.5), reason: 'offline-dns'};
  assert.deepEqual(judge([...list, another], now, opened.state).events, [], 'the 3 told do not count again: one computer with a new cause opens nothing');
  assert.deepEqual(judge(list, now + 40 * HOURS, opened.state).events, []);
  assert.deepEqual(judge(list, now + 49 * HOURS, opened.state).events.map(event => event.kind), ['up']);
  const why = (install, ago, reason) => ({...tried(install, ago), reason});
  assert.deepEqual(judge([why('a', 1, 'server'), why('b', 2, 'timeout'), why('c', 3, 'signature')], now, {}).events, [], '3 computers, 3 reasons: nobody shares a cause');
  const shared = judge([why('a', 1, 'server'), why('b', 2, 'server'), why('c', 3, 'server'), why('d', 4, 'timeout')], now, {});
  assert.deepEqual(shared.events.map(event => [event.keys, event.installs, event.stops]), [[['update-check 0.9.121|check: server'], 3, [['check: server', 3]]]]);
  const closed = judge([...list, why('d', -40, 'timeout')], now + 49 * HOURS, opened.state);
  assert.deepEqual(closed.events.map(event => event.kind), ['up'], 'another reason does not keep the first cause open');
  const again = [...list, tried('a', -50)];
  assert.deepEqual(judge(again, now + 51 * HOURS, closed.state).events, [], 'a closed cause needs 3 computers again');
  assert.deepEqual(judge([...again, tried('b', -50), tried('c', -50)], now + 51 * HOURS, closed.state).events.map(event => [event.kind, event.installs]), [['down', 3]]);
  const week = (back, bad) => Array.from({length: 12}, (_, i) => ({...tried(`p${i % 4}`, 24 * back + 30, i < bad ? 'failed' : 'ok')}));
  assert.deepEqual(judge([...week(7, 0), ...week(0, 6)], now, {}).events, []);
});
