// Guard: release — the owner is told when a container nears its memory, CPU or disk size, when one of our Workers fails far above its normal week, and when Always on runs or Apply
// fills fail in numbers; without it a runner killed for memory or a site throwing 5xx stays silent (owner, 13 Nov 2026: "memory/cpu/disk alert" · "HTTP Error rate or container error rate").
// Runner CPU needs harm in the same hour. Each signal: nothing under its warning line, 🟠 past it, 🔴 at its critical line, once a day; a missing token skips the Cloudflare half only; a broken read never fails the tick.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {INSTANCE as HELD} from '../../../workers/ready-runner/held.mjs';
import {MEMORY_WARN, SIZE_FROM_CODE, cloudHealth, label} from '../../../shared/cloud-health.js';
import {HEADROOM_MIB, INSTANCE, MEASURED_PEAK_MIB} from '../../../workers/ai-broker/lib/do-container.mjs';
import {CODEX_PARALLEL, PARALLEL} from '../workers/ai-broker/harness.mjs';

const GIB = 2 ** 30, DAY = new Date('2026-11-13T19:00:00Z'), NEXT_DAY = new Date('2026-11-14T19:00:00Z');
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const APPS = [{id: 'aaaa-1', name: 'find-jobs-runner-engine', configuration: {memory_mib: 4096}}, {id: '5375b146b9b34714b745514835ad10fc', name: 'ai-broker-next', configuration: {}}];

// A stand-in for Cloudflare (app list, container metrics, Worker invocations: the last hour vs the week) and Telegram (every card's text lands in `sent`).
function cloud({containers = [], hour = [], week = [], down = false, refused = false} = {}) {
  const sent = [];
  const fetcher = async (url, init = {}) => {
    if (/telegram/.test(url) && refused) return new Response('{"ok":false}', {status: 500});   // Telegram refuses: the card did not go out
    if (/telegram/.test(url)) { sent.push(JSON.parse(init.body).text); return new Response('{"ok":true,"result":{"message_id":1}}'); }
    if (down) throw new Error('cloudflare down');
    if (/containers\/applications/.test(url)) return Response.json({result: APPS});
    const {query, variables} = JSON.parse(init.body);
    if (/containersMetrics/.test(query)) return Response.json({data: {viewer: {accounts: [{containersMetricsAdaptiveGroups: containers}]}}});
    const longAgo = DAY - new Date(variables.since) > 2 * 3600000;
    return Response.json({data: {viewer: {accounts: [{workersInvocationsAdaptive: longAgo ? week : hour}]}}});
  };
  return {sent, fetcher};
}
const box = (id, memory, cpu = 0.2, disk = 0.2) => ({dimensions: {applicationId: id}, max: {memory, diskUsagePercentage: disk}, quantiles: {cpuUtilizationP95: cpu}});
const calls = (scriptName, ok, bad, status = 'success') => [{dimensions: {scriptName, status: 'success', httpResponseStatus: 200}, sum: {requests: ok}}, {dimensions: {scriptName, status, httpResponseStatus: status === 'success' ? 503 : 0}, sum: {requests: bad}}];
const stats = (runs = {n: 0, bad: 0}, fills = {n: 0, bad: 0}) => ({prepare: sql => ({bind: () => ({first: async () => (/hosted_runs/.test(sql) ? runs : sql.includes("wall = 'site_silent'") ? {n: 0} : fills)})})});
const env = extra => ({WAITLIST: kv(), BRAIN_BOT_TOKEN: 't', BRAIN_CHAT_ID: 'c', CF_ACCOUNT_ID: 'acct', CF_HEALTH_TOKEN: 'tok', STATS: stats(), ...extra});

