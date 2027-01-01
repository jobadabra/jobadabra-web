// Hosted Always on, PR 1 (shared/hosted.js, migrations/0083_hosted.sql): the schedule, the run token, the one result post, the inbox, and the off switch.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {inbox, result, runToken, schedule, startRun} from '../../../../shared/hosted.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_mail.sql', '0083_hosted.sql', '0135_mail_on.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const env = (extra = {}) => ({STATS: d1(), STATS_SALT: 'salt', HOSTED_ALWAYS_ON: 'on', ...extra});
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const now = new Date('2026-10-16T10:00:00Z');
const put = async (e, install, body, at = now) => schedule(new Request('https://x/api/hosted/schedule', {method: 'PUT', headers: {'x-api-key': await keyOf(install)}, body: JSON.stringify(body)}), e, at);
const rows = (e, text, ...a) => e.STATS.db.prepare(text).all(...a).map(r => ({...r}));
const post = (e, token, body, at = now) => result(new Request('https://x/api/hosted/result', {method: 'POST', headers: {authorization: `Bearer ${token}`}, body: JSON.stringify(body)}), e, at);
const getInbox = async (e, install, after = 0, at = now) => (await (await inbox(new Request(`https://x/api/hosted/inbox?after=${after}`, {headers: {'x-api-key': await keyOf(install)}}), e, at)).json()).matches;

