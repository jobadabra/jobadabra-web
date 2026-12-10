// The one shared alert for scheduled jobs (shared/job-alert.js; owner, 12 Nov 2026: "One shared alert"): a job going green → red → red → green tells Engineering once each way,
// a refused Worker start tells once a day, a job with its own alert and a switched-off job tell nothing. Fake Telegram only, never the real one.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {connect, saveSetting} from '../../../shared/notify.js';
import {TICK, runTimers} from '../../../shared/timers.js';
import {OWN_ALERT, alertJobs, jobKey, alertNotStarted, readMuted, setJobMuted} from '../../../shared/job-alert.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', T0 = new Date('2026-11-12T10:00:00Z');
const hour = n => new Date(T0.getTime() + n * 3600000);
function telegram() {
  const calls = [];
  const fetcher = async (url, init) => {
    const [, , method] = /bot([^/]+)\/(\w+)$/.exec(url), body = JSON.parse(init.body || '{}');
    calls.push({method, body});
    const reply = result => new Response(JSON.stringify({ok: true, result}), {status: 200});
    return method === 'getMe' ? reply({username: 'a_bot'}) : method === 'getChat' ? reply({title: 'Engineering', id: body.chat_id}) : method === 'getUpdates' ? reply([{message: {chat: {id: 777}}}]) : reply({message_id: 9});
  };
  return {fetcher, sends: () => calls.filter(call => call.method === 'sendMessage').map(call => call.body.text.replace(/<[^>]+>/g, '')), links: () => calls.filter(call => call.method === 'sendMessage').map(call => /href="([^"]+)"/.exec(call.body.text)?.[1] || '')};
}
async function setup({connected = true} = {}) {
  const e = {STATS: d1(), NOTIFY_SECRET: 'vault-secret'}, tg = telegram();
  if (connected) await connect(e, 'engineering', TOKEN, '', tg.fetcher, T0);
  return {e, tg};
}
const run = (conclusion, n = 0) => ({at: hour(n).toISOString(), conclusion, mins: 2, url: `https://github.com/jobadabra/jobadabra-lab/actions/runs/${100 + n}`});
const snap = (conclusion, n, extra = {}) => ({jobs: [{repo: 'jobadabra/jobadabra-lab', file: 'board-discovery.yml', name: 'Lab · Board discovery', disabled: false, recent: [run(conclusion, n)], main: [run(conclusion, n)], ...extra}]});

test('a job going green, red, red, green tells once each way: ❌ with name, repo and run link, then ✅ works again', async () => {
  const {e, tg} = await setup();
  await alertJobs(e, snap('success', 0), {fetcher: tg.fetcher, now: hour(0)});
  assert.deepEqual(tg.sends(), [], 'first sight is a baseline, not news');
  const first = await alertJobs(e, snap('failure', 1), {fetcher: tg.fetcher, now: hour(1)});
  await alertJobs(e, snap('failure', 2), {fetcher: tg.fetcher, now: hour(2)});
  assert.deepEqual(first, {red: 1, green: 0});
  assert.equal(tg.sends().length, 1, 'a second red run in the same streak tells nothing');
  assert.match(tg.sends()[0], /Lab · Board discovery failed/);
  assert.match(tg.sends()[0], /jobadabra-lab/);
  const back = await alertJobs(e, snap('success', 3), {fetcher: tg.fetcher, now: hour(3)});
  assert.deepEqual(back, {red: 0, green: 1});
  assert.equal(tg.sends().length, 2);
  assert.match(tg.sends()[1], /Lab · Board discovery works again/);
  await alertJobs(e, snap('success', 4), {fetcher: tg.fetcher, now: hour(4)});
  assert.equal(tg.sends().length, 2, 'a green after a green tells nothing');
});