function runStats(t, runs = [], batches = [], jobs = []) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of ['0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0193_ready_employer.sql', '0177_hosted_run_error.sql']) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  for (const [id, status, started, expires, finished, error = null] of runs) db.prepare('INSERT INTO hosted_runs (id, account, slot, status, started_at, expires_at, finished_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, 'account', id, status, started, expires, finished, error);
  for (const [id, state, expires, finished] of batches) db.prepare('INSERT INTO ready_batches (id, install, night, created_at, state, expires_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'install', id, '2026-11-13T15:00:00.000Z', state, expires, finished);
  for (const [batch, job, state, at, wall = null] of jobs) db.prepare('INSERT INTO ready_jobs (batch, job, state, at, wall) VALUES (?, ?, ?, ?, ?)').run(batch, job, state, at, wall);
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), first: async () => db.prepare(sql).get(...args), all: async () => ({results: db.prepare(sql).all(...args)})});
  return {db, prepare: sql => statement(sql)};
}
const start = '2026-11-13T18:10:00.000Z', expiry = '2026-11-13T18:40:00.000Z';

test('runner CPU at 120% stays silent when runs finish well inside their limit; memory at 96% still tells', async t => {
  const e = env({STATS: runStats(t, [['healthy', 'ok', start, expiry, '2026-11-13T18:15:00.000Z']])});
  let c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, []);
  assert.equal(c.sent.length, 0);
  c = cloud({containers: [box('aaaa-1', 3.84 * GIB, 1.2)]});
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, ['health-memory:find-jobs-runner-engine']);
  assert.equal(c.sent.length, 1);
  assert.match(c.sent[0], /memory[^]*96%/);
});

test('high CPU names the run that hit its limit, died or failed, including a run started earlier', async t => {
  for (const [hurt, reason] of [
    [['hit-limit', 'ok', start, expiry, '2026-11-13T18:39:30.000Z'], 'time limit'],
    [['died', 'running', '2026-11-13T17:50:00.000Z', '2026-11-13T18:20:00.000Z', null], 'died'],
    [['failed', 'failed', start, expiry, '2026-11-13T18:12:00.000Z'], 'failed'],
  ]) {
    const e = env({STATS: runStats(t, [hurt,
      ['still-running', 'running', '2026-11-13T18:50:00.000Z', '2026-11-13T19:20:00.000Z', null],
      ['healthy', 'ok', start, expiry, '2026-11-13T18:38:59.000Z'],
    ])});
    const c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
    assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, ['health-cpu:find-jobs-runner-engine']);
    assert.equal(c.sent.length, 1);
    for (const word of ['120%', hurt[0], reason]) assert.ok(c.sent[0].includes(word), c.sent[0]);
    assert.doesNotMatch(c.sent[0], /still-running|healthy/);
  }
});

test('the CPU card says why a failed run failed, safe to show as HTML', async t => {
  const STATS = runStats(t, [['failed', 'failed', start, expiry, '2026-11-13T18:12:00.000Z', 'sqlite3.OperationalError: <text> & locked']]);
  const c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  await cloudHealth(env({STATS}), {now: DAY, fetcher: c.fetcher});
  assert.ok(c.sent[0].includes('failed (failed: sqlite3.OperationalError: &lt;text&gt; &amp; locked)'), c.sent[0]);
});

test('the failed-runs card gives the newest reason', async t => {
  const STATS = runStats(t, [['a', 'failed', start, expiry, '2026-11-13T18:12:00.000Z', 'OldError: one'], ['b', 'failed', start, expiry, '2026-11-13T18:20:00.000Z', 'NewError: two'], ['c', 'ok', start, expiry, '2026-11-13T18:30:00.000Z']]);
  const c = cloud();
  await cloudHealth(env({STATS}), {now: DAY, fetcher: c.fetcher});
  assert.match(c.sent[0] || '', /2 of 3[^]*NewError: two/);
  assert.doesNotMatch(c.sent[0], /OldError/);
});

test('runner CPU requires both a high metric and harm within the measured hour', async t => {
  for (const runs of [[], [['old', 'failed', '2026-11-13T17:00:00.000Z', '2026-11-13T17:30:00.000Z', '2026-11-13T17:10:00.000Z']], [['future', 'failed', start, expiry, '2026-11-13T19:10:00.000Z']]]) {
    const c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
    assert.deepEqual((await cloudHealth(env({STATS: runStats(t, runs)}), {now: DAY, fetcher: c.fetcher})).told, []);
    assert.equal(c.sent.length, 0);
  }
  const c = cloud({containers: [box('aaaa-1', 2 * GIB, 0.79)]});
  assert.deepEqual((await cloudHealth(env({STATS: runStats(t, [['failed', 'failed', start, expiry, expiry]])}), {now: DAY, fetcher: c.fetcher})).told, []);
});

