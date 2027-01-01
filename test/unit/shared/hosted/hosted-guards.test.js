// Hosted Always on, PR 3 (api/hosted-tick.js, hosted-budget.js, hosted-consume.js, the HR1 key in shared/free-ai.js): the tick's guards, the trial-budget debit, the run token as an AI key, the consumer.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {PAUSE_AFTER_DAYS} from '../../../../app-core/src/always-on.js';
import {freeAi} from '../../../../shared/free-ai.js';
import {digestOf, tokenFor} from '../../../../shared/guard.js';
import {inbox, result, schedule, startRun} from '../../../../shared/hosted.js';
import {consume} from '../../../../api/hosted-consume.js';
import {tick} from '../../../../api/hosted-tick.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text)};
}
const kv = () => { const m = new Map(); return {m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }}; };
const queue = () => { const sent = []; return {sent, send: async m => { sent.push(m); }}; };
const env = (extra = {}) => ({STATS: d1(), WAITLIST: kv(), HOSTED_QUEUE: queue(), STATS_SALT: 'salt', HOSTED_ALWAYS_ON: 'on', FREE_AI_TRIAL_USD: '2', ...extra});
const keyOf = async install => `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`;
const t0 = new Date('2026-10-16T10:00:00Z');
const on = (e, install, email) => schedule(new Request('https://x/api/hosted/schedule', {method: 'PUT', headers: {'x-api-key': ''}, body: '{}'}), e, t0).then(async () => schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': await keyOf(install)}, body: JSON.stringify({on: true, email})}), e, t0));
const rows = (e, text, ...a) => e.STATS.db.prepare(text).all(...a).map(r => ({...r}));
const later = (hours, from = t0) => new Date(from.getTime() + hours * 3600000);

test('a due schedule is enqueued once with a run token; the schedule moves a day on; a second tick adds nothing', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  assert.deepEqual(await tick(e, t0), {enqueued: 0, paused: {}, held: 0});   // not due yet (first run is within the hour)
  const out = await tick(e, later(1.5));
  assert.equal(out.enqueued, 1);
  assert.match(e.HOSTED_QUEUE.sent[0].token, /^HR1\./);
  assert.equal(rows(e, 'SELECT next_run_at FROM hosted_schedules')[0].next_run_at, later(25.5).toISOString());
  assert.equal((await tick(e, later(2))).enqueued, 0);
});

