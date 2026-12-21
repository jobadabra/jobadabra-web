// The container's POST /run body (hosted/ready-fill/run-request.mjs, used by main.mjs): the task the Worker names reaches runNight, a body without one is the fill it always was, and nothing but a known task starts a browser.
// Cloud runner 2/4 (8 Nov 2026). The real /run is proved in the built image by hosted/ready-fill/image-check.mjs; this loads the parser without Playwright.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const {parseRun} = await import(new URL('../../hosted/ready-fill/run-request.mjs', import.meta.url));
const TASKS = ['fill', 'readiness'];

test('a body without a task is a fill night, as every night before the cloud runner', () => {
  assert.deepEqual(parseRun({site: 'https://x', token: 't'}, TASKS), {site: 'https://x', token: 't', task: 'fill', hold: false});
  assert.deepEqual(parseRun({}, TASKS), {site: '', token: '', task: 'fill', hold: false});
  for (const [hold, is] of [[true, true], ['true', false], [1, false]]) assert.equal(parseRun({hold}, TASKS).hold, is, 'a form is held only when the site says so');
});

test('readiness and fill pass; auto, a typo and a non-string are refused before anything opens', () => {
  assert.equal(parseRun({site: 's', token: 't', task: 'readiness'}, TASKS).task, 'readiness');
  assert.equal(parseRun({task: 'fill'}, TASKS).task, 'fill');
  for (const task of ['auto', 'Fill', 'read', '', null, 7, ['fill'], {}]) assert.match(parseRun({task}, TASKS).error, /^unknown night task/, JSON.stringify(task));
  assert.ok(parseRun({task: 'x'.repeat(500)}, TASKS).error.length < 60, 'a long word is cut');
});

test('main.mjs answers 400 for a refused task and hands the task to runNight', () => {
  // Why (8 Nov 2026, cloud runner 2/4): the parser is proved above, so this keeps main.mjs from dropping its result (the task was ignored before: a readiness night would have filled).
  const main = readFileSync(new URL('../../hosted/ready-fill/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /parseRun\(given, TASKS\)/);
  assert.match(main, /if \(run\.error\) return json\(response, 400/);
  assert.match(main, /runNight\(\{chromium, site: run\.site, token, task: run\.task,/);
});

test('the browser flags the image check needs come from an env only it sets: the image bakes none in', () => {
  // Why (9 Nov 2026, cloud runner 2/4): the check serves its read page over https with its own certificate (trusted since 17 Dec 2026 through NODE_EXTRA_CA_CERTS, not browser flags); NIGHT_BROWSER_ARGS stays a check-only door a deployed container must never carry.
  // Since the egress floor (16 Dec 2026): the floor's own flags come first (its proxy and --ignore-certificate-errors-spki-list, trusting its own ephemeral CA only, never every certificate).
  const main = readFileSync(new URL('../../hosted/ready-fill/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /egress: floor, extraArgs: \[\.\.\.floor\.args, \.\.\.\(process\.env\.NIGHT_BROWSER_ARGS \|\| ''\)/);
  assert.doesNotMatch(readFileSync(new URL('../../hosted/ready-fill/egress-floor.mjs', import.meta.url), 'utf8'), /--ignore-certificate-errors[^-]/, 'the floor never trusts every certificate');
  assert.doesNotMatch(readFileSync(new URL('../../hosted/ready-fill/Dockerfile', import.meta.url), 'utf8'), /NIGHT_BROWSER_ARGS|ignore-certificate-errors/);
  assert.doesNotMatch(readFileSync(new URL('../../workers/ready-runner/wrangler.jsonc', import.meta.url), 'utf8'), /NIGHT_BROWSER_ARGS|ignore-certificate-errors/);
});

test('the image check makes the floor trust its own read page, and never tells the browser to accept every certificate', () => {
  // Guard: release — without it the runner's release smoke ends "readiness:unreadable" and no image ships (17 Dec 2026: the floor checks upstream certificates itself since web#758,
  // so the check's self-signed page must be trusted by the container's Node; a browser told to ignore certificates would hide what production does).
  const check = readFileSync(new URL('../../hosted/ready-fill/image-check.mjs', import.meta.url), 'utf8');
  assert.match(check, /'-v', `\$\{certFile\}:\/check\/page-cert\.pem:ro`, '-e', 'NODE_EXTRA_CA_CERTS=\/check\/page-cert\.pem'/);
  assert.doesNotMatch(check, /'-e', 'NIGHT_BROWSER_ARGS=/);
});

test('a second /run while the floor starts is refused: the run is claimed before the floor\'s start is awaited (no two floors, none leaked)', () => {
  // Why (review on #758): the busy check ran before `await startFloor`, so two /run calls could both pass it and start two floors, one never closed.
  const main = readFileSync(new URL('../../hosted/ready-fill/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /\['running', 'starting'\]\.includes\(status\.state\)\) return json\(response, 409/);
  assert.match(main, /status = \{state: 'starting'[^\n]*\n\s*try \{ floor = await startFloor/, 'the claim comes right before the await');
  assert.match(main, /catch \(error\) \{ status = \{state: 'idle'/, 'a floor that did not start releases the claim');
});

test('the night\'s status reports the floor\'s numbers on both ends, held or failed, as a copy: cross-host submits (destination hosts only) and unopened permits', async () => {
  // Why (16 Dec 2026, coordinator; review on #758): a form posting to another host than its page is refused; the night says so under its own reason, so the first real case shows in the numbers.
  const {floorReport} = await import('../../hosted/ready-fill/egress-floor.mjs');
  const stats = {refused: 3, passed: 9, once: 1, unopened: 1, crossHost: {count: 2, hosts: ['api.ats.example']}};
  const report = floorReport(stats);
  assert.deepEqual(report, {refused: 3, passed: 9, once: 1, unopened: 1, crossHost: {count: 2, hosts: ['api.ats.example']}});
  stats.crossHost.hosts.push('later.example');
  assert.deepEqual(report.crossHost.hosts, ['api.ats.example'], 'a copy, never the live array');
  assert.deepEqual(floorReport(undefined), {refused: 0, passed: 0, once: 0, unopened: 0, crossHost: {count: 0, hosts: []}});
  const {withFloor} = await import('../../hosted/ready-fill/egress-floor.mjs');
  const running = {state: 'running', task: 'auto', jobs: 2, filled: 1};
  assert.deepEqual(withFloor(running, stats, {state: 'held'}), {...running, state: 'held', floor: floorReport(stats)}, 'a held night carries the numbers');
  assert.deepEqual(withFloor(running, stats, {state: 'failed', error: 'boom'}), {...running, state: 'failed', error: 'boom', floor: floorReport(stats)}, 'a failed night too');
  assert.equal('refused' in withFloor(running, stats, {state: 'held'}), false, 'no stale top-level count beside status.floor');
  const main = readFileSync(new URL('../../hosted/ready-fill/main.mjs', import.meta.url), 'utf8');
  assert.equal(main.match(/status = withFloor\(status, floor\?\.stats, \{state: '(held|failed)'/g)?.length, 2, 'both ends of a night go through withFloor');
  assert.doesNotMatch(main, /refused: 0/, 'the night starts with no top-level refused count');
});
