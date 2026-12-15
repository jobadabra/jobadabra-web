// Feature adoption on Telegram (shared/adoption-watch.js): the Monday digest from the page's own numbers, and the alert when a key switch goes bad, at most once a day and never on too few installs.
// Guard: privacy — numbers only, never an install id in a message. Fake PostHog and Telegram only. Run: tools/site-run.sh node --test test/unit/shared/adoption-watch.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {OFF_QUERY, SHARE_QUERY, WATCH, problemsOf, tick, weekOf} from '../../../shared/adoption-watch.js';
import {ADOPTION_QUERIES, adoption} from '../../../shared/feature-adoption.js';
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
const INSTALL = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

// The page's weekly rows: [week, field, value, n]. Always on 9 of 41 the week of 6 Dec, 17 of 48 the week of 13 Dec; the week of 20 Dec has only begun on Monday 21 Dec.
const week = (day, field, on, all, yes = 'true', no = 'false') => [[day, field, yes, on], [day, field, no, all - on]];
const WEEKS = [...week('2026-12-06', 'always_on', 9, 41, 'servers', 'off'), ...week('2026-12-13', 'always_on', 17, 48, 'servers', 'off'), ...week('2026-12-20', 'always_on', 1, 2, 'servers', 'off'),
  ...week('2026-12-06', 'easy_apply', 3, 41), ...week('2026-12-13', 'easy_apply', 4, 48)];
// The rolling shares: [field, value, recent, n]. Always on 15 of 41 the 7 days before, 9 of 43 the last 7: ▼16 points.
const DROP = [['always_on', 'servers', 0, 15], ['always_on', 'off', 0, 26], ['always_on', 'servers', 1, 9], ['always_on', 'off', 1, 34]];
const few = rows => rows.map(([field, value, recent, n]) => [field, value, recent, Math.min(n, 4)]);

async function world() {
  const sends = [], net = {weeks: WEEKS, shares: DROP, offs: [], posthog: 200, asked: []}, m = new Map();
  const fetcher = async (url, init) => {
    const body = JSON.parse(init?.body || '{}');
    if (url.startsWith('https://eu.posthog.com/')) {
      const query = body.query.query; net.asked.push(query);
      const rows = query === SHARE_QUERY ? net.shares : query === OFF_QUERY ? net.offs : query === ADOPTION_QUERIES.weeks ? net.weeks : [];
      return new Response(JSON.stringify({results: rows}), {status: net.posthog});
    }
    const method = /\/(\w+)$/.exec(url)?.[1], reply = (ok, result) => new Response(JSON.stringify({ok, result}), {status: ok ? 200 : 400});
    if (method === 'sendMessage') { sends.push(body.text); return reply(true, {message_id: sends.length}); }
    if (method === 'getUpdates') return reply(true, [{message: {chat: {id: 777}}}]);
    return reply(true, method === 'getMe' ? {username: 'a_bot'} : {title: 'x', id: body.chat_id});
  };
  const env = {WAITLIST: {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}, STATS: d1(), STATS_KEY: 'k3y', NOTIFY_SECRET: 'vault', POSTHOG_READ_KEY: 'phx_test'};
  await connect(env, 'users', BOT, '', fetcher, new Date('2026-12-13T10:00:00Z'));
  sends.length = 0;
  return {env, sends, net, at: iso => tick(env, new Date(iso), fetcher)};
}

test('both messages are switches of their own on "Users & product", wired and on', () => {
  for (const id of ['adoption-weekly', 'adoption-drop']) assert.deepEqual([alertOf(id)?.channel, alertOf(id)?.wired, alertOf(id)?.on], ['users', true, true], id);
});

test('the Monday digest says the numbers of the page\'s own weekly query: the last two finished weeks, the move in points, the best mover in the headline', async () => {
  const w = await world();
  w.net.shares = [];
  assert.deepEqual(await w.at('2026-12-21T08:05:00Z'), {digest: 'sent', watch: 'quiet'});
  assert.ok(w.net.asked.includes(ADOPTION_QUERIES.weeks), 'asked through the page\'s own question');
  const page = weekOf(adoption({weeks: WEEKS}), new Date('2026-12-21T08:05:00Z')), always = page.rows.find(row => row.name === 'always_on');
  assert.deepEqual([always.share, always.points], [Math.round(100 * 17 / 48), Math.round(100 * 17 / 48 - 100 * 9 / 41)]);
  assert.equal(w.sends.length, 1);
  assert.match(w.sends[0], /Feature adoption: 48 installs reported this week, 41 the week before · Always on ▲13 pts/);
  assert.match(w.sends[0], /Always on 35% ▲13/); assert.match(w.sends[0], /Easy Apply 8% ▲1/); assert.match(w.sends[0], /admin\/growth\/feature-adoption/);
  assert.ok(!w.sends[0].includes('2026-12-20'), 'the week that has just begun is not a week');
  assert.deepEqual(await w.at('2026-12-21T08:10:00Z'), {digest: '', watch: ''}, 'once a Monday');
});