test('the streak survives a Worker restart: the state is in D1, a fresh call with the same database does not tell the same red again', async () => {
  const {e, tg} = await setup();
  await alertJobs(e, snap('success', 0), {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, snap('failure', 1), {fetcher: tg.fetcher, now: hour(1)});
  await alertJobs({...e}, snap('failure', 2), {fetcher: tg.fetcher, now: hour(2)});
  assert.equal(tg.sends().length, 1);
});

test('a job with its own failure alert tells nothing here, and a switched-off job (its switch or the registry switch) tells nothing', async () => {
  const {e, tg} = await setup();
  const own = {repo: 'jobadabra/jobadabra-lab', file: 'central-scout.yml', name: 'Lab · Central scout'};
  assert.ok(OWN_ALERT.has('jobadabra-lab/central-scout.yml'));
  await alertJobs(e, snap('success', 0, own), {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, snap('failure', 1, own), {fetcher: tg.fetcher, now: hour(1)});
  assert.deepEqual(tg.sends(), [], 'central-scout sends its own alert');
  assert.equal(e.STATS.db.prepare("SELECT state FROM job_alert WHERE job = 'jobadabra-lab/central-scout.yml'").get().state, 'red', 'its state is still kept');

  await setJobMuted(e.STATS, 'jobadabra-lab/board-discovery.yml', true, T0);
  assert.deepEqual([...await readMuted(e.STATS)], ['jobadabra-lab/board-discovery.yml']);
  await alertJobs(e, snap('success', 0), {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, snap('failure', 1), {fetcher: tg.fetcher, now: hour(1)});
  await alertJobs(e, snap('success', 2), {fetcher: tg.fetcher, now: hour(2)});
  assert.deepEqual(tg.sends(), [], 'the per-job switch is off: neither ❌ nor ✅');

  await setJobMuted(e.STATS, 'jobadabra-lab/board-discovery.yml', false, T0);
  await saveSetting(e, 'scheduled-job-red', {enabled: false}, T0);
  await alertJobs(e, snap('failure', 3), {fetcher: tg.fetcher, now: hour(3)});
  assert.deepEqual(tg.sends(), [], 'the registry switch (Admin → Notifications) is off');
});

test('a ❌ the switchboard could not deliver is tried again on the next snapshot, never lost', async () => {
  const {e, tg} = await setup({connected: false});
  await alertJobs(e, snap('success', 0), {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, snap('failure', 1), {fetcher: tg.fetcher, now: hour(1)});
  assert.deepEqual(tg.sends(), []);
  await connect(e, 'engineering', TOKEN, '', tg.fetcher, hour(2));
  await alertJobs(e, snap('failure', 2), {fetcher: tg.fetcher, now: hour(2)});
  assert.equal(tg.sends().length, 1, 'told once the channel was connected');
});

test('a refused Worker start tells once a day per job with GitHub\'s status; the next day it tells again; a start that worked tells nothing', async () => {
  const {e, tg} = await setup();
  const refused = [{workflow: 'board-discovery.yml', error: 'GitHub dispatch failed: 422'}, {workflow: 'central-scout.yml'}];
  assert.equal(await alertNotStarted(e, refused, {fetcher: tg.fetcher, now: hour(0)}), 1);
  assert.equal(await alertNotStarted(e, refused, {fetcher: tg.fetcher, now: hour(2)}), 0, 'the same job, the same day');
  assert.equal(tg.sends().length, 1);
  assert.match(tg.sends()[0], /Could not start board-discovery\.yml/);
  assert.match(tg.sends()[0], /GitHub answered 422/);
  assert.equal(await alertNotStarted(e, refused, {fetcher: tg.fetcher, now: hour(24)}), 1, 'the next day');
  const other = [{workflow: 'central-scout.yml', error: 'BRAIN_GITHUB_TOKEN is not set (the lab repo\'s token)'}];
  assert.equal(await alertNotStarted(e, other, {fetcher: tg.fetcher, now: hour(24)}), 1, 'another job, the same day');
  await setJobMuted(e.STATS, 'jobadabra-web/schedules-snapshot.yml', true, T0);
  assert.equal(await alertNotStarted(e, [{workflow: 'schedules-snapshot.yml', error: 'GitHub dispatch failed: 403'}], {fetcher: tg.fetcher, now: hour(24)}), 0, 'the job\'s switch is off');
});

test('the Worker\'s */5 tick that GitHub refuses (422) tells Engineering once; the next tick the same day is silent', async () => {
  const {e, tg} = await setup(), realFetch = globalThis.fetch, realError = console.error;
  const env = {...e, E2E_INTEL_GITHUB_TOKEN: 't', TIMERS_REPO: 'jobadabra/jobadabra', TIMERS_GITHUB_TOKEN: 't', BRAIN_GITHUB_TOKEN: 'b', GITHUB_REPO: 'jobadabra/jobadabra', GITHUB_TOKEN: 't'};
  globalThis.fetch = async (url, init) => (String(url).includes('api.github.com') ? new Response('{"message":"Unprocessable"}', {status: 422}) : tg.fetcher(url, init));
  console.error = () => {};
  try {
    const tick = async minute => { const tasks = []; await worker.scheduled({cron: '*/5 * * * *', scheduledTime: Date.UTC(2026, 10, 12, 12, minute)}, env, {waitUntil: task => tasks.push(task)}); await Promise.allSettled(tasks); };
    await tick(45);
    assert.equal(tg.sends().length, 1);
    assert.match(tg.sends()[0], /Could not start board-discovery\.yml/);
    assert.match(tg.sends()[0], /GitHub answered 422/);
    await tick(45);
    assert.equal(tg.sends().length, 1, 'the same job, the same day');
  } finally { globalThis.fetch = realFetch; console.error = realError; }
});

test('the own-alert list is keyed by repo and file: the lab\'s central scout is covered, the same file name in another repo is another job', () => {
  for (const key of OWN_ALERT.keys()) assert.match(key, /^(jobadabra|jobadabra-web|jobadabra-lab)\/[\w.-]+\.yml$/, `${key}: <repo>/<file>.yml, repo without the owner`);
  assert.equal(jobKey({repo: 'jobadabra/jobadabra-lab', file: 'central-scout.yml'}), 'jobadabra-lab/central-scout.yml');
  assert.ok(OWN_ALERT.has(jobKey({repo: 'jobadabra/jobadabra-lab', file: 'central-scout.yml'})));
  assert.ok(!OWN_ALERT.has(jobKey({repo: 'jobadabra/jobadabra', file: 'central-scout.yml'})));
});

test('a cancelled or skipped run decides nothing: red, cancelled, skipped stays one red streak and tells no false "works again"; only a success ends it (Gitar, #586)', async () => {
  const {e, tg} = await setup();
  await alertJobs(e, snap('success', 0), {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, snap('failure', 1), {fetcher: tg.fetcher, now: hour(1)});
  const cancelled = await alertJobs(e, snap('cancelled', 2), {fetcher: tg.fetcher, now: hour(2)});
  const skipped = await alertJobs(e, snap('skipped', 3), {fetcher: tg.fetcher, now: hour(3)});
  assert.deepEqual([cancelled, skipped], [{red: 0, green: 0}, {red: 0, green: 0}]);
  assert.equal(tg.sends().length, 1, 'only the first red was told');
  await alertJobs(e, {jobs: [{...snap('cancelled', 4).jobs[0], main: [run('cancelled', 4), run('failure', 1)]}]}, {fetcher: tg.fetcher, now: hour(4)});
  assert.equal(tg.sends().length, 1, 'a cancelled run on top of the failed one is still red: the same streak');
  await alertJobs(e, {jobs: [{...snap('success', 5).jobs[0], main: [run('success', 5), run('cancelled', 4)]}]}, {fetcher: tg.fetcher, now: hour(5)});
  assert.equal(tg.sends().length, 2);
  assert.match(tg.sends()[1], /works again/);
});

// The public repo's on-time starts (shared/timers.js: nightly, sweeps, e2e) go through the same alert (owner, 12 Nov 2026, via mac-9a: "close the gap: the Worker can't start the run").
const TIMERS = {TIMERS: 'on', TIMERS_GITHUB_TOKEN: 't', TIMERS_REPO: 'jobadabra/jobadabra'}, at = (hour, minute, day = 12) => Date.UTC(2026, 10, day, hour, minute);
const noReport = async () => {};
test('a refused timer start tells Engineering once per job per day with GitHub\'s status; a start that worked tells nothing', async () => {
  const {e, tg} = await setup(), env = {...e, ...TIMERS}, refuse = async (_env, _inputs, workflow) => { if (workflow === 'desktop.yml') throw new Error('GitHub dispatch failed: 403'); };
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(3, 0)}, env, {dispatch: refuse, report: noReport, fetcher: tg.fetcher}), /desktop\.yml/, 'the trigger still fails loudly, as before');
  assert.equal(tg.sends().length, 1, 'only desktop.yml was refused; pr-verdict.yml and pr-labels.yml started');
  assert.match(tg.sends()[0], /Could not start /);
  assert.match(tg.sends()[0], /GitHub answered 403/);
  assert.match(tg.sends()[0], /jobadabra\b/);
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(3, 0)}, env, {dispatch: refuse, report: noReport, fetcher: tg.fetcher}));
  assert.equal(tg.sends().length, 1, 'the same job, the same day');
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(3, 0, 13)}, env, {dispatch: refuse, report: noReport, fetcher: tg.fetcher}));
  assert.equal(tg.sends().length, 2, 'the next day');
  await runTimers({cron: TICK, scheduledTime: at(3, 0, 14)}, env, {dispatch: async () => {}, report: noReport, fetcher: tg.fetcher});
  assert.equal(tg.sends().length, 2, 'every start worked: nothing');
});

