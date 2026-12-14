// A failed Always on run always carries its reason (14 Dec 2026, the first alert said "It gave no reason"): what the runner Worker learns when its container cannot say it (exit code, time limit, failed start), and the tick's own words when nothing came at all.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {consume} from '../../../../api/hosted-consume.js';
import {tick} from '../../../../api/hosted-tick.js';
import {result, startRun} from '../../../../shared/hosted.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function env({reason = true} = {}) {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', ...(reason ? ['0177_hosted_run_error.sql'] : [])]) db.exec(sql(file));
  db.exec("INSERT INTO hosted_schedules (account, install, freq_hours, next_run_at, last_seen_at, created_at) VALUES ('acc', 'install-aaaa1', 24, '2026-12-20T00:00:00Z', '2026-12-14T00:00:00Z', 'x')");
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args)}), first: async () => db.prepare(text).get(...args) ?? null});
  return {db, STATS: {prepare: text => statement(text)}, STATS_SALT: 'salt', HOSTED_ALWAYS_ON: 'on', WAITLIST: {get: async () => null, put: async () => {}}};
}
const t0 = new Date('2026-12-14T22:05:00Z'), after = minutes => new Date(t0.getTime() + minutes * 60000);
const row = e => ({...e.db.prepare('SELECT * FROM hosted_runs').get()});
// One run through the consumer, whose calls to the site go to the real route.
async function through(e, container, at = after(1)) {
  const run = await startRun(e, {account: 'acc', next_run_at: t0.toISOString()}, t0), lines = [];
  const fetcher = (url, init) => { assert.equal(url, 'https://s.test/api/hosted/result'); return result(new Request(url, init), e, at); };
  const done = await consume({messages: [{body: {run: run.id, token: run.token, site: 'https://s.test', account: 'a'}, ack() {}}]}, () => container, {log() {}, error: line => lines.push(line)}, {fetcher, stopWaitMs: 0});
  return {run, done, lines};
}
const engine = (answer, stop) => ({fetch: async request => (request.method === 'GET' ? new Response('{"ok":true,"build":"b"}') : answer()), ...(stop && {lastStop: async () => stop})});
const lost = () => new Response('Container suddenly disconnected, try again', {status: 500});

test('a container killed in the middle of a search leaves its exit code in the run, and the run is failed with it', async () => {
  const e = env();
  await through(e, engine(lost, {at: Date.now() + 1000, exitCode: 137, reason: 'exit'}));
  assert.equal(row(e).finished_at, null, 'the note ends nothing: a search still running may yet post its result');
  await tick(e, after(600));
  assert.equal(row(e).status, 'failed');
  assert.match(row(e).error, /^The container stopped with exit code 137 \(killed, often out of memory\): Container suddenly disconnected/);
});

test('an older stop of the same container is not this run\'s reason', async () => {
  const e = env();
  await through(e, engine(lost, {at: 5, exitCode: 137, reason: 'exit'}));
  assert.equal(row(e).error, 'The container answered 500: Container suddenly disconnected, try again');
});

test('the restart of an old build, just before the search, is not blamed for what the search says', async () => {
  const e = env(), run = await startRun(e, {account: 'acc', next_run_at: t0.toISOString()}, t0);
  let build = 'old', stop;
  const container = {fetch: async request => (request.method === 'GET' ? new Response(JSON.stringify({build})) : lost()), lastStop: async () => stop,
    destroy: async () => { build = 'new'; stop = {at: Date.now() - 1, exitCode: 137}; }};
  await consume({messages: [{body: {run: run.id, token: run.token, site: 'https://s.test', account: 'a'}, ack() {}}]}, () => container, {log() {}, error() {}}, {build: 'new', stopWaitMs: 0, fetcher: (url, init) => result(new Request(url, init), e, after(1))});
  assert.equal(row(e).error, 'The container answered 500: Container suddenly disconnected, try again');
});

