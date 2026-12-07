// /admin/operations/scheduled (and its Notify column): workflow parsing, cron words and next/previous start, areas, health, the collector on a fake GitHub, the ingest, and the page in each state.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {PAGES} from '../../../admin/admin.js';
import {HEADLINES} from '../../../admin/headlines.js';
import {collect, github, publishSnapshot} from '../../../jobs/schedules-snapshot.mjs';
import {AREAS, areaOf, billedWeight, missed, nextOf, parseWorkerCrons, parseWorkflow, prevOf, stateOf, words, whenWords} from '../../../shared/schedules-model.js';
import {clean, counts, decorate, page} from '../../../admin/schedules.js';

const now = new Date('2026-10-20T17:30:00Z');   // 19:30 in Zurich (CEST)
const WORKFLOW = `name: CI · Ops overview
# Where our engineering time goes: the merged PRs of the last 30 days.
# Hourly backup.
on:
  schedule:
    - cron: '17 * * * *'
  workflow_dispatch:
jobs:
  publish:
    runs-on: macos-14
    steps:
      - run: node tools/ai-cost-report.mjs
`;

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../../../db/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, prepare: sql => statement(sql)};
}
const env = () => ({STATS: d1(), STATS_KEY: 'k3y', STATS_SALT: 's', SELFHEAL_PUBLISH_KEY: 'pub', WAITLIST: {get: async () => null, put: async () => {}, list: async () => ({keys: []})}, ASSETS: {fetch: () => new Response('')}});
const owner = {headers: {Cookie: 'jp_stats=k3y'}};
const call = (e, path, init = {}) => worker.fetch(new Request(`https://www.jobpilotto.top${path}`, init), e, {});

const run = (at, conclusion, mins = 3, extra = {}) => ({event: 'schedule', head_branch: 'main', run_started_at: at, created_at: at, updated_at: new Date(Date.parse(at) + mins * 60000).toISOString(), status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: 'https://github.com/jobadabra/x/actions/runs/1', ...extra});
function fakeGh(repos) {
  return (path, raw) => {
    const [, repo, rest] = path.match(/^repos\/([^/]+\/[^/?]+)(?:\/(.*))?$/) || [];
    const data = repos[repo]; if (!data) throw new Error('404');
    if (!rest) return {private: data.private};
    if (rest.startsWith('actions/workflows?')) return {workflows: data.files.map((file, i) => ({id: i + 1, path: `.github/workflows/${file.name}`, state: file.state || 'active'}))};
    if (rest.startsWith('contents/')) return raw ? data.files.find(file => rest.endsWith(file.name)).text : data.code?.[rest.replace('contents/', '')];
    const id = Number(rest.match(/workflows\/(\d+)\/runs/)[1]), runs = data.files[id - 1].runs, mainOnly = /branch=main/.test(rest) && /exclude_pull_requests=true/.test(rest);   // GitHub's own filters: the main branch, no pull_request runs
    const list = mainOnly ? runs.filter(item => item.head_branch === 'main' && item.event !== 'pull_request') : runs;
    return {total_count: list.length, workflow_runs: list};
  };
}
const files = [
  {name: 'ops-overview.yml', text: WORKFLOW, runs: Array.from({length: 20}, (_, i) => run(new Date(now - (i + 1) * 3600000).toISOString(), i === 0 ? 'failure' : 'success'))},
  {name: 'manual.yml', text: 'name: Manual\non:\n  workflow_dispatch:\njobs:\n  a:\n    runs-on: ubuntu-24.04\n', runs: []},
  {name: 'old.yml', state: 'disabled_manually', text: "name: Old\non:\n  schedule:\n    - cron: '0 5 * * *'\njobs:\n  a:\n    runs-on: ubuntu-24.04\n", runs: []}];
const SCHEDULER = `  if (cron === '40 */3 * * *') return [{workflow: 'ops-overview.yml', inputs: {}}];\n`;
const gh = fakeGh({'jobadabra/jobadabra': {private: false, files: [files[0]], code: {'app-core/src/scheduler.js': SCHEDULER}}, 'jobadabra/jobadabra-web': {private: true, files}});
gh.raw = true;
const realGh = (path, raw) => (path.endsWith('app-core/src/scheduler.js') ? SCHEDULER : gh(path, raw));