test('a refused ten-minute sweep (pr-verdict) is told once a day, not 144 times, and the watchdog issue still hears nothing of it', async () => {
  const {e, tg} = await setup(), env = {...e, ...TIMERS}, reports = [];
  for (const minute of [10, 20, 30]) await assert.rejects(runTimers({cron: TICK, scheduledTime: at(10, minute)}, env, {dispatch: async () => { throw new Error('GitHub dispatch failed: 403'); }, report: async text => { reports.push(text); }, fetcher: tg.fetcher}));
  assert.deepEqual(reports.filter(text => /pr-verdict/.test(text)), []);
  assert.equal(tg.sends().filter(text => /pr-verdict/.test(text)).length, 1);
});

// Owner's Engineering channel, 10 Dec 2026 ~17:00 UTC: "Could not start CI · PR verdict" and "Could not start PR", "GitHub answered 500", during GitHub's Actions incident; both sweeps start again 10 min later.
test('a GitHub 5xx on a sweep that starts again within 15 min waits for the next tick: told only when that one is refused too; a daily job\'s 5xx is told at once', async () => {
  const {e, tg} = await setup(), env = {...e, ...TIMERS}, fail500 = async () => { throw new Error('GitHub dispatch failed: 500'); }, ok = async () => {};
  const sweep = () => tg.sends().filter(text => /pr-verdict/.test(text));
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(17, 0)}, env, {dispatch: fail500, report: noReport, fetcher: tg.fetcher}));
  assert.deepEqual(sweep(), [], 'one 500: the next tick is the retry, nobody is paged');
  await runTimers({cron: TICK, scheduledTime: at(17, 10)}, env, {dispatch: ok, report: noReport, fetcher: tg.fetcher});
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(17, 40)}, env, {dispatch: fail500, report: noReport, fetcher: tg.fetcher}));
  assert.deepEqual(sweep(), [], 'a 500, a start that worked, a 500 half an hour later: still not two in a row');
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(17, 50)}, env, {dispatch: fail500, report: noReport, fetcher: tg.fetcher}));
  assert.equal(sweep().length, 1, 'two ticks in a row refused: told once');
  assert.match(sweep()[0], /GitHub answered 500/);
  const daily = await setup(), denv = {...daily.e, ...TIMERS}, desktop500 = async (_env, _inputs, workflow) => { if (workflow === 'desktop.yml') throw new Error('GitHub dispatch failed: 503'); };
  await assert.rejects(runTimers({cron: TICK, scheduledTime: at(3, 0)}, denv, {dispatch: desktop500, report: noReport, fetcher: daily.tg.fetcher}));
  assert.equal(daily.tg.sends().length, 1, 'the nightly job starts again only tomorrow: its 503 is told now');
});

