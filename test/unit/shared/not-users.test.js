// "Not a user" (shared/not-users.js): the owner marks their own and test computers on /admin/growth/app; App usage and the Monday message then leave them out, and "Count again" brings them back.
// A fake PostHog only. Run: tools/site-run.sh node --test test/unit/shared/not-users.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {QUERIES, usage} from '../../../shared/app-usage.js';
import {WEEK_QUERY} from '../../../shared/app-usage-weekly.js';
import {UNRELEASED, notUsers, without} from '../../../shared/not-users.js';

const SITE = 'https://www.jobadabra.top', PAGE = `${SITE}/admin/growth/app`, MINE = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', OTHER = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  const report = (install, day, kind = 'health') => db.prepare("INSERT INTO telemetry (day, at, kind, install, version, platform, fingerprint, summary, data) VALUES (?, ?, ?, ?, '0.9.47', 'darwin', 'f', 's', '{}')").run(day, `${day}T10:00:00Z`, kind, install);
  for (const install of [MINE, OTHER]) for (const day of ['2026-12-10', '2026-12-11']) report(install, day);
  return {db, report, prepare: sql => statement(sql), batch: async list => Promise.all(list.map(item => item.run()))};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const world = () => ({STATS: d1(), WAITLIST: kv(), STATS_KEY: 'k3y', POSTHOG_READ_KEY: 'phx_test', ASSETS: {fetch: () => new Response('x')}});
const OWNER = {Cookie: 'jp_stats=k3y'};
const press = (env, fields, headers = {...OWNER, Origin: SITE}) => worker.fetch(new Request(PAGE, {method: 'POST', headers, body: new URLSearchParams(fields), redirect: 'manual'}), env, {});
const look = async env => (await worker.fetch(new Request(PAGE, {headers: OWNER}), env, {})).text();

test('"Not a user" takes a computer out of every App usage question at the next look, and "Count again" brings it back', async () => {
  const env = world(), asked = [], T0 = new Date('2026-12-12T10:00:00Z');
  const posthog = async (_url, init) => { asked.push(JSON.parse(init.body).query.query); return new Response(JSON.stringify({results: []})); };
  await usage(env, T0, posthog); assert.ok(asked.every(query => !query.includes(MINE)));
  const answer = await press(env, {computer: MINE.slice(0, 12), counted: '0'});
  assert.equal(answer.status, 303); assert.equal(answer.headers.get('Location'), '/admin/growth/app#machines');
  assert.deepEqual(await notUsers(env), [MINE]);
  asked.length = 0; await usage(env, new Date(T0.getTime() + 60_000), posthog);
  assert.equal(asked.length, Object.keys(QUERIES).length, 'asked again at once, not after the hour');
  assert.ok(asked.every(query => query.includes(MINE) && !query.includes(OTHER)));
  const marked = /<tr class="out">.*?<\/tr>/s.exec(await look(env))?.[0] || '';
  assert.match(marked, /Count again/); assert.match(marked, /not counted/); assert.match(marked, /<code>111111</);
  await press(env, {computer: MINE.slice(0, 12), counted: '1'});
  assert.deepEqual(await notUsers(env), []);
});

test('every read of events in every question skips the marked computers; none marked: the question is unchanged', () => {
  for (const query of [...Object.values(QUERIES), WEEK_QUERY]) {
    const reads = query.match(/FROM events\b/g).length;
    assert.equal(without(query, [MINE, OTHER]).split(`distinct_id NOT IN ('${MINE}', '${OTHER}') AND `).length - 1, reads, query);
    assert.ok(!/ OR /i.test(query), 'an OR would let a marked computer back in');
    assert.equal(without(query, []), query);
  }
  assert.throws(() => without('SELECT count() FROM events', [MINE]), /WHERE/);
  assert.ok(!without(QUERIES.weeks, [`x') OR 1 = 1 --`]).includes('1 = 1'), 'only an id-shaped value reaches a question');
});

test('every App usage question and the Monday one leave out computers that only ever ran our own builds', () => {
  for (const query of [...Object.values(QUERIES), WEEK_QUERY]) {
    const own = `distinct_id IN (SELECT distinct_id FROM events WHERE NOT match(toString(properties.app_version), '${UNRELEASED}')) AND `;
    assert.equal(query.split(own).length - 1, query.replaceAll(own, '').match(/FROM events\b/g).length, query);
  }
});

test('the list of marked computers cannot be read: the last numbers with a note, never numbers that count them', async () => {
  const env = world(); let asked = 0;
  const {prepare} = env.STATS;
  env.STATS.prepare = sql => { if (sql.startsWith('SELECT install FROM not_users')) throw new Error('D1 is down'); return prepare(sql); };
  const data = await usage(env, new Date('2026-12-12T10:00:00Z'), async () => { asked++; return new Response('{"results":[]}'); });
  assert.equal(asked, 0); assert.equal(data.rows, null); assert.match(data.problem, /not counted/);
  assert.equal((await worker.fetch(new Request(PAGE, {headers: OWNER}), env, {})).status, 200, 'the App page itself still opens');
});

test('only the owner, from this site, and only a computer that reported', async () => {
  const env = world(), fields = {computer: MINE.slice(0, 12), counted: '0'};
  assert.equal((await press(env, fields, {Origin: SITE})).status, 404);
  assert.equal((await press(env, fields, {...OWNER, Origin: 'https://evil.example'})).status, 404);
  assert.equal((await press(env, {...fields, computer: 'ffffffff-fff'})).status, 400);
  assert.equal((await press(env, {...fields, computer: '%'})).status, 400);
  assert.deepEqual(await notUsers(env), []);
});

test('the page lists every computer, those only tried once folded below, and never prints a full id', async () => {
  const env = world();
  for (let i = 0; i < 60; i++) env.STATS.report(`${String(i).padStart(8, '0')}-cccc-4ccc-8ccc-cccccccccccc`, '2026-12-12', 'setup');
  const html = await look(env), [used, once] = html.split('60 tried once');
  assert.match(used, /<code>111111<\/code>/); assert.ok(!/<code>000000<\/code>/.test(used));
  assert.equal(once.match(/<code>0000\d\d<\/code>/g).length, 60); assert.ok(!html.includes(MINE));
});

test('a marked computer whose reports are gone (kept 90 days) stays in the list and can be counted again', async () => {
  const env = world();
  await press(env, {computer: MINE.slice(0, 12), counted: '0'});
  env.STATS.db.prepare('DELETE FROM telemetry WHERE install = ?').run(MINE);
  const marked = /<tr class="out">.*?<\/tr>/s.exec(await look(env))?.[0] || '';
  assert.match(marked, /<code>111111</); assert.match(marked, /no longer reports/); assert.match(marked, /Count again/);
  assert.equal((await press(env, {computer: MINE.slice(0, 12), counted: '1'})).status, 303);
  assert.deepEqual(await notUsers(env), []); assert.ok(!(await look(env)).includes('<code>111111<'));
});
