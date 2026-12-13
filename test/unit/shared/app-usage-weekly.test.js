// The Monday usage message (shared/app-usage-weekly.js): once, on Monday from 9:00 in Zurich, tried again while PostHog or Telegram is down, and never silent about a week it could not read.
// Fake PostHog and Telegram only. Run: tools/site-run.sh node --test test/unit/shared/app-usage-weekly.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {STUCK_QUERY, WEEK_QUERY, biggestLoss, stuckOf, tick} from '../../../shared/app-usage-weekly.js';
import {QUERIES} from '../../../shared/app-usage.js';
import {connect} from '../../../shared/notify.js';
import {alertOf} from '../../../shared/notify-registry.js';

function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))};
}
const BOT = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';

async function world(extra = {}) {
  const sends = [], net = {posthog: 200, telegram: true, asked: 0, stuck: [], steps: []}, m = new Map();
  const fetcher = async (url, init) => {
    const body = JSON.parse(init?.body || '{}');
    if (url.startsWith('https://eu.posthog.com/')) {
      net.asked++;
      const query = body.query.query;
      if (query === STUCK_QUERY) return net.stuck ? new Response(JSON.stringify({results: net.stuck})) : new Response('', {status: 500});
      const rows = query === WEEK_QUERY ? [[3, 2, 4, 2, 3, 2, 1, 75, 17]] : query === QUERIES.path ? [[20, 10, 9, 7, 4]] : query === QUERIES.steps ? net.steps : [];
      return new Response(JSON.stringify({results: rows}), {status: net.posthog});
    }
    const method = /\/(\w+)$/.exec(url)?.[1], reply = (ok, result) => new Response(JSON.stringify({ok, result}), {status: ok ? 200 : 400});
    if (method === 'sendMessage') { if (!net.telegram) return reply(false, {}); sends.push(body.text); return reply(true, {message_id: sends.length}); }
    if (method === 'getUpdates') return reply(true, [{message: {chat: {id: 777}}}]);
    return reply(true, method === 'getMe' ? {username: 'a_bot'} : {title: 'x', id: body.chat_id});
  };
  const env = {WAITLIST: {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}, STATS: d1(), STATS_KEY: 'k3y', NOTIFY_SECRET: 'vault', POSTHOG_READ_KEY: 'phx_test', ...extra};
  await connect(env, 'users', BOT, '', fetcher, new Date('2026-12-13T10:00:00Z'));
  sends.length = 0;
  return {env, sends, net, at: iso => tick(env, new Date(iso), fetcher)};
}

test('it is a switch of its own on "Users & product", wired and on', () => {
  const alert = alertOf('app-usage-weekly');
  assert.deepEqual([alert?.channel, alert?.wired, alert?.on], ['users', true, true]);
});

test('one message on Monday from 9:00 in Zurich, winter and summer; nothing before, after it, or on another day', async () => {
  const w = await world();
  for (const iso of ['2026-12-13T09:00:00Z', '2026-12-14T07:55:00Z', '2026-12-15T08:00:00Z']) assert.equal(await w.at(iso), '', iso);
  assert.equal(w.net.asked, 0);
  assert.equal(await w.at('2026-12-14T08:00:00Z'), 'sent');
  assert.equal(await w.at('2026-12-14T08:05:00Z'), ''); assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /3 people/); assert.match(w.sends[0], /2 in the 7 before/); assert.match(w.sends[0], /75 min/); assert.match(w.sends[0], /10 of 20/); assert.match(w.sends[0], /admin\/growth\/app-usage/);
  assert.equal(await w.at('2026-12-21T08:00:00Z'), 'sent', 'the next Monday again');
  assert.equal(await (await world()).at('2027-07-05T07:00:00Z'), 'sent', '9:00 in summer is 7:00 UTC');
});

test('PostHog or Telegram down: tried again, sent once when it answers; down all morning: one line says so', async () => {
  const w = await world(); w.net.posthog = 500;
  assert.equal(await w.at('2026-12-14T08:00:00Z'), 'retry'); assert.deepEqual(w.sends, []);
  w.net.posthog = 200; w.net.telegram = false; assert.equal(await w.at('2026-12-14T08:05:00Z'), 'retry');
  w.net.telegram = true; assert.equal(await w.at('2026-12-14T08:10:00Z'), 'sent'); assert.equal(w.sends.length, 1);
  const down = await world(); down.net.posthog = 500;
  await down.at('2026-12-14T10:55:00Z'); assert.equal(await down.at('2026-12-14T11:00:00Z'), 'unread'); assert.equal(await down.at('2026-12-14T11:05:00Z'), '');
  assert.equal(down.sends.length, 1); assert.match(down.sends[0], /could not be read/);
});

