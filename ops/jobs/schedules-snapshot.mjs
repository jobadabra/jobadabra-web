#!/usr/bin/env node
// Collects every workflow of our repos (files, schedules, latest runs) into ONE snapshot and sends it to /admin/operations/scheduled (schedules-snapshot.yml, hourly).
// A job that moves to another repo just shows under its new repo. Needs gh with SCHEDULES_READ_TOKEN (read-only: Actions + Contents on each repo; the Actions token reads only its own repo)
// and SELFHEAL_PUBLISH_KEY to publish. Pure parts: site/src/schedules-model.js. Guard: test/schedules.test.js.
//   node jobs/schedules-snapshot.mjs [--dry [--out snapshot.json]]     --dry reads and prints the counts without publishing
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {billedWeight, parseWorkerCrons, parseWorkflow, RUN_DOTS} from '../shared/schedules-model.js';
import {pathToFileURL} from 'node:url';
import {LAB_REPO, PUBLIC_REPO, WEB_REPO} from '../shared/repos.js';

const REPOS = (process.env.SCHEDULES_REPOS || [PUBLIC_REPO, WEB_REPO, LAB_REPO].join(',')).split(',');
const WORKER_REPO = PUBLIC_REPO, WORKER_FILES = ['app-core/src/scheduler.js', 'worker/src/scheduler.js'];   // Why (1 Nov 2026, owner: jobadabra is desktop + extension only): the Worker's code moved to app-core/; the old path answers until the public move is on main
const base = process.env.SCHEDULES_URL || 'https://www.jobpilotto.top/ops/data?kind=schedules';
const WEEK = 7 * 86400000;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const RETRY_MS = 10000, READ_MS = 30000;
const transient = error => `${error?.stderr || ''} ${error?.message || ''} ${error?.code || ''}`.match(/HTTP\s+5\d\d\b|ETIMEDOUT|ECONNRESET|ENETUNREACH|EAI_AGAIN|i\/o timeout|unexpected EOF|Client\.Timeout exceeded|network is unreachable|temporary failure in name resolution|connection (?:timed out|reset|refused)|TLS handshake timeout|unexpected end of JSON input|unterminated string/i)?.[0];

/** Failures shared by the whole collection must survive its unreadable-file/repo catches. */
const stopsCollection = error => ['GITHUB_QUOTA', 'GITHUB_CLOCK'].includes(error?.code);

/** Splits gh's --include output without altering a raw workflow body. */
function githubResponse(output = '') {
  const separator = String(output).match(/\r?\n\r?\n/), head = separator ? String(output).slice(0, separator.index) : String(output);
  const lines = head.split(/\r?\n/), status = lines.shift().match(/^HTTP\/[\d.]+ (\d+)/);
  if (!status) return {status: 0, headers: {}, body: String(output)};
  return {status: Number(status[1]), headers: Object.fromEntries(lines.map(line => {
    const colon = line.indexOf(':');
    return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
  })), body: separator ? String(output).slice(separator.index + separator[0].length) : ''};
}