test('a schedule set to "Only when I ask" starts no search, also when its last run ends after the change', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  await tick(e, later(1.5));
  const set = async (hours, at) => schedule(new Request('https://x/s', {method: 'PUT', headers: {'x-api-key': await keyOf('install-aaaa1')}, body: JSON.stringify({on: true, freqHours: hours})}), e, at);
  await set(0, later(1.6));
  await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${e.HOSTED_QUEUE.sent[0].token}`}, body: '{"matches": []}'}), e, later(1.7));
  assert.deepEqual(await tick(e, later(30)), {enqueued: 0, paused: {}, held: 0});
  await set(24, later(31));
  assert.equal((await tick(e, later(32.5))).enqueued, 1, 'hours chosen again: it searches again');
});

test('the switch off enqueues nothing; no Queue binding holds the run', async () => {
  const e = env({HOSTED_ALWAYS_ON: 'off'});
  assert.deepEqual(await tick(e, later(2)), {enqueued: 0, paused: {}, held: 0});
  const f = env(); await on(f, 'install-aaaa1', 'a@example.com'); delete f.HOSTED_QUEUE;
  assert.equal((await tick(f, later(2))).held, 1);
  assert.equal(rows(f, 'SELECT COUNT(*) AS n FROM hosted_runs')[0].n, 0);
});

// Why (13 Dec 2026, Gitar on #726): the desktop app's pop-up says "Open Jobadabra at least every N days" with the public repo's own N, so the tick itself is held to that N, to the hour.
test('the searches run until the days the desktop app tells the person, and pause an hour later', async () => {
  for (const [hours, expected] of [[PAUSE_AFTER_DAYS * 24, [1, {}]], [PAUSE_AFTER_DAYS * 24 + 1, [0, {inactive: 1}]]]) {
    const e = env();
    await on(e, 'install-aaaa1', 'a@example.com');
    const out = await tick(e, later(hours));
    assert.deepEqual([out.enqueued, out.paused], expected, `${hours} h after the app was last open`);
  }
});

test('a day too long without app contact pauses; opening the app two days ago keeps searches running', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  await on(e, 'install-bbbb2', 'b@example.com');
  await inbox(new Request('https://x/api/hosted/inbox', {headers: {'x-api-key': await keyOf('install-bbbb2')}}), e, later((PAUSE_AFTER_DAYS - 1) * 24));
  const out = await tick(e, later((PAUSE_AFTER_DAYS + 1) * 24));
  assert.deepEqual([out.enqueued, out.paused], [1, {inactive: 1}]);
  assert.deepEqual(rows(e, 'SELECT install, state, pause_reason FROM hosted_schedules ORDER BY install'), [
    {install: 'install-aaaa1', state: 'paused', pause_reason: 'inactive'},
    {install: 'install-bbbb2', state: 'on', pause_reason: null},
  ]);
  assert.equal(e.HOSTED_QUEUE.sent.length, 1);
});

test('the trial budget used up pauses it; the monthly compute guard pauses it; the global caps hold runs for the next tick', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  e.WAITLIST.m.set(`freeai:life:${await digestOf('install-aaaa1')}`, String(2_000_000));
  assert.deepEqual((await tick(e, later(2))).paused, {'trial-over': 1});
  const g = env(); await on(g, 'install-aaaa1', 'a@example.com');
  const sched = rows(g, 'SELECT * FROM hosted_schedules')[0];
  g.STATS.db.exec(`INSERT INTO hosted_runs (id, account, slot, started_at, expires_at, finished_at, status, compute_micro) VALUES ('r0', '${sched.account}', '2026-10-01T00', '2026-10-05T00:00:00.000Z', '2026-10-05T00:30:00.000Z', '2026-10-05T00:10:00.000Z', 'ok', 1500000)`);
  assert.deepEqual((await tick(g, later(2))).paused, {guard: 1});
  const h = env({HOSTED_MAX_RUNS_DAY: '1'}); await on(h, 'install-aaaa1', 'a@example.com'); await on(h, 'install-bbbb2', 'b@example.com');
  const out = await tick(h, later(2));
  assert.deepEqual([out.enqueued, out.held], [1, 1]);
  const stopped = env(); await on(stopped, 'install-aaaa1', 'a@example.com');
  stopped.WAITLIST.m.set('freeai:usd:2026-10-16', String(10_000_000));   // the global Free AI day stop: trial runs wait
  assert.deepEqual([(await tick(stopped, later(2))).enqueued, rows(stopped, 'SELECT state FROM hosted_schedules')[0].state], [0, 'on']);
});

test('a run that never posted is failed once its token expires, and the next slot is free', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  await tick(e, later(1.5));
  await tick(e, later(3));
  assert.equal(rows(e, 'SELECT status FROM hosted_runs')[0].status, 'failed');
});

test('a finished run debits the compute once from the trial budget and the global totals; a failed run costs nothing', async () => {
  const e = env({HOSTED_RUN_MICRO: '11000'});
  await on(e, 'install-aaaa1', 'a@example.com');
  await tick(e, later(1.5));
  const token = e.HOSTED_QUEUE.sent[0].token, who = await digestOf('install-aaaa1');
  const post = (body, at) => result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${token}`}, body: JSON.stringify(body)}), e, at);
  await post({matches: []}, later(1.6));
  assert.equal(e.WAITLIST.m.get(`freeai:life:${who}`), '11000');
  assert.equal(e.WAITLIST.m.get('freeai:usd:2026-10-16'), '11000');
  assert.equal(rows(e, 'SELECT compute_micro FROM hosted_runs')[0].compute_micro, 11000);
  const f = env(); await on(f, 'install-aaaa1', 'a@example.com'); await tick(f, later(1.5));
  await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${f.HOSTED_QUEUE.sent[0].token}`}, body: JSON.stringify({status: 'failed'})}), f, later(1.6));
  assert.equal(f.WAITLIST.m.get(`freeai:life:${who}`), undefined);
});

test('a failed run keeps why it failed, with private words masked; one that ended well keeps none', async () => {
  const run = async body => {
    const e = env();
    e.STATS.db.exec(sql('0177_hosted_run_error.sql'));
    await on(e, 'install-aaaa1', 'a@example.com');
    await tick(e, later(1.5));
    await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${e.HOSTED_QUEUE.sent[0].token}`}, body: JSON.stringify(body)}), e, later(1.6));
    return rows(e, 'SELECT status, error FROM hosted_runs')[0];
  };
  assert.deepEqual(await run({status: 'failed', error: 'sqlite3.OperationalError: database is locked'}), {status: 'failed', error: 'sqlite3.OperationalError: database is locked'});
  const masked = (await run({status: 'failed', error: 'ValueError: "Night Nurse at Acme" a@example.com https://jobs.example/1?k=2 HR1.run_1.abc sk-ant-x1'})).error;
  assert.match(masked, /^ValueError: /);
  assert.doesNotMatch(masked, /Nurse|Acme|example|HR1|sk-ant/);
  // Why (14 Dec 2026): a failed run always carries a reason (hosted-ended.test.js); null here told the owner nothing.
  assert.deepEqual(await run({status: 'failed'}), {status: 'failed', error: 'The search ended as failed without saying why'});
  assert.deepEqual(await run({status: 'ok', matches: [], error: 'ignored'}), {status: 'ok', error: null});
});