test('a button where nothing happened for 2 or more people gets one line, with the ⌘K searches that found nothing; a quiet week or an unread list gets none', async () => {
  const w = await world(); w.net.stuck = [['ui_stuck', 'kit-go', 'job-panel', 'jobs', 3, 8], ['ui_stuck', 'x-go', 'x', 'jobs', 2, 2], ['palette_empty', null, null, '', 2, 5]];
  assert.equal(await w.at('2026-12-14T08:00:00Z'), 'sent');
  assert.match(w.sends[0], /kit-go[\s\S]*Jobs[\s\S]*nothing happened for 3 people/i); assert.match(w.sends[0], /5 ⌘K searches found nothing, 2 people/);
  for (const stuck of [[], null]) {
    const quiet = await world(); quiet.net.stuck = stuck;
    assert.equal(await quiet.at('2026-12-14T08:00:00Z'), 'sent', 'the message never waits for this line');
    assert.ok(!/seems stuck|⌘K/i.test(quiet.sends[0]));
  }
});

test('the stuck line asks for 2 or more people in the last 7 days, and drops a name that is not in the fixed shape (anyone can send an event with the public key)', () => {
  assert.match(STUCK_QUERY, /INTERVAL 7 DAY[\s\S]*HAVING people >= 2/);
  assert.match(STUCK_QUERY, /ORDER BY event = 'palette_empty' DESC, people DESC/, 'ten stuck buttons never push the empty searches out of the answer');
  assert.equal(stuckOf([['ui_stuck', '<b>call me</b>', 'x', 'jobs', 9, 9]]), null);
  assert.deepEqual(stuckOf([['ui_stuck', 'button', 'job-panel', 'jobs', 2, 4]]), {button: 'job-panel', screen: 'jobs', people: 2, searches: 0, searchers: 0}, 'a button without a name of its own: the place it sits in');
  assert.deepEqual(stuckOf([['palette_empty', null, null, '', 2, 5]]), {button: '', screen: '', people: 0, searches: 5, searchers: 2});
  assert.equal(stuckOf([]), null);
});

test('the feature that the fewest use of those who could gets one line; nothing to say: the message as it was', async () => {
  const w = await world(); w.net.steps = [['import', 0, 1, 1, 5], ['prep', 4, 0, 6, 0], ['record', 9, 1, 0, 0], ['telegram', 0, 3, 1, 1]];
  assert.equal(await w.at('2026-12-14T08:00:00Z'), 'sent');
  assert.match(w.sends[0], /Interview preparation: 6 people saw it, none used it/); assert.match(w.sends[0], /10 of 20[\s\S]*\(90 days\)/);
  assert.ok(!/Telegram:|Record an interview|Import a job/.test(w.sends[0]), 'one feature, not a list');
  const quiet = await world(); quiet.net.steps = [['import', 0, 1, 1, 5], ['record', 9, 1, 0, 0]];
  assert.equal(await quiet.at('2026-12-14T08:00:00Z'), 'sent');
  assert.match(quiet.sends[0], /Where most people stop, 90 days/); assert.ok(!/Import a job|Record an interview/.test(quiet.sends[0]));
});

test('no key: nothing is asked or sent', async () => {
  const w = await world({POSTHOG_READ_KEY: ''});
  assert.equal(await w.at('2026-12-14T08:00:00Z'), ''); assert.equal(w.net.asked, 0); assert.deepEqual(w.sends, []);
});

test('the step that loses most people', () => {
  assert.deepEqual(biggestLoss([20, 10, 9, 7, 4]), {lost: 10, of: 20, after: 'starting setup', before: 'finishing it'});
  assert.equal(biggestLoss([3, 3, 3, 3, 3]), null); assert.equal(biggestLoss([0, 0, 0, 0, 0]), null); assert.equal(biggestLoss(undefined), null);
});