/** Reads one GitHub response within the remaining job clock: a transient failure is retried once, an exhausted quota waits for GitHub's reset once; permanent errors still reject. */
export async function github(path, raw = false, {run = execFileSync, wait = pause, clock = Date.now, deadline = clock() + 60000, log = console.warn} = {}) {
  const expired = cause => Object.assign(new Error(`GitHub snapshot read ${path}: job clock expired`, {cause}), {code: 'GITHUB_CLOCK'});
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - clock();
    if (left <= 0) throw expired();
    try {
      const out = run('gh', ['api', '--include', path, ...(raw ? ['-H', 'Accept: application/vnd.github.raw'] : [])], {encoding: 'utf8', maxBuffer: 1 << 27, timeout: Math.min(READ_MS, left), stdio: ['ignore', 'pipe', 'pipe']});
      const {body} = githubResponse(out);
      const result = raw ? body : JSON.parse(body);
      if (clock() >= deadline) throw expired();
      return result;
    } catch (error) {
      if (stopsCollection(error)) throw error;
      if (clock() >= deadline) throw expired(error);
      const {status, headers, body} = githubResponse(error?.stdout);
      const detail = `${error?.stderr || ''} ${error?.message || ''} ${body}`;
      const quota = status === 429 || status === 403 && (headers['x-ratelimit-remaining'] === '0' || /rate limit|abuse detection/i.test(detail));
      log(`GitHub snapshot read ${path} failed: ${String(error?.stderr || error?.message).trim()}`);
      if (quota) {
        const exhausted = reason => Object.assign(new Error(`GitHub snapshot read ${path}: quota ${reason}`, {cause: error}), {code: 'GITHUB_QUOTA'});
        if (attempt === 1) throw exhausted('still exhausted after one retry');
        const retryAfter = headers['retry-after'];
        const afterMs = retryAfter === undefined ? NaN : /^\d+(?:\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - clock();
        const resetMs = headers['x-ratelimit-remaining'] === '0' && headers['x-ratelimit-reset'] ? Number(headers['x-ratelimit-reset']) * 1000 - clock() : NaN;
        const delay = Math.max(1000, Number.isFinite(afterMs) ? afterMs : Number.isFinite(resetMs) ? resetMs : 60000);
        if (deadline - clock() <= delay) throw exhausted('not enough time to wait for reset');
        // Why (2 Dec 2026, supervisor): two snapshots exhausted GitHub's shared read quota; wait for its reset once, and stop other reads if recovery cannot complete.
        log(`GitHub snapshot read ${path}: quota exhausted; retrying once in ${delay / 1000} s`);
        await wait(delay);
        if (clock() >= deadline) throw exhausted('reset exceeded the job clock');
        continue;
      }
      const retry = transient(error), reason = retry || `${error?.stderr || ''} ${error?.message || ''}`.match(/HTTP\s+\d{3}\b/)?.[0] || 'unreadable GitHub response';
      if (!retry || attempt === 1) throw new Error(`GitHub snapshot read ${path} failed: ${reason}`, {cause: error});
      if (deadline - clock() <= RETRY_MS) throw new Error(`GitHub snapshot read ${path}: not enough time to retry ${reason}`, {cause: error});
      // Why (2 Dec 2026, owner): 502s, TCP timeouts and truncated JSON aborted the entire hourly snapshot; repeat only that read, never the collection.
      log(`GitHub snapshot read ${path}: ${reason}; retrying once in ${RETRY_MS / 1000} s`);
      await wait(RETRY_MS);
    }
  }
}
const mins = run => Math.max(0, (Date.parse(run.updated_at) - Date.parse(run.run_started_at || run.created_at)) / 60000) || 0;
const runOf = run => ({at: run.run_started_at || run.created_at, conclusion: run.status === 'completed' ? run.conclusion : null, mins: Math.round(mins(run) * 10) / 10, url: run.html_url, event: run.event || '', branch: run.head_branch || ''});
// Why (12 Nov 2026, mac-9a: "does alertState count a red run on a PR branch?"): the runs above are every branch's, so a PR-triggered workflow's newest 14 are mostly pull_request runs. The shared failure alert (shared/job-alert.js) reads only
// runs on main that are not pull_request ones (push, schedule, dispatch on main): MAIN_RUNS of them, from the same list when it already is that, else one more call with GitHub's own filters.
export const MAIN_RUNS = 5;
export const onMain = run => run.head_branch === 'main' && run.event !== 'pull_request';