// Why (5 Nov 2026, owner: "let's make it production ready"): production ships it on; "off" is the rollback, and these 404s are what the rollback gives.
test('every hosted route answers 404 while the flag is off, and wrangler.toml ships it on', async () => {
  const e = env({HOSTED_ALWAYS_ON: 'off'});
  assert.equal((await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'})).status, 404);
  assert.equal((await post(e, 'HR1.x.y', {})).status, 404);
  assert.equal((await inbox(new Request('https://x/api/hosted/inbox'), e)).status, 404);
  assert.match(readFileSync(new URL('../../../../workers/www/wrangler.toml', import.meta.url), 'utf8'), /^HOSTED_ALWAYS_ON = "on"/m);
});

test('switching on needs the install key and an e-mail; it makes a trial account, links the install, once a day', async () => {
  const e = env();
  assert.equal((await schedule(new Request('https://x/api/hosted/schedule', {method: 'PUT', headers: {'x-api-key': 'JPF1.install-aaaa1.bad'}, body: '{}'}), e, now)).status, 401);
  assert.equal((await put(e, 'install-aaaa1', {on: true})).status, 400);
  const res = await put(e, 'install-aaaa1', {on: true, email: 'A@Example.com', marketing: true, freqHours: 4});
  assert.deepEqual(await res.json(), {ok: true, state: 'on', freqHours: 24, askedHours: 4, nextRunAt: '2026-10-16T11:00:00.000Z'});   // a trial never gets more than once a day; the hours asked are kept
  assert.deepEqual(rows(e, 'SELECT plan, email FROM pro_accounts'), [{plan: 'trial', email: 'a@example.com'}]);
  assert.deepEqual(rows(e, 'SELECT list, via, at FROM mail_on ORDER BY list'), [{list: 'releases', via: 'old-box', at: now.toISOString()}, {list: 'tips', via: 'old-box', at: now.toISOString()}], 'the ticked wizard box says product news: a yes to both');
  assert.equal(rows(e, 'SELECT * FROM pro_devices').length, 1);
  await put(e, 'install-aaaa1', {on: true});   // again: still one schedule, the next run is kept
  assert.equal(rows(e, 'SELECT * FROM hosted_schedules').length, 1);
  await put(e, 'install-aaaa1', {on: false});
  assert.equal(rows(e, 'SELECT state FROM hosted_schedules')[0].state, 'off');
});

const get = async (e, install, at = now) => (await (await schedule(new Request('https://x/api/hosted/schedule', {headers: {'x-api-key': await keyOf(install)}}), e, at)).json()).schedule;

// Owner, 13 Dec 2026 ("Yes, stop them there too"): "Only when I ask" means the same everywhere; Always on itself stays on.
test('"Only when I ask" (0 hours) is kept and shows no next search; hours again start within the hour', async () => {
  const e = env();
  const off = await (await put(e, 'install-aaaa1', {on: true, email: 'a@example.com', freqHours: 0})).json();
  assert.deepEqual(off, {ok: true, state: 'on', freqHours: 0, nextRunAt: null});
  const row = await get(e, 'install-aaaa1');
  assert.deepEqual([row.state, row.freq_hours, row.next_run_at], ['on', 0, null]);
  const later = new Date(now.getTime() + 50 * 3600000);
  await put(e, 'install-aaaa1', {on: true, freqHours: 12}, later);
  const again = await get(e, 'install-aaaa1');
  assert.deepEqual([again.freq_hours, again.next_run_at], [24, new Date(later.getTime() + 3600000).toISOString()], 'never the old, long past time');
});

test('an app that sends no hours gets the daily search, as before', async () => {
  const e = env();
  assert.equal((await (await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'})).json()).freqHours, 24);
  assert.equal((await (await put(e, 'install-aaaa1', {on: true, freqHours: null})).json()).freqHours, 24);
});

test('a run token is bound to one run, posts once, expires in 30 minutes, and a forged one is refused', async () => {
  const e = env();
  await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'});
  const sched = rows(e, 'SELECT * FROM hosted_schedules')[0];
  const run = await startRun(e, sched, now);
  assert.equal(await startRun(e, sched, now), null);   // the slot already has a run: no double run
  assert.equal((await post(e, `HR1.${run.id}.deadbeef`, {matches: []})).status, 401);
  assert.equal((await post(e, run.token, {matches: []}, new Date(now.getTime() + 31 * 60000))).status, 401);
  const matches = [{job: 'j1', title: 'Engineer', company: 'Acme', url: 'https://acme.test/1', fit: 8, line: 'good'}, {job: 'j1', title: 'dup'}, {title: 'no id'}];
  assert.equal((await post(e, run.token, {matches})).status, 200);
  assert.equal((await post(e, run.token, {matches})).status, 401);   // the token worked once
  const other = await runToken(e, 'run_other');
  assert.equal((await post(e, other, {matches: []})).status, 401);   // no such run
  assert.equal(rows(e, 'SELECT status, new_count FROM hosted_runs')[0].new_count, 1);   // the inbox rows added: 'j1' twice is one job
  assert.equal(rows(e, 'SELECT next_run_at FROM hosted_schedules')[0].next_run_at, '2026-10-17T10:00:00.000Z');
});

test('the inbox gives the app its matches after an id, per account, newest 200 kept, and counts as app contact', async () => {
  const e = env();
  await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'});
  await put(e, 'install-bbbb2', {on: true, email: 'b@example.com'});
  const [sa, sb] = rows(e, 'SELECT * FROM hosted_schedules ORDER BY install');
  const many = Array.from({length: 250}, (_, i) => ({job: `j${i}`, title: `T${i}`}));
  const a = await startRun(e, sa, now); await post(e, a.token, {matches: many});
  const b = await startRun(e, sb, now); await post(e, b.token, {matches: [{job: 'x', title: 'Other'}]});
  const mine = await getInbox(e, sa.install === 'install-aaaa1' ? 'install-aaaa1' : 'install-bbbb2', 0, new Date('2026-10-20T00:00:00Z'));
  assert.ok(mine.length === 200 || mine.length === 1);
  assert.equal(rows(e, 'SELECT COUNT(*) AS n FROM hosted_inbox WHERE account = ?', sa.account)[0].n, 200);
  assert.equal(rows(e, 'SELECT last_seen_at FROM hosted_schedules WHERE account = ?', sa.account)[0].last_seen_at, '2026-10-20T00:00:00.000Z');
  assert.deepEqual((await getInbox(e, 'install-bbbb2', 0)).map(m => m.title).filter(t => t === 'Other'), ['Other']);
  assert.deepEqual(await getInbox(e, 'install-cccc3'), []);
});

test('a match keeps the posting the run read (place, posted date, facts, apply route, description), each capped; any other field is dropped', async () => {
  // Why (owner, 14 Nov 2026, asked via AskUserQuestion: "Yes, both PRs (Recommended)"): a cloud-found LinkedIn job reached the app with title, company and fit only,
  // so its drawer said "This job has no saved description" and every fact "Not stated", though the run had read them.
  const e = env();
  await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'});
  const [s] = rows(e, 'SELECT * FROM hosted_schedules');
  const run = await startRun(e, s, now);
  const job = {job: 'https://www.linkedin.com/jobs/view/4487459339/', title: 'First Officer', company: 'ACM', url: 'https://www.linkedin.com/jobs/view/4487459339/', fit: 40, line: 'why',
    location: 'Rheinmünster, Germany', work_mode: 'On-site', posted: '2026-11-12', salary: '', contract: 'Full-time', seniority: 'Mid', languages: 'German, English',
    apply_route: 'linkedin', source: 'LinkedIn', source_kind: 'job board', description: 'x'.repeat(13000), cookie: 'li_at=secret'};
  await post(e, run.token, {matches: [job]});
  const [got] = await getInbox(e, 'install-aaaa1');
  assert.equal(got.location, 'Rheinmünster, Germany');
  assert.equal(got.posted, '2026-11-12');
  assert.equal(got.apply_route, 'linkedin');
  assert.equal(got.source, 'LinkedIn');
  assert.equal(got.description.length, 12000, 'the engine\'s own cap (src/sources/ats.py DESCRIPTION_LIMIT)');
  assert.equal(got.cookie, undefined, 'only the named fields are kept');
  assert.equal(got.salary, undefined, 'an empty field is not kept');
});

test('opening the app resumes a schedule the 3-day pause stopped, and only that pause', async () => {
  const e = env();
  await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'});
  const sql = (text, ...a) => e.STATS.db.prepare(text).run(...a);
  sql("UPDATE hosted_schedules SET state = 'paused', pause_reason = 'trial-over'");
  await getInbox(e, 'install-aaaa1');
  assert.deepEqual(rows(e, 'SELECT state, pause_reason FROM hosted_schedules'), [{state: 'paused', pause_reason: 'trial-over'}]);   // out of budget: opening the app does not undo it
  sql("UPDATE hosted_schedules SET state = 'paused', pause_reason = 'inactive'");
  await getInbox(e, 'install-aaaa1');
  assert.deepEqual(rows(e, 'SELECT state, pause_reason FROM hosted_schedules'), [{state: 'on', pause_reason: null}]);
});

test('product news need a tick in the wizard: an unticked box and no answer write no stop and no tick (owner, 5 Nov 2026)', async () => {
  const e = env();
  e.STATS.db.exec('CREATE TABLE IF NOT EXISTS mail_off (addr TEXT NOT NULL, list TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (addr, list))');
  await put(e, 'install-aaaa1', {on: true, email: 'no@example.com', marketing: false});
  await put(e, 'install-bbbb2', {on: true, email: 'silent@example.com'});
  assert.deepEqual(rows(e, 'SELECT list, reason FROM mail_off'), []);
  assert.equal(rows(e, 'SELECT * FROM mail_on').length, 0, 'an unticked box stores no yes and no stop');
  assert.equal(rows(e, 'SELECT * FROM mail_off').length, 0);
});

test('the wizard\'s ticked box never lifts a stop: its copy in the app can be older than an unsubscribe through a mail link', async () => {
  // Why (review of #436): hosted-search.js sends `marketing` on every turn-on from the app's stored copy.
  const e = env();
  await put(e, 'install-aaaa1', {on: true, email: 'me@example.com'});
  e.STATS.db.prepare("UPDATE pro_accounts SET email_confirmed_at = 'x'").run();
  e.STATS.db.exec("INSERT INTO mail_off (addr, list, reason, at) SELECT email_hash, 'tips', 'unsubscribe', 'x' FROM pro_accounts");
  await put(e, 'install-aaaa1', {on: true, email: 'me@example.com', marketing: true});
  assert.deepEqual(rows(e, 'SELECT list FROM mail_on'), [], 'no yes stored');
  assert.deepEqual(rows(e, 'SELECT list FROM mail_off'), [{list: 'tips'}], 'the stop stays');
  e.STATS.db.exec('DELETE FROM mail_off');
  await put(e, 'install-aaaa1', {on: true, email: 'me@example.com', marketing: true});
  assert.deepEqual(rows(e, 'SELECT list, via FROM mail_on'), [{list: 'releases', via: 'old-box'}, {list: 'tips', via: 'old-box'}], 'with no stop on file the ticked box is a yes to both, on an existing account too');
});

test('an address that has an account already is joined with its mailed code, never by switching on with it', async () => {
  const e = env();
  assert.equal((await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'})).status, 200);
  e.STATS.db.prepare("INSERT INTO hosted_inbox (account, run, job, payload, at) SELECT id, 'r', 'j', '{}', 'x' FROM pro_accounts").run();
  const before = [rows(e, 'SELECT * FROM pro_devices'), rows(e, 'SELECT * FROM hosted_schedules')];
  const refused = await put(e, 'install-bbbb1', {on: true, email: ' A@Example.com '}), said = await refused.json();
  assert.equal(refused.status, 409);
  assert.equal(said.code, 'taken');
  assert.match(said.error, /Settings → Notifications: we send it a code/, 'the app shows this line as it is');
  assert.deepEqual([rows(e, 'SELECT * FROM pro_devices'), rows(e, 'SELECT * FROM hosted_schedules')], before, 'nothing changed');
  assert.deepEqual([(await getInbox(e, 'install-aaaa1')).length, (await getInbox(e, 'install-bbbb1')).length], [1, 0]);
  assert.equal((await put(e, 'install-aaaa1', {on: true, email: 'a@example.com'})).status, 200, 'its own install switches on again as before');
});

test('two installs asking for one new address at the same moment: one gets it', async () => {
  const e = env(), answers = await Promise.all(['install-aaaa1', 'install-bbbb1'].map(install => put(e, install, {on: true, email: 'a@example.com'})));
  assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 409]);
  assert.equal(rows(e, 'SELECT * FROM pro_devices').length, 1);
});