test('a week below the minimum: the digest says "too few installs to judge" and draws no arrow', async () => {
  const w = await world();
  w.net.weeks = [...week('2026-12-06', 'always_on', 1, 6, 'servers', 'off'), ...week('2026-12-13', 'always_on', 4, 9, 'servers', 'off')];
  w.net.shares = [];
  await w.at('2026-12-21T08:05:00Z');
  assert.match(w.sends[0], /Too few installs to judge \(10 needed in each week\)/); assert.ok(!/[▲▼]/.test(w.sends[0]));
});

test('no alert below the minimum, whatever the drop', async () => {
  const w = await world(); w.net.shares = few(DROP); w.net.offs = [['easy_apply', 9, 0]];
  assert.deepEqual(problemsOf(few(DROP), [['easy_apply', 9, 0]]), []);
  assert.equal((await w.at('2026-12-15T08:05:00Z')).watch, 'quiet'); assert.deepEqual(w.sends, []);
});

test('a key switch down 10 points alerts once a day; the same drop is not told again for a week; a new one is', async () => {
  const w = await world();
  assert.equal((await w.at('2026-12-15T07:55:00Z')).watch, '', 'not before 9:00 in Zurich');
  assert.equal((await w.at('2026-12-15T08:05:00Z')).watch, 'sent');
  assert.match(w.sends[0], /Feature adoption: Always on dropped 16 points this week/); assert.match(w.sends[0], /37% → 21% of 43 installs \(▼16 pts\)/);
  assert.equal((await w.at('2026-12-15T09:00:00Z')).watch, '', 'one look a day');
  w.net.offs = [['easy_apply', 6, 2]];
  assert.equal((await w.at('2026-12-16T08:05:00Z')).watch, 'sent', 'a new problem the next day');
  assert.equal(w.sends.length, 2); assert.ok(!/Always on/.test(w.sends[1])); assert.match(w.sends[1], /Easy Apply: switched off by 6, 2 the week before/);
  assert.equal((await w.at('2026-12-17T08:05:00Z')).watch, 'quiet', 'both told this week');
  assert.equal((await w.at('2026-12-22T08:05:00Z')).watch, 'sent', 'a week on, still down: told again');
});

test('9 points is not a drop; switch-offs alert at twice the week before and at least 3 installs; a setting the app does not send is ignored', () => {
  const nine = [['always_on', 'servers', 0, 10], ['always_on', 'off', 0, 30], ['always_on', 'servers', 1, 13], ['always_on', 'off', 1, 67]];   // 25% -> 16.25%
  assert.deepEqual(problemsOf(nine, []), []);
  const base = [['easy_apply', 'true', 0, 5], ['easy_apply', 'false', 0, 35], ['easy_apply', 'true', 1, 5], ['easy_apply', 'false', 1, 35]];
  assert.deepEqual(problemsOf(base, [['easy_apply', 2, 0], ['easy_apply_x', 9, 0], ['gmail', 5, 3], ['<b>x</b>', 9, 0]]), []);
  assert.deepEqual(problemsOf(base, [['gmail', 6, 3]]).map(row => row.key), ['off:gmail']);
  assert.equal(WATCH.dropPoints, 10); assert.equal(WATCH.minInstalls, 10);
});

test('PostHog down on Monday morning: tried again, then one line says so; the daily check stays silent', async () => {
  const w = await world(); w.net.posthog = 500;
  assert.deepEqual(await w.at('2026-12-21T08:05:00Z'), {digest: 'retry', watch: 'retry'});
  assert.deepEqual(await w.at('2026-12-21T11:00:00Z'), {digest: 'unread', watch: 'quiet'});
  assert.equal(w.sends.length, 1); assert.match(w.sends[0], /could not be read/);
});

test('numbers only: the questions return no install, and a message never names one', async () => {
  for (const query of [SHARE_QUERY, OFF_QUERY]) { assert.ok(!/SELECT distinct_id/.test(query.replace(/\(SELECT distinct_id/g, ''))); assert.match(query, /FROM events WHERE /); assert.match(query, /LIMIT \d+$/); }
  const w = await world(); w.net.offs = [['easy_apply', 6, 2]];
  await w.at('2026-12-21T08:05:00Z');
  assert.equal(w.sends.length, 2);
  for (const text of w.sends) assert.ok(!text.includes(INSTALL.slice(0, 8)) && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(text), text);
});

test('the Worker ticks it with the other owner messages', () => {
  const worker = readFileSync(new URL('../../../workers/www/index.js', import.meta.url), 'utf8');
  assert.match(worker, /import \{tick as adoptionWatch\} from '..\/..\/shared\/adoption-watch.js'/);
  assert.match(worker, /adoptionWatch\(env, new Date\(event\.scheduledTime/);
});

test('PostHog down on a later Monday: the numbers kept from last week are not sent as this week\'s', async () => {
  const w = await world(); w.net.shares = [];
  assert.equal((await w.at('2026-12-14T08:05:00Z')).digest, 'sent');
  w.net.posthog = 500;
  assert.equal((await w.at('2026-12-21T08:05:00Z')).digest, 'retry');
  assert.equal((await w.at('2026-12-21T11:00:00Z')).digest, 'unread');
  assert.equal(w.sends.length, 2); assert.match(w.sends[1], /could not be read/);
});