test('an unreadable hurt-run query is reported and leaves memory and disk alerts working', async () => {
  const e = env({STATS: {prepare(sql) { if (!sql.includes('COUNT(*)')) throw new Error('run read down'); return stats().prepare(sql); }}});
  const c = cloud({containers: [box('aaaa-1', 3.84 * GIB, 1.2, 0.96)]});
  const result = await cloudHealth(e, {now: DAY, fetcher: c.fetcher});
  assert.deepEqual(result.told, ['health-memory:find-jobs-runner-engine', 'health-disk:find-jobs-runner-engine']);
  assert.match(result.skipped.join(), /CPU[^]*run read down/);
});

test('Apply CPU needs a hurt batch of its own; the AI broker keeps CPU-only alerts', async t => {
  APPS.push({id: 'apply', name: 'apply-runner-browser', configuration: {memory_mib: 4096}});
  t.after(() => APPS.pop());
  const containers = [box('apply', 2 * GIB, 1.2), box(APPS[1].id, 2 * GIB, 1.2)];
  let c = cloud({containers});
  assert.deepEqual((await cloudHealth(env({STATS: runStats(t, [['search-failed', 'failed', start, expiry, '2026-11-13T18:12:00.000Z']], [['local-finished', 'finished', null, expiry], ['on-time', 'finished', expiry, '2026-11-13T18:15:00.000Z']], [['on-time', 'job', 'failed', '2026-11-13T18:14:00.000Z']])}), {now: DAY, fetcher: c.fetcher})).told, ['health-cpu:ai-broker-next']);
  c = cloud({containers: [containers[0]]});
  const e = env({STATS: runStats(t, [], [['night-limit', 'finished', expiry, expiry], ['night-dead', 'running', expiry, null], ['night-failed', 'running', '2026-11-13T20:00:00.000Z', null]], [['night-failed', 'job', 'failed', '2026-11-13T18:30:00.000Z']])});
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, ['health-cpu:apply-runner-browser']);
  assert.equal(c.sent.length, 1);
  assert.doesNotMatch(c.sent[0], /night-failed/);
  for (const id of ['night-limit', 'night-dead']) assert.ok(c.sent[0].includes(id), c.sent[0]);
});