test('the time limit, a container that did not start and an old build each say so', async () => {
  const late = env();
  await through(late, engine(() => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); }));
  assert.equal(row(late).error, 'The search was not done after 14 minutes, the time limit');
  const start = env();
  await through(start, engine(() => new Response('Failed to start container: no port 8080', {status: 500})));
  assert.equal(row(start).error, 'The container answered 500: Failed to start container: no port 8080');
  const old = env(), run = await startRun(old, {account: 'acc', next_run_at: t0.toISOString()}, t0);
  const stale = {fetch: async () => new Response('{"build":"old"}'), destroy: async () => {}};
  await consume({messages: [{body: {run: run.id, token: run.token, site: 'https://s.test', account: 'a'}, ack() {}}]}, () => stale, {log() {}, error() {}}, {build: 'new', stopWaitMs: 0, fetcher: (url, init) => result(new Request(url, init), old, after(1))});
  assert.equal(row(old).error, 'The container runs build old, not the deployed new');
});

test('the engine\'s own reason stands: a note after its post changes nothing', async () => {
  const e = env();
  let token;
  const container = engine(async () => {
    await result(new Request('https://s.test/api/hosted/result', {method: 'POST', headers: {authorization: `Bearer ${token}`}, body: JSON.stringify({status: 'failed', error: 'OperationalError: database is locked'})}), e, after(1));
    return new Response('{"ok":false,"error":"x"}', {status: 500});
  });
  const run = await startRun(e, {account: 'acc', next_run_at: t0.toISOString()}, t0); token = run.token;
  await consume({messages: [{body: {run: run.id, token, site: 'https://s.test', account: 'a'}, ack() {}}]}, () => container, {log() {}, error() {}}, {stopWaitMs: 0, fetcher: (url, init) => result(new Request(url, init), e, after(2))});
  assert.equal(row(e).error, 'OperationalError: database is locked');
});

test('a search that posts a good result after a note is a good run with no reason', async () => {
  const e = env(), {run} = await through(e, engine(lost));
  await result(new Request('https://s.test/r', {method: 'POST', headers: {authorization: `Bearer ${run.token}`}, body: '{"status":"ok","matches":[]}'}), e, after(5));
  assert.equal(row(e).status, 'ok'); assert.equal(row(e).error, null);
});

test('a run nobody spoke for, and an engine that fails without a word, still say what is known', async () => {
  const e = env(); await startRun(e, {account: 'acc', next_run_at: t0.toISOString()}, t0);
  await tick(e, after(600));
  assert.equal(row(e).error, 'No result came back in time, and the cloud server did not say why');
  const f = env(), run = await startRun(f, {account: 'acc', next_run_at: t0.toISOString()}, t0);
  await result(new Request('https://s.test/r', {method: 'POST', headers: {authorization: `Bearer ${run.token}`}, body: '{"status":"failed"}'}), f, after(2));
  assert.equal(row(f).error, 'The search ended as failed without saying why');
});

test('a note needs the run token, masks what it says, and a site without the reason column still ends the run', async () => {
  const e = env(), {lines} = await through(e, engine(() => new Response('token HR1.run_x.abc for ann@example.com', {status: 500})));
  assert.doesNotMatch(row(e).error, /HR1\.|ann@/); assert.doesNotMatch(lines.join(' '), /HR1\.run_[0-9a-f]{16}/);
  assert.notEqual((await result(new Request('https://s.test/r', {method: 'PUT', headers: {authorization: 'Bearer HR1.no.no'}, body: '{"error":"x"}'}), e, after(1))).status, 200);
  const bare = env({reason: false});
  await through(bare, engine(lost));
  await tick(bare, after(600));
  assert.equal(row(bare).status, 'failed');
});

test('a message with no body is still acknowledged, and nothing is told for it', async () => {
  const acked = [], told = [];
  const done = await consume({messages: [{ack: () => acked.push(1)}]}, () => engine(lost), {log() {}, error() {}}, {stopWaitMs: 0, fetcher: async () => { told.push(1); return new Response('{}'); }});
  assert.deepEqual([done, acked, told], [{ok: 0, failed: 1}, [1], []]);
});

test('the runner Worker keeps its container\'s last stop and hands the consumer a way to reach the site', () => {
  const worker = readFileSync(new URL('../../../../workers/hosted-runner/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /onStop\(params\)[\s\S]*storage\.put\('lastStop'/); assert.match(worker, /lastStop\(\)/); assert.match(worker, /fetcher:/);
});