// Why (12 Nov 2026, mac-9a: "does alertState count a red run on a PR branch?"): the collector reads every branch, so a PR-triggered workflow's latest runs are mostly pull_request runs; only a run on main (push, schedule, dispatch) is news.
const prRun = (conclusion, n) => ({...run(conclusion, n), event: 'pull_request', branch: 'hi-hosted-pip'});
test('a red pull_request run is no news; a red push run on main of a scheduled job (hosted-e2e.yml) tells once; a snapshot without main runs (old shape) records nothing', async () => {
  const {e, tg} = await setup(), release = {repo: 'jobadabra/jobadabra-web', file: 'hosted-e2e.yml', name: 'Hosted E2E', crons: ['17 3 * * *'], disabled: false};
  const job = (recent, main) => ({jobs: [{...release, recent, main}]});
  await alertJobs(e, job([run('success', 0)], [run('success', 0)]), {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, job([prRun('failure', 1), run('success', 0)], [run('success', 0)]), {fetcher: tg.fetcher, now: hour(1)});
  await alertJobs(e, job([prRun('failure', 2), prRun('failure', 1)], [run('success', 0)]), {fetcher: tg.fetcher, now: hour(2)});
  assert.deepEqual(tg.sends(), [], 'a red PR run on top of a green main is not a red job');
  const told = await alertJobs(e, job([run('failure', 3), prRun('success', 2)], [run('failure', 3), run('success', 0)]), {fetcher: tg.fetcher, now: hour(3)});
  assert.deepEqual(told, {red: 1, green: 0});
  assert.match(tg.sends()[0], /Hosted E2E failed/);
  await alertJobs(e, job([prRun('success', 4), run('failure', 3)], [run('failure', 3)]), {fetcher: tg.fetcher, now: hour(4)});
  assert.equal(tg.sends().length, 1, 'a green PR run does not end the red streak either');
  const old = await alertJobs(e, {jobs: [{...release, file: 'old-shape.yml', recent: [run('failure', 5)]}]}, {fetcher: tg.fetcher, now: hour(5)});
  assert.deepEqual(old, {red: 0, green: 0});
  assert.equal(e.STATS.db.prepare("SELECT COUNT(*) AS n FROM job_alert WHERE job = 'jobadabra/old-shape.yml'").get().n, 0, 'no main runs in the snapshot: nothing is recorded, nothing is told');
});

test('the run link of the alert is the main run that decided the state, never a newer PR run (Gitar, #592)', async () => {
  const {e, tg} = await setup(), release = {repo: 'jobadabra/jobadabra-web', file: 'hosted-e2e.yml', name: 'Hosted E2E', crons: ['17 3 * * *'], disabled: false};
  const url = n => `https://github.com/jobadabra/jobadabra-web/actions/runs/${n}`;
  const mainRun = (conclusion, n) => ({...run(conclusion, n), url: url(n)}), pr = (conclusion, n) => ({...prRun(conclusion, n), url: url(n)});
  await alertJobs(e, {jobs: [{...release, recent: [mainRun('success', 0)], main: [mainRun('success', 0)]}]}, {fetcher: tg.fetcher, now: hour(0)});
  await alertJobs(e, {jobs: [{...release, recent: [pr('success', 9), mainRun('failure', 3)], main: [mainRun('failure', 3)]}]}, {fetcher: tg.fetcher, now: hour(3)});
  await alertJobs(e, {jobs: [{...release, recent: [pr('failure', 10), mainRun('success', 4)], main: [mainRun('success', 4)]}]}, {fetcher: tg.fetcher, now: hour(4)});
  assert.deepEqual(tg.links(), [url(3), url(4)], 'the 🔴 links the failing main run, the 🟢 the passing main run');
});

// Design (12 Nov 2026, the owner's false 🔴 "Spike · Windows Store package (MSIX) failed" at 21:03Z, msix-spike.yml is workflow_dispatch only): which jobs are watched is ONE rule, in alertState: a job is watched when it is scheduled
// (crons.length > 0, GitHub's or the Worker cron's) or the Worker starts it (INTEL_COLLECTORS: board discovery has no GitHub cron). A hand-started job's old red run is history, not a streak to tell.
const dispatchOnly = {repo: 'jobadabra/jobadabra', file: 'msix-spike.yml', name: 'Spike · Windows Store package (MSIX)', crons: [], disabled: false};
test('a hand-started job (no schedule) with a red main run tells nothing; the same red run on a scheduled job tells once; a job only the Worker starts (board discovery) is watched too', async () => {
  const {e, tg} = await setup();
  const jobs = (job, conclusion, n) => ({jobs: [{...job, recent: [run(conclusion, n)], main: [run(conclusion, n)]}]});
  for (const [job, expected] of [[dispatchOnly, 0], [{...dispatchOnly, file: 'msix-spike-scheduled.yml', crons: ['0 5 * * *']}, 1], [{repo: 'jobadabra/jobadabra-lab', file: 'board-discovery.yml', name: 'Lab · Board discovery', crons: [], disabled: false}, 1]]) {
    const before = tg.sends().length;
    await alertJobs(e, jobs(job, 'success', 0), {fetcher: tg.fetcher, now: hour(0)});
    await alertJobs(e, jobs(job, 'failure', 1), {fetcher: tg.fetcher, now: hour(1)});
    assert.equal(tg.sends().length - before, expected, `${job.file}: red main run`);
  }
  assert.equal(e.STATS.db.prepare("SELECT COUNT(*) AS n FROM job_alert WHERE job = 'jobadabra/msix-spike.yml'").get().n, 0, 'a hand-started job is never recorded');
  assert.deepEqual(tg.sends().map(text => /(Spike · [^\n]*|Lab · Board discovery) failed/.exec(text)?.[0]), ['Spike · Windows Store package (MSIX) failed', 'Lab · Board discovery failed'], 'exactly the scheduled job and the Worker-started job told');
});
