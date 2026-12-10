// A workflow that never starts (every run ends in GitHub's startup_failure, no log, no job) tells Engineering once by name (shared/job-alert.js alertNoStart), then once when it starts again.
// Why (11 Dec 2026): jobadabra's "PR" (pr-closed-cancel.yml), "AI fixer" (feedback-ai-closed.yml) and the PR-labels runs ended in startup_failure on every PR from 3 Dec (GitHub's new default block of
// pull_request_target in public repos) and no alert said so for a week: the failure alert watches only scheduled jobs' runs on main, and a startup_failure is neither. Fake Telegram only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {connect, saveSetting} from '../../../shared/notify.js';
import {NOSTART_RUNS, alertNoStart, setJobMuted} from '../../../shared/job-alert.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', T0 = new Date('2026-12-10T10:00:00Z');
const hour = n => new Date(T0.getTime() + n * 3600000);
function telegram() {
  const calls = [];
  const fetcher = async (url, init) => {
    const [, , method] = /bot([^/]+)\/(\w+)$/.exec(url), body = JSON.parse(init.body || '{}');
    calls.push({method, body});
    const reply = result => new Response(JSON.stringify({ok: true, result}), {status: 200});
    return method === 'getMe' ? reply({username: 'a_bot'}) : method === 'getChat' ? reply({title: 'Engineering', id: body.chat_id}) : method === 'getUpdates' ? reply([{message: {chat: {id: 777}}}]) : reply({message_id: 9});
  };
  return {fetcher, sends: () => calls.filter(call => call.method === 'sendMessage').map(call => call.body.text.replace(/<[^>]+>/g, ''))};
}
async function setup() {
  const e = {STATS: d1(), NOTIFY_SECRET: 'vault-secret'}, tg = telegram();
  await connect(e, 'engineering', TOKEN, '', tg.fetcher, T0);
  return {e, tg};
}
// The PR-close workflow as the snapshot collector sends it (ops/jobs/schedules-snapshot.mjs: no cron, its runs on PR branches, none on main).
const run = (conclusion, n) => ({at: hour(n).toISOString(), conclusion, mins: 0, url: `https://github.com/jobadabra/jobadabra/actions/runs/${500 + n}`, event: 'pull_request_target', branch: `topic-${n}`});
const snap = conclusions => ({jobs: [{repo: 'jobadabra/jobadabra', file: 'pr-closed-cancel.yml', name: 'PR', crons: [], disabled: false, main: [], recent: conclusions.map((conclusion, i) => run(conclusion, conclusions.length - i))}]});
const nostart = count => Array(count).fill('startup_failure');

test(`${NOSTART_RUNS} runs in a row that never started tell once with the workflow's name, repo and run link; the next snapshots stay quiet; a run that starts tells "starts again" once`, async () => {
  const {e, tg} = await setup();
  assert.equal(NOSTART_RUNS, 3);
  await alertNoStart(e, snap([...nostart(2), 'success']), {fetcher: tg.fetcher, now: hour(1)});
  assert.deepEqual(tg.sends(), [], 'two in a row: not yet');
  await alertNoStart(e, snap([...nostart(3), 'success']), {fetcher: tg.fetcher, now: hour(2)});
  assert.equal(tg.sends().length, 1);
  assert.match(tg.sends()[0], /PR does not start/);
  assert.match(tg.sends()[0], /jobadabra/);
  assert.match(tg.sends()[0], /startup_failure|start/i);
  await alertNoStart(e, snap(nostart(6)), {fetcher: tg.fetcher, now: hour(3)});
  assert.equal(tg.sends().length, 1, 'the same streak: told once');
  await alertNoStart(e, snap(['skipped', ...nostart(5)]), {fetcher: tg.fetcher, now: hour(4)});
  assert.equal(tg.sends().length, 2, 'a skipped run did start (its if: said no): the streak is over');
  assert.match(tg.sends()[1], /PR starts again/);
  await alertNoStart(e, snap(['success', 'skipped', ...nostart(4)]), {fetcher: tg.fetcher, now: hour(5)});
  assert.equal(tg.sends().length, 2, '"starts again" is told once');
});

test('a run still queued or running is no verdict; a job never seen failing to start says nothing when it starts; a muted job and the switched-off alert tell nothing', async () => {
  const {e, tg} = await setup();
  await alertNoStart(e, snap(['success', 'success']), {fetcher: tg.fetcher, now: hour(1)});
  await alertNoStart(e, snap([null, ...nostart(2), 'success']), {fetcher: tg.fetcher, now: hour(2)});
  assert.deepEqual(tg.sends(), [], 'a running run on top of two startup failures: not three in a row');
  await setJobMuted(e.STATS, 'jobadabra/pr-closed-cancel.yml', true, hour(3));
  await alertNoStart(e, snap(nostart(3)), {fetcher: tg.fetcher, now: hour(3)});
  assert.deepEqual(tg.sends(), [], 'the owner muted this job on Scheduled');
  const other = await setup();
  await saveSetting(other.e, 'workflow-not-starting', {enabled: false}, T0);
  await alertNoStart(other.e, snap(nostart(3)), {fetcher: other.tg.fetcher, now: hour(1)});
  assert.deepEqual(other.tg.sends(), [], 'the alert is off in Admin → Notifications');
  await alertNoStart(other.e, snap(['success', ...nostart(3)]), {fetcher: other.tg.fetcher, now: hour(2)});
  await saveSetting(other.e, 'workflow-not-starting', {enabled: true}, hour(2));
  await alertNoStart(other.e, snap(['success', 'success', ...nostart(3)]), {fetcher: other.tg.fetcher, now: hour(3)});
  assert.deepEqual(other.tg.sends(), [], 'Gitar on #691: a streak held while the switch was off is not "told", so its recovery says nothing either');
  await alertNoStart(other.e, snap(nostart(3)), {fetcher: other.tg.fetcher, now: hour(4)});
  assert.equal(other.tg.sends().length, 1, 'a new streak with the switch on is told');
  await setJobMuted(e.STATS, 'jobadabra/pr-closed-cancel.yml', false, hour(4));
  await alertNoStart(e, snap(nostart(4)), {fetcher: tg.fetcher, now: hour(4)});
  assert.equal(tg.sends().length, 1, 'unmuted while still refusing to start: the streak held by the mute is told now');
  await setJobMuted(e.STATS, 'jobadabra/pr-closed-cancel.yml', true, hour(5));
  await alertNoStart(e, snap(['success', ...nostart(4)]), {fetcher: tg.fetcher, now: hour(5)});
  assert.equal(tg.sends().length, 1, 'Gitar on #691: a told streak whose job is then muted: its recovery is muted too');
  await setJobMuted(e.STATS, 'jobadabra/pr-closed-cancel.yml', false, hour(6));
  await alertNoStart(e, snap(['success', 'success', ...nostart(4)]), {fetcher: tg.fetcher, now: hour(6)});
  assert.equal(tg.sends().length, 2, 'unmuted after it recovered: "starts again" is told then');
  assert.match(tg.sends()[1], /PR starts again/);
});