const githubReply = (status, headers, body) => [`HTTP/2.0 ${status}`, ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`), '', body].join('\r\n');
const quotaError = (headers = {}, status = 403, message = 'API rate limit exceeded') => Object.assign(new Error(`gh: ${message} (HTTP ${status})`), {stdout: githubReply(status, headers, JSON.stringify({message})), stderr: `gh: ${message} (HTTP ${status})`});

test('GitHub quota waits for its primary reset then returns the same raw workflow', async () => {
  let time = Date.parse('2026-11-14T00:00:00Z');
  const start = time, calls = [], waits = [];
  const result = await github('repos/example/repo/contents/.github/workflows/hourly.yml', true, {
    clock: () => time, deadline: time + 120000, log: () => {}, wait: async ms => { waits.push(ms); time += ms; },
    run: (command, args) => {
      calls.push({command, args});
      if (calls.length === 1) throw quotaError({'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': (start + 20000) / 1000});
      return githubReply(200, {'Content-Type': 'text/plain'}, WORKFLOW);
    },
  });
  assert.equal(result, WORKFLOW);
  assert.deepEqual(waits, [20000]);
  assert.deepEqual(calls[1], calls[0]);
  assert.ok(calls[0].args.includes('--include'));
  assert.ok(calls[0].args.includes('Accept: application/vnd.github.raw'));
});

test('GitHub secondary quota honors Retry-After seconds or a date before parsing JSON', async () => {
  for (const retryAfter of ['3', 'Sat, 14 Nov 2026 00:00:03 GMT']) {
    let time = Date.parse('2026-11-14T00:00:00Z'), calls = 0;
    const waits = [];
    const result = await github('repos/example/repo', false, {
      clock: () => time, deadline: time + 120000, log: () => {}, wait: async ms => { waits.push(ms); time += ms; },
      run: () => {
        if (++calls === 1) throw quotaError({'Retry-After': retryAfter}, 429, 'You have exceeded a secondary rate limit');
        return githubReply(200, {}, '{"private":true}');
      },
    });
    assert.deepEqual(result, {private: true});
    assert.deepEqual(waits, [3000]);
    assert.equal(calls, 2);
  }
});

test('quota recovery stops after one wait, while ordinary permission refusals never wait', async () => {
  for (const [error, expectedCalls, expectedWaits] of [[quotaError(), 2, [60000]], [quotaError({}, 403, 'Resource not accessible by integration'), 1, []]]) {
    let calls = 0;
    const waits = [];
    await assert.rejects(github('repos/example/repo', false, {
      clock: () => 0, deadline: 120000, log: () => {}, wait: async ms => waits.push(ms), run: () => { calls++; throw error; },
    }), /GitHub snapshot read/);
    assert.equal(calls, expectedCalls);
    assert.deepEqual(waits, expectedWaits);
  }
});

test('a quota reset outside the remaining clock fails without another request or wait', async () => {
  let calls = 0;
  await assert.rejects(github('repos/example/repo', false, {
    clock: () => 0, deadline: 20000, log: () => {}, wait: async () => assert.fail('reset cannot fit'),
    run: () => { calls++; throw quotaError({'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '30'}); },
  }), error => error.code === 'GITHUB_QUOTA' && /not enough time/.test(error.message));
  assert.equal(calls, 1);
});

test('exhausted quota stops collection at worker, repo or workflow-file reads', async () => {
  for (const boundary of ['worker', 'repo', 'workflow']) {
    const calls = [];
    const exhausted = Object.assign(new Error('GitHub snapshot quota exhausted'), {code: 'GITHUB_QUOTA'});
    const reader = async (path, raw) => {
      calls.push(path);
      if (boundary === 'worker' || boundary === 'repo' && path === 'repos/jobadabra/jobadabra-web' || boundary === 'workflow' && path.endsWith('ops-overview.yml')) throw exhausted;
      return realGh(path, raw);
    };
    await assert.rejects(collect({gh: reader, repos: ['jobadabra/jobadabra-web', 'jobadabra/gone'], now}), error => error === exhausted);
    assert.equal(calls.filter(path => path.includes('jobadabra/gone')).length, 0);
    assert.equal(calls.at(-1), boundary === 'worker' ? 'repos/jobadabra/jobadabra/contents/app-core/src/scheduler.js' : boundary === 'repo' ? 'repos/jobadabra/jobadabra-web' : 'repos/jobadabra/jobadabra-web/contents/.github/workflows/ops-overview.yml');
  }
});

test('the GitHub reader retries the logged 502, transport timeout and truncated JSON once', async () => {
  for (const failure of ['gh: Server Error (HTTP 502)', 'read: connection timed out', 'dial tcp 192.0.2.1:443: i/o timeout', 'unexpected EOF', 'Client.Timeout exceeded while awaiting headers', 'network is unreachable', 'Temporary failure in name resolution', 'connection refused', 'unexpected end of JSON input', null]) {
    const calls = [], waits = [];
    const result = await github('repos/o/r/actions/workflows/7/runs', false, {
      deadline: 60000, clock: () => 0, wait: async ms => waits.push(ms), log: () => {},
      run: (command, args, options) => {
        calls.push({command, args, timeout: options.timeout});
        if (calls.length === 1) {
          if (failure === null) return '{"workflow_runs":[';
          throw Object.assign(new Error('gh failed'), {stderr: failure});
        }
        return '{"workflow_runs":[]}';
      },
    });
    assert.deepEqual(result, {workflow_runs: []});
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], calls[0], 'retry the same request and keep its timeout');
    assert.deepEqual(waits, [10000]);
  }
});

test('a second GitHub failure stays red; permission errors do not retry', async () => {
  for (const [status, expected] of [[503, 2], [401, 1], [403, 1], [404, 1]]) {
    let calls = 0;
    const waits = [];
    await assert.rejects(github('repos/o/r', true, {
      deadline: 60000, clock: () => 0, wait: async ms => waits.push(ms), log: () => {},
      run: () => { calls++; throw Object.assign(new Error('gh failed'), {stderr: `gh: HTTP ${status}: refused`}); },
    }), new RegExp(`GitHub snapshot read.*HTTP ${status}`));
    assert.equal(calls, expected);
    assert.equal(waits.length, expected - 1);
  }
});

test('a caught GitHub read failure still leaves its diagnostic in the job log', async () => {
  const logs = [], stderr = 'gh: HTTP 404: workflow file was deleted';
  await assert.rejects(github('repos/o/r/contents/.github/workflows/old.yml', true, {
    deadline: 60000, clock: () => 0, log: line => logs.push(line),
    run: () => { throw Object.assign(new Error('gh failed'), {stderr}); },
  }), /HTTP 404/);
  assert.ok(logs.some(line => line.includes(stderr) && line.includes('old.yml')));
});

test('a raw workflow read preserves its Accept header and YAML after a retry', async () => {
  let calls = 0;
  const text = await github('repos/o/r/contents/.github/workflows/example.yml', true, {
    deadline: 60000, clock: () => 0, wait: async () => {}, log: () => {},
    run: (command, args) => {
      assert.equal(command, 'gh');
      assert.deepEqual(args.slice(-2), ['-H', 'Accept: application/vnd.github.raw']);
      if (++calls === 1) throw Object.assign(new Error('gh failed'), {stderr: 'HTTP 503'});
      return WORKFLOW;
    },
  });
  assert.equal(text, WORKFLOW);
  assert.equal(calls, 2);
});

test('the GitHub read and its retry share the remaining job clock', async () => {
  let clock = 0, calls = 0;
  await assert.rejects(github('repos/o/r', false, {
    deadline: 12000, clock: () => clock, wait: async () => assert.fail('the retry does not fit'), log: () => {},
    run: (_command, _args, options) => {
      calls++;
      assert.equal(options.timeout, 12000);
      clock = 6000;
      throw Object.assign(new Error('gh failed'), {stderr: 'gh: Server Error (HTTP 502)'});
    },
  }), /GitHub snapshot read.*not enough time.*HTTP 502/);
  assert.equal(calls, 1);
});

test('an expired collection clock never returns a partial snapshot from any catch boundary', async () => {
  for (const boundary of ['worker', 'repo', 'workflow']) for (const mode of ['expired', 'timeout', 'late reply']) {
    let time = mode === 'expired' ? 10 : 0;
    const calls = [];
    const reader = async (path, raw) => {
      calls.push(path);
      const target = boundary === 'worker' ? path.endsWith('app-core/src/scheduler.js') : boundary === 'repo' ? path === 'repos/jobadabra/jobadabra-web' : path.endsWith('ops-overview.yml');
      if (!target) return realGh(path, raw);
      return github(path, raw, {clock: () => time, deadline: 10, log: () => {}, run: () => {
        time = 10;
        if (mode === 'timeout') throw Object.assign(new Error('gh read timed out'), {code: 'ETIMEDOUT'});
        return githubReply(200, {}, raw ? WORKFLOW : '{"private":true}');
      }});
    };
    await assert.rejects(collect({gh: reader, repos: ['jobadabra/jobadabra-web', 'jobadabra/gone'], now}), error => error.code === 'GITHUB_CLOCK' && /clock expired/.test(error.message));
    assert.equal(calls.filter(path => path.includes('jobadabra/gone')).length, 0);
    assert.equal(calls.at(-1), boundary === 'worker' ? 'repos/jobadabra/jobadabra/contents/app-core/src/scheduler.js' : boundary === 'repo' ? 'repos/jobadabra/jobadabra-web' : 'repos/jobadabra/jobadabra-web/contents/.github/workflows/ops-overview.yml');
  }
});

test('snapshot publish recovers the logged Cloudflare connect timeout with the same PUT', async () => {
  const calls = [], waits = [], snapshot = {schema: 1, at: now.toISOString(), jobs: []};
  const result = await publishSnapshot(snapshot, 'test-publish-key', {
    url: 'https://example.test/ops/data', deadline: 60000, clock: () => 0, wait: async ms => waits.push(ms), log: () => {},
    fetcher: async (url, init) => {
      calls.push({url, method: init.method, body: init.body, authorization: init.headers.Authorization});
      assert.ok(init.signal instanceof AbortSignal);
      if (calls.length === 1) throw new TypeError('fetch failed', {cause: Object.assign(new Error('connect ETIMEDOUT'), {code: 'ETIMEDOUT'})});
      return new Response('stored');
    },
  });
  assert.deepEqual(result, {status: 200, text: 'stored'});
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [10000]);
});

test('publish retries a 503 once, but a second failure and auth refusal stay red', async () => {
  for (const statuses of [[503, 200], [503, 503], [401], [403], [400]]) {
    let calls = 0;
    const waits = [], send = () => publishSnapshot({jobs: []}, 'test-publish-key', {
      deadline: 60000, clock: () => 0, wait: async ms => waits.push(ms), log: () => {},
      fetcher: async () => new Response('reply', {status: statuses[calls++]}),
    });
    if (statuses.at(-1) === 200) assert.equal((await send()).status, 200);
    else await assert.rejects(send(), new RegExp(`Cloudflare snapshot publish.*HTTP ${statuses.at(-1)}`));
    assert.equal(calls, statuses.length);
    assert.equal(waits.length, statuses.length - 1);
  }
});

test('a publish whose response body times out is retried before being acknowledged', async () => {
  let calls = 0;
  const result = await publishSnapshot({jobs: []}, 'test-publish-key', {
    deadline: 60000, clock: () => 0, wait: async () => {}, log: () => {},
    fetcher: async () => ++calls === 1
      ? new Response(new ReadableStream({start: controller => controller.error(new DOMException('body read aborted', 'AbortError'))}))
      : new Response('stored'),
  });
  assert.deepEqual(result, {status: 200, text: 'stored'});
  assert.equal(calls, 2);
});

test('a rejected publish retains the Worker explanation within a bounded named failure', async () => {
  for (const body of ['bad schedules payload', 'x'.repeat(500)]) {
    let calls = 0;
    await assert.rejects(publishSnapshot({jobs: []}, 'test-publish-key', {
      fetcher: async () => { calls++; return new Response(body, {status: 400}); },
    }), error => error.message === `Cloudflare snapshot publish failed: HTTP 400 ${body.slice(0, 300)}`);
    assert.equal(calls, 1);
  }
});

test('publish does not wait or send again when the recovery cannot fit its clock', async () => {
  let clock = 0, calls = 0;
  await assert.rejects(publishSnapshot({jobs: []}, 'test-publish-key', {
    deadline: 5000, clock: () => clock, wait: async () => assert.fail('no remaining time'), log: () => {},
    fetcher: async () => {
      calls++; clock = 3000;
      throw new TypeError('fetch failed', {cause: Object.assign(new Error('connect timeout'), {code: 'UND_ERR_CONNECT_TIMEOUT'})});
    },
  }), /Cloudflare snapshot publish.*not enough time/);
  assert.equal(calls, 1);
});

test('a workflow file gives its name, first comment, crons, hand-run flag, runner and AI use', () => {
  const parsed = parseWorkflow(WORKFLOW);
  assert.deepEqual([parsed.name, parsed.crons, parsed.manual, parsed.runner, parsed.ai], ['CI · Ops overview', ['17 * * * *'], true, 'macos-14', true]);
  assert.equal(parsed.about, 'Where our engineering time goes: the merged PRs of the last 30 days. Hourly backup.');
  assert.equal(parseWorkflow('name: x\non:\n  workflow_dispatch:\n').crons.length, 0);
  assert.deepEqual(parseWorkerCrons(SCHEDULER), {'ops-overview.yml': ['40 */3 * * *']});
  assert.deepEqual([billedWeight('macos-14', true), billedWeight('windows-2022', true), billedWeight('ubuntu-24.04', true), billedWeight('macos-14', false)], [10, 2, 1, 0]);
});

test('a cron is said in words and its next and previous start are found, in Zurich time', () => {
  assert.equal(words('30 2 * * *', now), 'Daily 04:30');   // summer time: UTC+2
  assert.equal(words('17 * * * *', now), 'Hourly at :17');
  assert.equal(words('40 */3 * * *', now), 'Every 3 h at :40');
  assert.equal(words('*/30 * * * *', now), 'Every 30 min');
  assert.equal(words('0 2 * * 1', now), 'Weekly Mon 04:00');
  assert.equal(words('41 5 1 * *', now), 'Monthly on day 1 07:41');
  assert.equal(words('0 5 1 */2 *', now), '0 5 1 */2 *', 'a shape it cannot say keeps the cron text');
  assert.equal(nextOf(['17 * * * *'], now).toISOString(), '2026-10-20T18:17:00.000Z');
  assert.equal(prevOf(['17 * * * *'], now).toISOString(), '2026-10-20T17:17:00.000Z');
  assert.equal(nextOf(['30 2 * * *'], now).toISOString(), '2026-10-21T02:30:00.000Z');
  assert.equal(nextOf(['0 2 * * 1'], now).toISOString(), '2026-10-26T02:00:00.000Z');
  assert.equal(whenWords(new Date('2026-10-21T02:30:00Z'), now), 'tomorrow 04:30');
});

test('areas, state and missed runs', () => {
  assert.deepEqual(['ui-findings.yml', 'sentry-fix.yml', 'record-sites.yml'].map(areaOf), ['testing', 'testing', 'testing']);
  assert.deepEqual(['central-scout.yml', 'random-draw.yml', 'daily-digest.yml'].map(areaOf), ['search', 'search', 'search']);
  assert.equal(areaOf('scout-canary.yml'), 'testing', 'the scout canary is a test (owner, 1 Nov 2026)');
  assert.equal(areaOf('desktop.yml'), 'testing');
  assert.equal(areaOf('ops-overview.yml'), 'other');
  const ok = {crons: ['17 * * * *'], recent: [{at: '2026-10-20T17:18:00Z', conclusion: 'success'}]};
  assert.deepEqual([stateOf(ok), missed(ok, now)], ['green', false]);
  assert.equal(stateOf({recent: [{conclusion: null}, {conclusion: 'failure'}]}), 'red', 'a run still going is skipped');
  assert.equal(stateOf({disabled: true, recent: []}), 'off');
  assert.equal(stateOf({recent: []}), 'none');
  assert.equal(missed({crons: ['17 * * * *'], recent: [{at: '2026-10-20T15:18:00Z', conclusion: 'success'}]}, new Date('2026-10-20T17:50:00Z')), true, 'the 17:17 start never came');
  assert.equal(missed({crons: ['17 * * * *'], recent: [{at: '2026-10-20T15:18:00Z', conclusion: 'success'}]}, new Date('2026-10-20T17:20:00Z')), false, 'only 3 minutes late is on time');
  assert.equal(missed({crons: [], recent: []}, now), false, 'a hand-only job cannot miss');
  assert.equal(missed({crons: ['17 * * * *'], recent: []}, now), false, 'a job that never ran is "no run yet", not a miss');
});

test('the collector reads each repo, merges the Worker cron, weighs minutes, and survives a repo it cannot read', async () => {
  const snapshot = await collect({gh: async (path, raw) => realGh(path, raw), repos: ['jobadabra/jobadabra', 'jobadabra/jobadabra-web', 'jobadabra/gone'], now});
  assert.deepEqual(snapshot.repos.map(repo => [repo.name, repo.ok, repo.private]), [['jobadabra/jobadabra', true, false], ['jobadabra/jobadabra-web', true, true], ['jobadabra/gone', false, true]]);
  const pub = snapshot.jobs.find(job => job.repo === 'jobadabra/jobadabra'), site = snapshot.jobs.find(job => job.repo === 'jobadabra/jobadabra-web' && job.file === 'ops-overview.yml');
  assert.deepEqual([pub.source, pub.crons, pub.billedMin, pub.weeklyMin], ['both', ['17 * * * *', '40 */3 * * *'], 0, 60], 'a public repo is free');
  assert.deepEqual([site.source, site.billedMin, site.recent.length, site.recent[0].conclusion, site.ai], ['github', 600, 14, 'failure', true], 'macOS in a private repo counts x10');
  assert.equal(snapshot.jobs.find(job => job.file === 'old.yml').disabled, true);
});

test('the ingest needs the key, cuts unknown fields and keeps one row; the page needs the owner login', async () => {
  const e = env(), snapshot = await collect({gh: realGh, repos: ['jobadabra/jobadabra-web'], now});
  const put = (body, key = 'pub') => call(e, '/ops/data?kind=schedules', {method: 'PUT', headers: {Authorization: `Bearer ${key}`}, body: JSON.stringify(body)});
  assert.equal((await put(snapshot, 'wrong')).status, 404);
  assert.equal((await put({jobs: 'x'})).status, 400);
  assert.equal((await put({...snapshot, jobs: [{...snapshot.jobs[0], evil: '<script>', recent: []}]})).status, 200);
  assert.equal((await put(snapshot)).status, 200);
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM schedules_snapshot').get().n, 1);
  assert.equal(clean({...snapshot, jobs: [{...snapshot.jobs[0], evil: 1}]}).jobs[0].evil, undefined);
  assert.equal((await call(e, '/admin/operations/scheduled')).status, 404, 'no login, no page');
  const res = await call(e, '/admin/operations/scheduled', owner), html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Ops overview/);
  assert.match(html, /Scheduled jobs/);
  const filtered = await (await call(e, '/admin/operations/scheduled?state=off', owner)).text();
  assert.ok(!/CI · Ops overview/.test(filtered.split('Run by hand only')[0].split('<table>')[1] || ''), 'the state filter hides green jobs');
});

test('the page in each state: no data, grouped by area with counts, escaped text', async () => {
  assert.match(page(null, {now}), /No data yet/);
  const snapshot = await collect({gh: realGh, repos: ['jobadabra/jobadabra-web'], now});
  snapshot.jobs[0].about = '<img src=x onerror=1>';
  const html = page(snapshot, {now});
  assert.ok(!html.includes('<img src=x'), 'job text is escaped');
  for (const area of AREAS) assert.ok(html.includes(area.label.replace('&', '&amp;')), `${area.label} has a tile`);
  const c = counts(decorate(snapshot, now).filter(job => job.crons.length));
  assert.deepEqual([c.all, c.red], [2, 1], 'one scheduled job is red (the disabled one is not), the hand-only job is listed apart');
  assert.match(html, /Run by hand only \(1\)/);
  assert.match(html, /missed a run|green|red/);
});

test('Scheduled is a page of the Operations section, and the old addresses (Schedules, Testing → Scheduled) still answer', async () => {
  const entry = PAGES.find(item => item.path === '/admin/operations/scheduled');
  assert.equal(entry.group, 'Operations');
  assert.deepEqual(PAGES.filter(item => item.group === 'Testing' && item.name === 'Scheduled'), [], 'the Testing tab of the same page went (5 Nov 2026)');
  assert.equal(typeof HEADLINES['/admin/operations/scheduled'], 'function');
  assert.ok(entry.old.length >= 4, 'the Schedules and the Testing → Scheduled addresses are kept as old ones');   // they are named only in the page's own entry (test/unit/website/form-pages.test.js)
  for (const old of entry.old) {
    const moved = await call(env(), `${old}?state=red`, owner);
    assert.deepEqual([moved.status, moved.headers.get('Location')], [301, '/admin/operations/scheduled?state=red'], old);
  }
});

test('the Area filter narrows the page; Testing shows its start-time graph; the Notify column carries the job\'s alert switch', async () => {
  const snapshot = {at: '2026-10-20T17:00:00Z', repos: [], jobs: [
    {repo: 'jobadabra/jobadabra', file: 'e2e.yml', name: 'CI · E2E', about: '', crons: ['0 2 * * *'], recent: []},
    {repo: 'jobadabra/jobadabra', file: 'product-brain.yml', name: 'Product brain', about: '', crons: ['0 6 * * *'], recent: []},
    {repo: 'jobadabra/jobadabra-web', file: 'ops-overview.yml', name: 'CI · Ops overview', about: '', crons: ['17 * * * *'], recent: []}]};
  const all = page(snapshot, {now}), search = page(snapshot, {area: 'search', now}), testing = page(snapshot, {area: 'testing', now});
  assert.ok(all.includes('CI · E2E') && all.includes('Product brain') && all.includes('CI · Ops overview') && all.includes('aria-label="Area"') && all.includes('<h1>⏰ Scheduled</h1>'));
  assert.ok(search.includes('Product brain') && !search.includes('CI · E2E'), 'the Area filter narrows the page');
  assert.ok(testing.includes('CI · E2E') && !testing.includes('Product brain'));
  assert.ok(testing.length > search.length && /<th>Notify<\/th>/.test(all));
  assert.match(all, /aria-label="Main went red[^"]*: on"/, 'e2e.yml carries the main-red switch, on by default');
  assert.doesNotMatch(all, /sends nothing/, 'no job is silent any more: a job with no alert of its own carries the shared failure switch (shared/job-alert.js)');
  assert.match(all, /aria-label="Failure alert for [^"]*: on"/, 'a job with no alert of its own carries the shared failure switch, on by default');
  const owned = page(snapshot, {now, notify: {settings: new Map([['main-red', {enabled: 0}]]), canEdit: true, back: '/admin/operations/scheduled'}});
  assert.match(owned, /name="action" value="toggle"[^>]*><input type="hidden" name="event" value="main-red"><input type="hidden" name="on" value="1"/, 'off is shown, and its button turns it on');
  assert.ok(!/<form[^>]*>[^]*value="main-red"/.test(all.split('Run by hand only')[0]), 'a read-only viewer gets no form');
  const e = env();
  e.STATS.db.prepare('INSERT INTO schedules_snapshot (id, at, body) VALUES (1, ?, ?)').run(snapshot.at, JSON.stringify(snapshot));
  const res = await call(e, '/admin/operations/scheduled?area=testing', owner), html = await res.text();
  assert.equal(res.status, 200);
  assert.ok(html.includes('CI · E2E') && !html.includes('Product brain') && html.includes('action="/admin/operations/notifications"'), 'the owner gets switches');
});

test('Billed min / week is a lower bound, with the repo named, when a private repo was not read (1 Nov 2026: a confident 0 while jobadabra-lab was unreadable)', () => {
  const job = {repo: 'jobadabra/jobadabra-web', file: 'scout-canary.yml', name: 'Scout canary', about: '', crons: ['15 */6 * * *'], billedMin: 90, recent: []};
  const tileOf = html => html.match(/<section class="card tile ([^"]*)"><span class="muted">Billed min \/ week<\/span><b>([^<]*)<\/b><span class="muted">([^<]*)<\/span>/).slice(1);
  const read = [{name: 'jobadabra/jobadabra', private: false, ok: true}, {name: 'jobadabra/jobadabra-lab', private: true, ok: true}];
  assert.deepEqual(tileOf(page({at: '2026-10-20T17:00:00Z', repos: read, jobs: [job]}, {now})), ['', '90', 'Mac ×10, Windows ×2; public repos are free'], 'every repo read: the plain number');
  // Through clean(), as the ingest stores it: the collector sends an unread repo as {private: true, ok: false}.
  const unread = clean({at: '2026-10-20T17:00:00Z', repos: [read[0], {name: 'jobadabra/jobadabra-lab', private: true, ok: false}], jobs: [job]});
  assert.deepEqual(tileOf(page(unread, {now})), ['warn', '≥ 90', 'jobadabra-lab not read: its minutes are missing']);
  const two = clean({at: '2026-10-20T17:00:00Z', repos: [{name: 'jobadabra/a', private: true, ok: false}, {name: 'jobadabra/b', private: true, ok: false}], jobs: [job]});
  assert.equal(tileOf(page(two, {now}))[2], 'a, b not read: their minutes are missing');
  const publicUnread = {at: '2026-10-20T17:00:00Z', repos: [{name: 'jobadabra/jobadabra', private: false, ok: false}], jobs: [job]};
  assert.equal(tileOf(page(publicUnread, {now}))[1], '90', 'an unread public repo bills 0 anyway: the number stays');
});

test('the collector keeps a main-only run list per job, so a PR-triggered workflow\'s red pull_request runs are not its state (shared/job-alert.js alertState)', async () => {
  const prs = Array.from({length: 16}, (_, i) => run(new Date(now - (i + 1) * 600000).toISOString(), 'failure', 3, {event: 'pull_request', head_branch: 'hi-hosted-pip'}));
  const mains = [run(new Date(now - 20 * 3600000).toISOString(), 'success'), run(new Date(now - 21 * 3600000).toISOString(), 'failure', 3, {event: 'push'})];
  const pr = {name: 'pr-triggered.yml', text: 'name: PR triggered\non:\n  pull_request:\njobs:\n  a:\n    runs-on: ubuntu-24.04\n', runs: [...prs, ...mains]};
  const snapshot = await collect({gh: fakeGh({'jobadabra/jobadabra-web': {private: true, files: [pr, files[0]]}}), repos: ['jobadabra/jobadabra-web'], now});
  const mixed = snapshot.jobs.find(job => job.file === 'pr-triggered.yml'), plain = snapshot.jobs.find(job => job.file === 'ops-overview.yml');
  assert.ok(mixed.recent.every(item => item.event === 'pull_request') && mixed.recent.length === 14, 'positive control: the newest 14 runs are all PR runs');
  assert.deepEqual(mixed.main.map(item => [item.event, item.branch, item.conclusion]), [['schedule', 'main', 'success'], ['push', 'main', 'failure']], 'main-only, newest first, no PR run');
  assert.ok(plain.main.length > 0 && plain.main.every(item => item.branch === 'main'), 'a workflow whose runs are all on main keeps them as they are');
  assert.deepEqual(clean(snapshot).jobs.find(job => job.file === 'pr-triggered.yml').main.map(item => item.conclusion), ['success', 'failure'], 'the upload keeps the main list');
});