test('a form that ran out of time on a busy Apply runner is told, though its night ended as finished', async t => {
  // 23 Dec 2026: 5 minutes at 99-100% CPU, the form failed with "timeout", the night was "finished" and no card came. A form that failed for the page's own reason is not the server's.
  APPS.push({id: 'apply', name: 'apply-runner-browser', configuration: {memory_mib: 4096}});
  t.after(() => APPS.pop());
  const at = '2026-11-13T18:15:00.000Z', night = id => [id, 'finished', '2026-11-13T20:00:00.000Z', at], c = cloud({containers: [box('apply', 1 * GIB, 1)]});
  const e = env({STATS: runStats(t, [], ['night-slow', 'night-silent', 'night-page', 'night-old'].map(night), [['night-slow', 'a', 'failed', at, 'timeout'], ['night-slow', 'b', 'failed', at, 'timeout'], ['night-silent', 'a', 'failed', at, 'no-record'],
    ['night-page', 'a', 'failed', at, 'unreachable'], ['night-old', 'a', 'failed', '2026-11-13T16:00:00.000Z', 'timeout']])});
  assert.ok((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told.includes('health-cpu:apply-runner-browser'));   // the day's share of failed fills is a card of its own
  const card = c.sent.find(text => text.includes('CPU'));
  for (const word of ['night-slow (failed: timeout)', 'night-silent (failed: no-record)']) assert.equal(card.split(word).length, 2, card);
  assert.doesNotMatch(card, /night-page|night-old/);
});

test('the AI broker\'s size in the check is the size its code starts it with', () => {
  assert.equal(SIZE_FROM_CODE['ai-broker-next'], INSTANCE.memoryMib);
  assert.equal(SIZE_FROM_CODE['apply-runner-held'], HELD.memoryMib);
  assert.equal(label('apply-runner-held'), 'Held forms');
  assert.deepEqual(['find-jobs-runner-engine', 'find-jobs-runner-x', 'apply-runner-browser', 'apply-runner-x', 'ai-broker-next'].map(label),
    ['Find jobs runner', 'Find jobs runner', 'Apply runner', 'Apply runner', 'AI broker']);
});

const BROKER = INSTANCE.memoryMib / 1024 * GIB;   // the broker's memory in bytes, as its code starts it (4 GiB since 11 Dec 2026)

// Owner, 14 Dec 2026: "Warn at 88%, keep the guard", after a normal burst of 8 Codex calls (3,349 of 4,096 MiB, 81.8%) sent a warning.
test('the broker\'s memory: a planned burst says nothing, 🟠 from 88% when the 0.5 GiB reserve is being used, 🔴 at 95%; every other container still warns at 80%', async () => {
  const told = async (id, share) => { const c = cloud({containers: [box(id, share * 4 * GIB)]}); await cloudHealth(env(), {now: DAY, fetcher: c.fetcher}); return c.sent.map(text => text.slice(0, 2)); };
  const broker = APPS[1].id, runner = APPS[0].id, MIB = 1 / INSTANCE.memoryMib;
  assert.deepEqual(await told(broker, 3349 * MIB), [], 'the alert of 14 Dec 2026, 01:29Z');
  for (const calls of [CODEX_PARALLEL, PARALLEL]) assert.deepEqual(await told(broker, MEASURED_PEAK_MIB[calls] * MIB), [], `${calls} calls at once, the most it runs`);
  assert.deepEqual(await told(broker, 0.885), ['🟠']);
  assert.deepEqual(await told(broker, 0.955), ['🔴']);
  assert.deepEqual(await told(runner, 0.818), ['🟠'], 'a runner has no measured peak: its line stays 80%');
  const line = MEMORY_WARN['ai-broker-next'] * INSTANCE.memoryMib / 100;
  assert.ok(line > INSTANCE.memoryMib - HEADROOM_MIB, 'a warning means the reserve is in use, not a planned peak');
  assert.ok(line < 0.95 * INSTANCE.memoryMib, 'it comes before the critical line');
});

test('memory, CPU, disk: nothing under the warning line (80%; the broker\'s memory 88%), 🟠 past it, 🔴 at the critical line, once a day each', async () => {
  const e = env();
  let c = cloud({containers: [box('aaaa-1', 3 * GIB), box('5375b146-b9b3-4714-b745-514835ad10fc', 0.69 * BROKER)]});   // 75%, and the broker at 69% of the size its code starts it with
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, []);
  assert.equal(c.sent.length, 0);
  c = cloud({containers: [box(APPS[1].id, 0.89 * BROKER, 0.85, 0.5)]});
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, ['health-memory:ai-broker-next', 'health-cpu:ai-broker-next']);
  assert.match(c.sent[0], /^🟠[^]*AI broker \(ai-broker-next\): memory passed its warning line: 89% of 95%/);
  assert.match(c.sent[0], /Open Cloudflare Observability/); assert.doesNotMatch(c.sent[0], /AI costs|reopen/);
  c = cloud({containers: [box(APPS[1].id, 0.975 * BROKER, 1.0, 0.96)]});
  await cloudHealth(e, {now: DAY, fetcher: c.fetcher});
  assert.deepEqual(c.sent.map(text => text.slice(0, 2)), ['🔴', '🔴', '🔴'], 'memory 95%, CPU 100%, disk 96%');
  assert.match(c.sent[2], /disk is at its critical line/);
  c = cloud({containers: [box(APPS[1].id, 0.975 * BROKER, 1.0, 0.96)]});
  await cloudHealth(e, {now: DAY, fetcher: c.fetcher});
  assert.equal(c.sent.length, 0, 'once a day');
  await cloudHealth(e, {now: NEXT_DAY, fetcher: c.fetcher});
  assert.equal(c.sent.length, 3, 'the next day tells again');
});