test('a site without the reason column still ends the failed run', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  await tick(e, later(1.5));
  const reply = await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${e.HOSTED_QUEUE.sent[0].token}`}, body: '{"status": "failed", "error": "X: y"}'}), e, later(1.6));
  assert.equal(reply.status, 200);
  assert.equal(rows(e, 'SELECT status FROM hosted_runs')[0].status, 'failed');
});

test('the run token is an AI key charged as its install (trial budget), and only while the run is open', async () => {
  const calls = [];
  const e = env({AI: {run: async (_m, input) => { calls.push(input); return {choices: [{message: {content: 'hi'}, finish_reason: 'stop'}], usage: {prompt_tokens: 10, completion_tokens: 5}}; }}, FREE_AI_NEURONS: 'off'});
  await on(e, 'install-aaaa1', 'a@example.com');
  await tick(e, later(1.5));
  const token = e.HOSTED_QUEUE.sent[0].token;
  const ask = key => freeAi(new Request('https://x/api/ai/v1/messages', {method: 'POST', headers: {'x-api-key': key}, body: JSON.stringify({max_tokens: 10, messages: [{role: 'user', content: 'x'}]})}), e, later(1.6));
  assert.equal((await ask(token)).status, 200);
  assert.ok(Number(e.WAITLIST.m.get(`freeai:life:${await digestOf('install-aaaa1')}`)) > 0);   // charged to the install's lifetime budget
  assert.equal((await ask('HR1.run_nope.abc')).status, 401);
  assert.equal((await freeAi(new Request('https://x/api/ai/v1/messages', {method: 'POST', headers: {'x-api-key': token}, body: '{}'}), {...e, HOSTED_ALWAYS_ON: 'off'}, later(1.6))).status, 401);
});

test('the consumer starts one container per message, acknowledges all, and survives a failing container', async () => {
  const acked = [], posts = [];
  const msg = (n) => ({body: {run: `r${n}`, token: `HR1.r${n}.t`, site: 'https://s.test', account: `a${n}`}, ack: () => acked.push(n)});
  const runner = account => ({fetch: async request => { if (request.method === 'GET') return new Response('{"ok":true}'); posts.push([account, JSON.parse(await request.text())]); if (account === 'a2') throw new Error('no container'); return new Response('{}', {status: 200}); }});
  const done = await consume({messages: [msg(1), msg(2)]}, runner, {log: () => {}, error: () => {}});
  assert.deepEqual(done, {ok: 1, failed: 1});
  assert.deepEqual(acked.sort(), [1, 2]);
  assert.deepEqual(posts[0], ['a1', {token: 'HR1.r1.t', site: 'https://s.test'}]);
});

test('the consumer logs the container\'s status and the reason it gave, never the run token', async () => {
  // Why (5 Nov 2026, hr 6/6 try 3): the log said "POST http://container/run" and nothing about why the container answered 500.
  const lines = [];
  const msg = n => ({body: {run: `r${n}`, token: `HR1.r${n}.secret`, site: 'https://s.test', account: `a${n}`}, ack: () => {}});
  const runner = () => ({fetch: async request => request.method === 'GET' ? new Response('{"ok":true}') : new Response(JSON.stringify({ok: false, error: 'URLError: name resolution HR1.r1.secret'}), {status: 500})});
  const done = await consume({messages: [msg(1)]}, runner, {log: () => {}, error: line => lines.push(line)});
  assert.deepEqual(done, {ok: 0, failed: 1});
  assert.equal(lines.length, 1);
  assert.match(lines[0], /hosted run r1: container answered 500/);
  assert.match(lines[0], /URLError: name resolution/);
  assert.doesNotMatch(lines[0], /HR1\./);
});

test('the consumer logs which code the container runs (build and start time) before the run, and still runs when that look fails', async () => {
  // Why (5 Nov 2026, hr 6/6 try 4): the instance's image digest was the new one yet the 500 had the old body; nothing in the log said which code answered.
  const logs = [], errors = [], posts = [];
  const msg = n => ({body: {run: `r${n}`, token: `HR1.r${n}.secret`, site: 'https://s.test', account: `a${n}`}, ack: () => {}});
  const runner = account => ({fetch: async request => {
    if (request.method === 'GET') { if (account === 'a2') throw new Error('container did not start'); return new Response(JSON.stringify({ok: true, build: 'abc123def456', started: '2026-11-05T01:04:33Z'})); }
    posts.push(account); return new Response('{}', {status: 200});
  }});
  const done = await consume({messages: [msg(1), msg(2)]}, runner, {log: line => logs.push(line), error: line => errors.push(line)});
  assert.deepEqual(done, {ok: 2, failed: 0});
  assert.deepEqual(posts.sort(), ['a1', 'a2']);   // a failed look never stops the run
  assert.deepEqual(logs, ['hosted run r1: container build abc123def456, started 2026-11-05T01:04:33Z']);
  assert.deepEqual(errors, ['hosted run r2: could not read the container build: container did not start']);
  assert.doesNotMatch([...logs, ...errors].join(' '), /HR1\./);
});

test('a look that gets the platform\'s failure text (not the container) logs that status and text, never "build unknown" or a JSON error', async () => {
  // Why (5 Nov 2026, review of the build stamp): @cloudflare/containers answers 500 "Failed to start container: …" as a plain Response, it does not throw; .json() on it hid the real reason.
  const errors = [], logs = [];
  const msg = n => ({body: {run: `r${n}`, token: `HR1.r${n}.secret`, site: 'https://s.test', account: `a${n}`}, ack: () => {}});
  const answers = {a1: new Response('Failed to start container: no port 8080', {status: 500}), a2: new Response(JSON.stringify({ok: false, error: 'x'}), {status: 429}), a3: new Response('<html>', {status: 200})};
  const runner = account => ({fetch: async request => request.method === 'GET' ? answers[account] : new Response('{}', {status: 200})});
  await consume({messages: [msg(1), msg(2), msg(3)]}, runner, {log: line => logs.push(line), error: line => errors.push(line)});
  assert.deepEqual(logs, []);
  errors.sort();   // the three runs are concurrent
  assert.match(errors[0], /^hosted run r1: could not read the container build: it answered 500 Failed to start container: no port 8080$/);
  assert.match(errors[1], /^hosted run r2: could not read the container build: it answered 429 /);
  assert.match(errors[2], /^hosted run r3: could not read the container build: /);   // 200 but not JSON
  assert.doesNotMatch(errors.join('\n'), /unknown/);
});

test('each run checks the container\'s stamp against the deployed one: a stale container is restarted once, then runs', async () => {
  // Why (5 Nov 2026, hr 6/6 try 6, owner: "Each run checks"): after the v5 rollout "completed", the run met try 5's process (build afc5ddf67461,
  // started 01:33:13Z) with old code; it ignored ten stop signals. The deploy passes the stamp it built; the run is the one place that meets the container.
  const logs = [], errors = [], posts = [];
  let build = 'afc5ddf67461', destroyed = 0;
  const msg = {body: {run: 'r1', token: 'HR1.r1.secret', site: 'https://s.test', account: 'a1'}, ack: () => {}};
  const container = {
    fetch: async request => { if (request.method === 'GET') return new Response(JSON.stringify({ok: true, build, started: '2026-11-05T01:33:13Z'})); posts.push(build); return new Response('{}'); },
    destroy: async () => { destroyed++; build = '51bbcdf2027b'; },
  };
  const done = await consume({messages: [msg]}, () => container, {log: line => logs.push(line), error: line => errors.push(line)}, {build: '51bbcdf2027b'});
  assert.deepEqual(done, {ok: 1, failed: 0});
  assert.equal(destroyed, 1);
  assert.deepEqual(posts, ['51bbcdf2027b']);   // the run went to the new code, never to the stale one
  assert.match(errors.join('\n'), /hosted run r1: container build afc5ddf67461 is not the deployed 51bbcdf2027b: restarting it/);
});

test('a container still on another stamp after the restart is not run: the run fails and names both stamps', async () => {
  const errors = [], posts = [];
  const msg = {body: {run: 'r1', token: 'HR1.r1.secret', site: 'https://s.test', account: 'a1'}, ack: () => {}};
  const container = {fetch: async request => { if (request.method === 'GET') return new Response(JSON.stringify({ok: true, build: 'afc5ddf67461'})); posts.push(1); return new Response('{}'); }, destroy: async () => {}};
  const done = await consume({messages: [msg]}, () => container, {log: () => {}, error: line => errors.push(line)}, {build: '51bbcdf2027b'});
  assert.deepEqual(done, {ok: 0, failed: 1});
  assert.deepEqual(posts, []);
  assert.match(errors.at(-1), /hosted run r1: still build afc5ddf67461 after a restart, not the deployed 51bbcdf2027b: not run/);
});

test('no deployed stamp given, or the look failed: the run goes on as before (the check never blocks on missing data)', async () => {
  const posts = [];
  const msg = {body: {run: 'r1', token: 'HR1.r1.secret', site: 'https://s.test', account: 'a1'}, ack: () => {}};
  const stale = {fetch: async request => { if (request.method === 'GET') return new Response(JSON.stringify({ok: true, build: 'old'})); posts.push('stale'); return new Response('{}'); }, destroy: async () => { throw new Error('must not restart'); }};
  assert.deepEqual(await consume({messages: [msg]}, () => stale, {log: () => {}, error: () => {}}), {ok: 1, failed: 0});
  const blind = {fetch: async request => { if (request.method === 'GET') throw new Error('no answer'); posts.push('blind'); return new Response('{}'); }, destroy: async () => { throw new Error('must not restart'); }};
  assert.deepEqual(await consume({messages: [msg]}, () => blind, {log: () => {}, error: () => {}}, {build: 'new'}), {ok: 1, failed: 0});
  assert.deepEqual(posts, ['stale', 'blind']);
});

test('a stale container that is busy with a run is never restarted: this run is not sent, the other run goes on', async () => {
  // Why (5 Nov 2026, review): right after a deploy the Worker knows the new stamp before the rollout ends; destroy() would kill a run mid-search.
  const errors = [], posts = [];
  let destroyed = 0;
  const msg = {body: {run: 'r1', token: 'HR1.r1.secret', site: 'https://s.test', account: 'a1'}, ack: () => {}};
  const busy = {fetch: async request => { if (request.method === 'GET') return new Response(JSON.stringify({ok: true, build: 'old', busy: true})); posts.push(1); return new Response('{}'); }, destroy: async () => { destroyed++; }};
  assert.deepEqual(await consume({messages: [msg]}, () => busy, {log: () => {}, error: line => errors.push(line)}, {build: 'new'}), {ok: 0, failed: 1});
  assert.equal(destroyed, 0);
  assert.deepEqual(posts, []);
  assert.match(errors.at(-1), /hosted run r1: container build old is busy with a run, not the deployed new: not run/);
});

test('two messages for one account in a batch restart its stale container once, and a failing destroy() still looks again', async () => {
  const posts = [];
  let build = 'old', destroyed = 0;
  const msg = n => ({body: {run: `r${n}`, token: `HR1.r${n}.secret`, site: 'https://s.test', account: 'a1'}, ack: () => {}});
  const container = {
    fetch: async request => { if (request.method === 'GET') return new Response(JSON.stringify({ok: true, build})); posts.push(build); return new Response('{}'); },
    destroy: async () => { destroyed++; build = 'new'; throw new Error('the container had already exited'); },   // it stopped on its own between the look and the restart
  };
  const done = await consume({messages: [msg(1), msg(2)]}, () => container, {log: () => {}, error: () => {}}, {build: 'new'});
  assert.equal(destroyed, 1);
  assert.deepEqual(done, {ok: 2, failed: 0});
  assert.deepEqual(posts, ['new', 'new']);
});

test('the runner Worker hands the deployed stamp to consume(), and the deploy computes it from the tree and passes it as HOSTED_BUILD', () => {
  const worker = readFileSync(new URL('../../../../workers/hosted-runner/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /consume\(batch, [^\n]*\{build: env\.HOSTED_BUILD, /);
  const flow = readFileSync(new URL('../../../../.github/workflows/release-hosted-runner.yml', import.meta.url), 'utf8');
  assert.match(flow, /python3 -P \.\.\/\.\.\/src\/build_stamp\.py \.\.\/\.\.\/src/);
  assert.match(flow, /wrangler@4 deploy --config "\$CONFIG" --var "HOSTED_BUILD:\$HOSTED_BUILD"/);
  assert.match(flow, /\[ -n "\$HOSTED_BUILD" \] \|\| \{/, 'an empty stamp fails the deploy instead of turning the check off');
});

test('wrangler.toml binds the state bucket and the queue, and the runner config consumes that queue', () => {
  const toml = readFileSync(new URL('../../../../workers/www/wrangler.toml', import.meta.url), 'utf8'), runner = readFileSync(new URL('../../../../workers/hosted-runner/wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(toml, /binding = "HOSTED_STATE"\nbucket_name = "hosted-state"/);
  assert.match(toml, /binding = "HOSTED_QUEUE"\nqueue = "find-jobs-runs"/);
  assert.match(runner, /"queue": "find-jobs-runs"/);
});

// Why (1 Jan 2027): the app hands over the jobs a stopped search had saved (23 Dec 2026), and they were dropped here, although the next search counts them as seen.
test('a search stopped at its limit still gives the person the jobs it found; it costs nothing', async () => {
  const e = env({HOSTED_RUN_MICRO: '11000'});
  await on(e, 'install-aaaa1', 'a@example.com');
  await tick(e, later(1.5));
  const body = {status: 'failed', error: 'stopped after 13 min, its time limit', matches: [{job: 'j1', title: 'Night Nurse', url: 'https://a/1', fit: 70}]};
  await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${e.HOSTED_QUEUE.sent[0].token}`}, body: JSON.stringify(body)}), e, later(1.6));
  assert.deepEqual({...rows(e, 'SELECT status, new_count FROM hosted_runs')[0]}, {status: 'failed', new_count: 1});
  assert.deepEqual(rows(e, 'SELECT job FROM hosted_inbox').map(row => row.job), ['j1']);
  assert.equal(e.WAITLIST.m.get(`freeai:life:${await digestOf('install-aaaa1')}`), undefined);
});

// Why (1 Jan 2027): a search whose state was not saved finds the same jobs on every run.
test('a job already in the inbox is not counted or mailed as new again', async () => {
  const e = env();
  await on(e, 'install-aaaa1', 'a@example.com');
  const job = (id, title) => ({job: `https://a/${id}`, title, url: `https://a/${id}`, fit: 90});
  const post = async (hours, matches) => {
    await tick(e, later(hours));
    const token = e.HOSTED_QUEUE.sent.at(-1).token;
    const reply = await result(new Request('https://x/r', {method: 'POST', headers: {authorization: `Bearer ${token}`}, body: JSON.stringify({matches})}), e, later(hours + 0.1));
    return (await reply.json()).stored;
  };
  assert.equal(await post(1.5, [job(1, 'Night Nurse')]), 1);
  assert.equal(await post(27, [job(1, 'Night Nurse'), job(2, 'Ward Nurse')]), 1);
  assert.deepEqual(rows(e, 'SELECT new_count FROM hosted_runs ORDER BY started_at').map(row => row.new_count), [1, 1]);
  assert.equal(rows(e, 'SELECT COUNT(*) n FROM hosted_inbox')[0].n, 2);
});