// One repo: workflow files, newest runs and weekly minutes. An inaccessible repo is {ok: false}; exhausted shared quota stops the collection.
export async function collectRepo(repo, {gh = github, workerCrons = {}, now = new Date()} = {}) {
  let info, workflows;
  try { info = await gh(`repos/${repo}`); workflows = (await gh(`repos/${repo}/actions/workflows?per_page=100`)).workflows; } catch (error) { if (stopsCollection(error)) throw error; return {repo: {name: repo, private: true, ok: false}, jobs: []}; }
  const isPrivate = Boolean(info.private), since = new Date(now.getTime() - WEEK).toISOString().slice(0, 10);
  const jobs = [];
  for (const workflow of workflows) {
    if (!/^\.github\/workflows\//.test(workflow.path)) continue;
    const file = workflow.path.split('/').pop();
    let parsed;
    try { parsed = parseWorkflow(await gh(`repos/${repo}/contents/${workflow.path}`, true)); } catch (error) { if (stopsCollection(error)) throw error; continue; }
    const week = await gh(`repos/${repo}/actions/workflows/${workflow.id}/runs?per_page=100&created=%3E%3D${since}`), weekRuns = week.workflow_runs || [];
    const recentRuns = weekRuns.length >= RUN_DOTS ? weekRuns : (await gh(`repos/${repo}/actions/workflows/${workflow.id}/runs?per_page=${RUN_DOTS}`)).workflow_runs || [];
    const mainRuns = (recentRuns.every(onMain) ? recentRuns : (await gh(`repos/${repo}/actions/workflows/${workflow.id}/runs?branch=main&exclude_pull_requests=true&per_page=${MAIN_RUNS}`)).workflow_runs || []).filter(onMain).slice(0, MAIN_RUNS);
    const total = week.total_count || weekRuns.length, wall = weekRuns.reduce((sum, run) => sum + mins(run), 0) * (weekRuns.length ? total / weekRuns.length : 0);
    const worker = repo === WORKER_REPO ? workerCrons[file] || [] : [];
    const crons = [...new Set([...parsed.crons, ...worker])];
    jobs.push({repo, file, name: parsed.name || file, about: parsed.about, crons, source: worker.length && parsed.crons.length ? 'both' : worker.length ? 'worker' : 'github', manual: parsed.manual, disabled: workflow.state !== 'active',
      ai: parsed.ai, weeklyMin: Math.round(wall), billedMin: Math.round(wall * billedWeight(parsed.runner, isPrivate)), recent: recentRuns.slice(0, RUN_DOTS).map(runOf), main: mainRuns.map(runOf)});
  }
  return {repo: {name: repo, private: isPrivate, ok: true}, jobs};
}

export async function collect({gh = github, repos = REPOS, now = new Date()} = {}) {
  let workerCrons = {};
  for (const file of WORKER_FILES) { try { workerCrons = parseWorkerCrons(await gh(`repos/${WORKER_REPO}/contents/${file}`, true)); break; } catch (error) { if (stopsCollection(error)) throw error; /* try the next path; none readable: the Worker's own starts are not listed */ } }
  const parts = [];
  for (const repo of repos) parts.push(await collectRepo(repo, {gh, workerCrons, now}));
  return {schema: 1, at: now.toISOString(), repos: parts.map(part => part.repo), jobs: parts.flatMap(part => part.jobs)};
}

/** Publishes the same collected snapshot with one transient retry; the request and response body share the publish clock. */
export async function publishSnapshot(snapshot, key, {fetcher = fetch, url = base, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), clock = Date.now, deadline = clock() + 60000, log = console.warn} = {}) {
  const body = JSON.stringify(snapshot);
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - clock();
    if (left <= 0) throw new Error('Cloudflare snapshot publish: clock expired');
    try {
      const response = await fetcher(url, {method: 'PUT', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'}, body, signal: AbortSignal.timeout(Math.min(30000, left))});
      const text = await response.text();
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), {status: response.status, text: text.slice(0, 300)});
      return {status: response.status, text};
    } catch (error) {
      const cause = error?.cause || error;
      const retry = error?.status >= 500 && error.status < 600 || ['TimeoutError', 'AbortError'].includes(error?.name) || ['ETIMEDOUT', 'ECONNRESET', 'ENETUNREACH', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(cause?.code);
      const reason = error?.status ? `HTTP ${error.status}${error.text ? ` ${error.text}` : ''}` : cause?.code || error?.name || 'no response';
      if (!retry || attempt === 1) throw new Error(`Cloudflare snapshot publish failed: ${reason}`, {cause: error});
      if (deadline - clock() <= 10000) throw new Error(`Cloudflare snapshot publish: not enough time to retry ${reason}`, {cause: error});
      // Why (2 Dec 2026, supervisor): four snapshots collected successfully but their Cloudflare connection timed out; this PUT replaces one row, so the same snapshot is safe to send once more.
      log(`Cloudflare snapshot publish: ${reason}; retrying once in 10 s`);
      await wait(10000);
    }
  }
}

async function main() {
  const key = process.env.SELFHEAL_PUBLISH_KEY, dry = process.argv.includes('--dry');
  if (!key && !dry) { console.log('::warning::SELFHEAL_PUBLISH_KEY is not set: nothing published.'); return; }
  const deadline = Date.now() + 8 * 60000;   // the workflow's existing 10 minutes also includes checkout and tree setup
  const snapshot = await collect({gh: (path, raw) => github(path, raw, {deadline})});
  const bad = snapshot.repos.filter(repo => !repo.ok).map(repo => repo.name);
  console.log(`${snapshot.jobs.length} workflows in ${snapshot.repos.length} repos${bad.length ? `; could not read: ${bad.join(', ')}` : ''}`);
  const out = process.argv.indexOf('--out');
  if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(snapshot));
  if (dry) return;
  if (bad.length === snapshot.repos.length) { console.log('::error::no repo could be read (is SCHEDULES_READ_TOKEN set?)'); process.exitCode = 1; return; }
  const response = await publishSnapshot(snapshot, key);
  console.log(`published: HTTP ${response.status} ${response.text}`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