test('every health cap says its consequence once at both levels, including the reported 97.9% CPU warning', async () => {
  const e = env({STATS: stats({n: 4, bad: 1}, {n: 4, bad: 2})});
  const consequences = [
    ['95%', 'past 100% the container is killed and its run or night is lost'],
    ['100%', 'every run on it is slowed down'],
    ['95%', 'a full disk fails the next file write of the run'],
    ['10%', 'people get errors from it'],
    ['50%', 'those people got no new jobs from that run'],
  ];
  for (const reached of [false, true]) {
    if (reached) e.STATS = stats({n: 4, bad: 2}, {n: 4, bad: 4});
    const c = cloud({containers: [box(APPS[1].id, (reached ? 0.975 : 0.89) * BROKER, reached ? 1.031 : 0.979, reached ? 0.96 : 0.85)],
      hour: calls('www', reached ? 850 : 980, reached ? 150 : 20), week: calls('www', 64000, 26)});
    const result = await cloudHealth(e, {now: DAY, fetcher: c.fetcher});
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.told, ['health-memory:ai-broker-next', 'health-cpu:ai-broker-next',
      'health-disk:ai-broker-next', 'health-errors:www', 'health-runs:always-on', 'health-runs:apply']);
    assert.equal(c.sent.length, consequences.length + 1);
    // The fills card is not a budget card (23 Dec 2026, the owner's words): its own headline, no "At 100%" consequence.
    assert.ok(c.sent.at(-1).includes(`Forms filled on our servers: ${reached ? 4 : 2} of the last 4 failed`) && !c.sent.at(-1).includes('⚠️'), c.sent.at(-1));
    for (const [i, [line, sees]] of consequences.entries()) {
      assert.ok(c.sent[i].includes(`⚠️ ${reached ? 'Now' : `At ${line}`} ${sees}.`), c.sent[i]);
    }
  }
});

test('a Worker\'s failed replies: judged against its own normal week, 10 failures an hour at least, our Workers only', async () => {
  const week = [...calls('www', 64000, 26), ...calls('jobadabra-ai-broker', 87000, 1150), ...calls('personal-finance-monitor', 100, 7, 'scriptThrewException'), ...calls('www-staging', 30, 30)];
  let c = cloud({week, hour: [...calls('www', 980, 20), ...calls('jobadabra-ai-broker', 1470, 30), ...calls('personal-finance-monitor', 10, 90, 'scriptThrewException'), ...calls('www-staging', 0, 50), ...calls('find-jobs-runner', 1, 9)]});
  const e = env();
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, ['health-errors:www'], 'www 2% against 0.04%; the broker 2% is inside 3x its 1.3%; 9 failures is noise');
  assert.match(c.sent[0], /^🟠[^]*Worker www: failed replies in the last hour \(its normal week: 0\.04%\)[^]*2% of 10%/);
  c = cloud({week, hour: [...calls('www', 850, 150), ...calls('jobadabra-ai-broker', 1000, 120, 'scriptThrewException')]});
  assert.deepEqual((await cloudHealth(e, {now: DAY, fetcher: c.fetcher})).told, ['health-errors:www', 'health-errors:jobadabra-ai-broker']);
  assert.deepEqual(c.sent.map(text => text.slice(0, 2)), ['🔴', '🔴'], 'www 15%, the broker 10.7% of crashes');
});

test('failed runs: Always on 🟠 at a quarter of 3+ runs and 🔴 at half; Apply 🟠 at half of 4+ fills and 🔴 when none worked', async () => {
  const run = async (runs, fills) => { const c = cloud(); await cloudHealth(env({STATS: stats(runs, fills)}), {now: DAY, fetcher: c.fetcher}); return c.sent.map(text => text.slice(0, 2)); };
  assert.deepEqual(await run({n: 2, bad: 2}, {n: 3, bad: 3}), [], 'too few to judge');
  assert.deepEqual(await run({n: 11, bad: 1}, {n: 15, bad: 3}), [], 'the normal week: 1 of 11 runs, 3 of 15 fills');
  assert.deepEqual(await run({n: 4, bad: 1}, {n: 4, bad: 2}), ['🟠', '🟠']);
  assert.deepEqual(await run({n: 4, bad: 2}, {n: 4, bad: 4}), ['🔴', '🔴']);
});

test('no token: the Cloudflare half is skipped and said, the runs half still tells; a broken Cloudflare never fails the tick', async () => {
  let c = cloud();
  const done = await cloudHealth(env({CF_HEALTH_TOKEN: undefined, STATS: stats({n: 4, bad: 2})}), {now: DAY, fetcher: c.fetcher});
  assert.deepEqual(done.told, ['health-runs:always-on']);
  assert.match(done.skipped.join(), /CF_HEALTH_TOKEN/);
  c = cloud({down: true});
  const broken = await cloudHealth(env({STATS: {prepare: () => { throw new Error('D1 down'); }}}), {now: DAY, fetcher: c.fetcher});
  assert.deepEqual(broken.told, []);
  assert.deepEqual(broken.skipped.map(why => why.split(':')[0]), ['containers', 'workers', 'runs', 'sends']);
});

test('a hurt run is told once across UTC midnight, in the body; a new hurt run the next day is told', async t => {
  // Owner's screenshot, 19 Dec 2026: the same failed run came at 23:25 and again at 00:00 UTC, its run and error crammed into the headline.
  const late = new Date('2026-11-13T23:25:00Z'), midnight = new Date('2026-11-14T00:00:00Z'), later = new Date('2026-11-14T09:00:00Z');
  const failed = ['run_a', 'failed', '2026-11-13T23:00:00.000Z', '2026-11-13T23:30:00.000Z', '2026-11-13T23:20:00.000Z', 'sqlite3.OperationalError: database is locked'];
  const store = kv();
  let c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  assert.deepEqual((await cloudHealth(env({WAITLIST: store, STATS: runStats(t, [failed])}), {now: late, fetcher: c.fetcher})).told, ['health-cpu:find-jobs-runner-engine']);
  const [headline] = c.sent[0].split('\n');
  assert.match(headline, /CPU \(p95 over the last hour\) is at its critical line/);
  assert.doesNotMatch(headline, /run_a|sqlite3/, 'the run and its error are in the body, not the headline');
  assert.match(c.sent[0], /Hurt runs[^]*run_a \(failed: sqlite3\.OperationalError/);
  c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  assert.deepEqual((await cloudHealth(env({WAITLIST: store, STATS: runStats(t, [failed])}), {now: midnight, fetcher: c.fetcher})).told, [], 'the same run after midnight is not told again');
  assert.equal(c.sent.length, 0);
  const fresh = ['run_b', 'failed', '2026-11-14T08:30:00.000Z', '2026-11-14T09:00:00.000Z', '2026-11-14T08:45:00.000Z'];
  c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  assert.deepEqual((await cloudHealth(env({WAITLIST: store, STATS: runStats(t, [fresh])}), {now: later, fetcher: c.fetcher})).told, ['health-cpu:find-jobs-runner-engine']);
  assert.match(c.sent[0], /run_b/);
});

test('a hurt run whose card was not sent is told on the next tick; one told at the warning line is still told at the critical line', async t => {
  const failed = ['run_c', 'failed', start, expiry, '2026-11-13T18:12:00.000Z'], store = kv();
  let c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)], refused: true});
  await cloudHealth(env({WAITLIST: store, STATS: runStats(t, [failed])}), {now: DAY, fetcher: c.fetcher});
  assert.equal(c.sent.length, 0, 'Telegram refused it');
  c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  await cloudHealth(env({WAITLIST: store, STATS: runStats(t, [failed])}), {now: DAY, fetcher: c.fetcher});
  assert.equal(c.sent.length, 1, 'the refused card is tried again on the next tick');
  assert.match(c.sent[0], /run_c/);
  const other = kv();
  c = cloud({containers: [box('aaaa-1', 2 * GIB, 0.85)]});
  assert.deepEqual((await cloudHealth(env({WAITLIST: other, STATS: runStats(t, [failed])}), {now: DAY, fetcher: c.fetcher})).told, ['health-cpu:find-jobs-runner-engine']);
  assert.match(c.sent[0], /passed its warning line/);
  c = cloud({containers: [box('aaaa-1', 2 * GIB, 1.2)]});
  assert.deepEqual((await cloudHealth(env({WAITLIST: other, STATS: runStats(t, [failed])}), {now: DAY, fetcher: c.fetcher})).told, ['health-cpu:find-jobs-runner-engine'], 'the same run, now at the critical line');
  assert.match(c.sent[0], /is at its critical line[^]*run_c/);
});

// The owner's words (23 Dec 2026, "Yes, use both", via coordinator 27): a failure share is not a budget, and the card says what failed and whether the latest fill worked.
test('failed fills on our servers: their own card, with the stored reasons and the latest result; a silent site is no failed form', async t => {
  const at = minute => `2026-11-13T17:${minute}:00.000Z`, night = [['night', 'finished', expiry, expiry]];
  const rows = [['night', 'a', 'failed', at('01'), 'timeout'], ['night', 'b', 'failed', at('02'), 'no-record'], ['night', 'c', 'partial', at('03')], ['night', 'd', 'prepared', at('04')],
    ['night', 'e', 'stopped', at('05')], ['night', 'f', 'filling', at('06')], ['night', 'g', 'failed', at('07'), 'site_silent']];
  const told = async jobs => { const c = cloud(), e = env({STATS: runStats(t, [], night, jobs)}); await cloudHealth(e, {now: DAY, fetcher: c.fetcher}); return c.sent; };
  const [card, ...more] = await told(rows);
  assert.equal(more.length, 0);
  assert.match(card, /^🟠 <b>Forms filled on our servers: 2 of the last 4 failed<\/b>/);
  assert.match(card, /^1 ran out of time, 1 came back with no result\.$/m);
  assert.match(card, /^The latest one worked\.$/m);
  assert.doesNotMatch(card, /used|left|not prepared/);
  const [worse] = await told([...rows.slice(0, 2), ['night', 'h', 'failed', at('08'), 'error'], ['night', 'i', 'failed', at('09'), 'timeout']]);
  assert.match(worse, /^🔴 <b>Forms filled on our servers: 4 of the last 4 failed<\/b>/);
  assert.match(worse, /^2 ran out of time, 1 came back with no result, 1 failed for another reason\.$/m);
  assert.match(worse, /^The latest one failed too\.$/m);
});

// The owner's words (23 Dec 2026, "Yes, use both"): our own site not answering is our fault, told apart from failed forms.
test('our site did not answer for 2 forms or more today: its own card, once a day', async t => {
  const night = [['night', 'finished', expiry, expiry]], silent = (job, at) => ['night', job, 'failed', at, 'site_silent'], today = '2026-11-13T17:00:00.000Z', yesterday = '2026-11-12T23:00:00.000Z';
  const run = async (jobs, times = 1) => { const c = cloud(), e = env({STATS: runStats(t, [], night, jobs)}); for (let i = 0; i < times; i++) await cloudHealth(e, {now: DAY, fetcher: c.fetcher}); return c.sent; };
  assert.deepEqual(await run([silent('a', today), silent('old', yesterday)]), []);
  const [card, ...more] = await run([silent('a', today), silent('b', today), silent('old', yesterday)], 2);
  assert.equal(more.length, 0);
  assert.match(card, /^🟠 <b>Our site did not answer: 2 forms not started today<\/b>/);
  assert.match(card, /^Nothing was opened\. They can be tried again\.$/m);
});

test('a Send from our servers with no confirmation: told at the first, red at three; confirmed ones, a job never pressed and the day before say nothing', async t => {
  const night = [['night', 'finished', expiry, expiry]], at = '2026-11-13T17:00:00.000Z';
  const run = async jobs => {
    const c = cloud(), STATS = runStats(t, [], night, jobs.map(([job, state, when = at]) => ['night', job, state, when]));
    STATS.db.exec("UPDATE ready_batches SET task = 'auto'; UPDATE ready_jobs SET attempt = job WHERE state != 'not_submitted'");
    await cloudHealth(env({STATS}), {now: DAY, fetcher: c.fetcher}); return c.sent;
  };
  assert.deepEqual(await run([['a', 'submitted'], ['b', 'not_submitted'], ['c', 'unknown', '2026-11-12T01:00:00.000Z']]), []);
  assert.match((await run([['a', 'submitted'], ['b', 'unknown']])).join(), /^🟠 <b>Sent from our servers: 1 of the last 2 without a confirmation<\/b>/);
  assert.match((await run([['a', 'unknown'], ['b', 'unknown'], ['c', 'unknown']])).join(), /^🔴 <b>Sent from our servers: 3 of the last 3 without a confirmation<\/b>/);
});
