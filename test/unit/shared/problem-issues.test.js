// From a cause to its fix (shared/problem-issues.js): the issue found by its cause line, the version that carries the fix, quiet or back again, and the reports of a person the app missed.
// Run: tools/site-run.sh node --test test/unit/shared/problem-issues.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {chip} from '../../../admin/chip.js';
import {problemsCard} from '../../../admin/problems-card.js';
import {causeId, fixVersion, issuesOf, kept, looksOf, missed, newIssueLink, newer, refresh, stateOf, withStates} from '../../../shared/problem-issues.js';
import {causes} from '../../../shared/problem-report.js';

function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args)});
  return {db, prepare: sql => statement(sql)};
}
const kv = () => { const map = new Map(); return {get: async key => map.get(key) ?? null, put: async (key, value) => { map.set(key, value); }}; };
const put = (db, kind, install, version, at, data = {}) => db.db.prepare('INSERT INTO telemetry (at, day, install, version, platform, kind, fingerprint, summary, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(at, at.slice(0, 10), install, version, 'darwin', kind, kind, kind, JSON.stringify({install, version, at, ...data}));
const CAUSE = '0.9.86|counter-rows|state||||number-above', ID = 'counter-rows|state||||number-above';
const issue = (number, state, closed_at = null, id = ID) => ({number, state, closed_at, body: `The app noticed this.\n\nproblem-cause: ${id}\n`});

test('a cause without its version is what an issue is about, and versions compare by number', () => {
  assert.equal(causeId(CAUSE), ID);
  assert.deepEqual([newer('0.9.10', '0.9.9'), newer('0.9.9', '0.9.10'), newer('0.9.9', '0.9.9')], [true, false, false]);
});

test('the new-issue link carries only codes, counts and times, with the cause line', () => {
  const link = newIssueLink({TIMERS_REPO: 'jobadabra/jobadabra'}, CAUSE, {installs: 2, times: 4, first: '2026-12-15T10:00:00.000Z', last: '2026-12-17T18:21:00.000Z'}), body = new URL(link).searchParams.get('body');
  assert.ok(link.startsWith('https://github.com/jobadabra/jobadabra/issues/new?'));
  assert.match(body, new RegExp(`problem-cause: ${ID.replace(/[|]/g, '[|]')}$`));
  assert.match(body, /App version: 0\.9\.86\n- Installs: 2, times: 4/);
  assert.equal(newIssueLink({}, CAUSE, {}), '', 'no repo, no link');
});

test('issues are found by their cause line; the newest of a cause wins; a pull request or a body without the line is not one', () => {
  assert.deepEqual(issuesOf([issue(12, 'closed', '2026-12-10T00:00:00Z'), issue(40, 'open'), {number: 41, state: 'open', body: 'problem-cause: x', pull_request: {}}, {number: 42, state: 'open', body: 'nothing'}]),
    {[ID]: {issue: 40, open: true, closedAt: ''}});
});

test('the tick reads GitHub once, read-only, and keeps the issues; a failed read keeps what was known', async () => {
  const env = {TIMERS_REPO: 'jobadabra/jobadabra', TIMERS_GITHUB_TOKEN: 't0ken', WAITLIST: kv()}, asked = [];
  const ok = async (url, options) => { asked.push([url, options.method || 'GET']); return {ok: true, json: async () => ({items: [issue(40, 'open')]})}; };
  assert.deepEqual(await refresh(env, new Date('2026-12-22T10:00:00Z'), ok), {[ID]: {issue: 40, open: true, closedAt: ''}});
  assert.deepEqual(asked.map(([url, method]) => [url.startsWith('https://api.github.com/search/issues?q='), method]), [[true, 'GET']]);
  assert.equal(await refresh(env, new Date(), async () => ({ok: false})), null);
  assert.equal(await refresh(env, new Date(), async () => { throw new Error('offline'); }), null);
  assert.equal((await kept(env))[ID].issue, 40, 'what was known is still there');
  await refresh(env, new Date(), async () => ({ok: true, json: async () => ({items: [issue(77, 'open', null, 'another|state')]})}));
  assert.deepEqual(Object.keys(await kept(env)).sort(), ['another|state', ID].sort(), 'an issue the search no longer lists is kept');
  assert.equal(await refresh({}, new Date(), ok), null, 'no token, no request');
});

test('the state of a cause: none, open, closed, fixed and quiet, or back again', () => {
  const seen = [{version: '0.9.86', first: '2026-12-10T00:00:00Z'}, {version: '0.9.88', first: '2026-12-18T09:00:00Z'}, {version: '0.9.89', first: '2026-12-20T09:00:00Z'}], closed = {issue: 7, open: false, closedAt: '2026-12-17T12:00:00Z'};
  assert.equal(fixVersion(closed.closedAt, seen), '0.9.88');
  assert.deepEqual(stateOf({versions: ['0.9.86']}), {kind: 'none'});
  assert.deepEqual(stateOf({versions: ['0.9.86'], issue: {issue: 7, open: true}}), {kind: 'open', issue: 7});
  assert.deepEqual(stateOf({versions: ['0.9.86'], issue: closed, seen: seen.slice(0, 1)}), {kind: 'closed', issue: 7});
  assert.deepEqual(stateOf({versions: ['0.9.86'], issue: closed, seen, looks: {'0.9.86': {looks: 99, who: ['x', 'y']}, '0.9.88': {looks: 30, who: ['a', 'b', 'c']}, '0.9.89': {looks: 11, who: ['a', 'd']}}}),
    {kind: 'fixed', issue: 7, fixedIn: '0.9.88', looks: 41, installs: 4, proven: true});
  assert.equal(stateOf({versions: ['0.9.86'], issue: closed, seen, looks: {'0.9.88': {looks: 3, who: ['a']}}}).proven, false, 'too few looks to be sure');
  assert.equal(stateOf({versions: ['0.9.86'], issue: closed, seen, looks: {'0.9.88': {looks: 15, who: ['a']}, '0.9.89': {looks: 15, who: ['a']}}}).installs, 1, 'one install on two versions is one install');
  assert.equal(fixVersion(closed.closedAt, [...seen, {version: '0.9.1', first: '2026-12-19T00:00:00Z'}]), '0.9.88', 'an old build installed afresh after the close is no fix');
  assert.deepEqual(stateOf({versions: ['0.9.86', '0.9.89'], issue: closed, seen}), {kind: 'back', issue: 7, fixedIn: '0.9.88', again: '0.9.89'});
});

test('from the stored reports to the card: the state column, Open an issue without Send to AI, and the reports a person sent that the app missed', async () => {
  const db = d1(), env = {STATS: db, TIMERS_REPO: 'jobadabra/jobadabra', WAITLIST: kv()};
  put(db, 'problem', 'install-aaaa', '0.9.86', '2026-12-15T10:00:00.000Z', {signal: 'state', check: 'counter-rows', code: 'number-above', attempt: 'aaaa1111'});
  put(db, 'problem', 'install-bbbb', '0.9.89', '2026-12-21T10:00:00.000Z', {signal: 'silent', button: 'send'});
  for (const [install, n] of [['install-aaaa', 30], ['install-cccc', 11]]) put(db, 'health', install, '0.9.88', '2026-12-19T10:00:00.000Z', {checks: {'counter-rows': n}});
  put(db, 'health', 'install-aaaa', '0.9.86', '2026-12-10T10:00:00.000Z', {});
  assert.deepEqual(await looksOf(db, '2026-12-01'), {'counter-rows': {'0.9.88': {looks: 41, who: ['install-aaaa', 'install-cccc']}}});
  await env.WAITLIST.put('problem:issues', JSON.stringify({issues: {[ID]: {issue: 5102, open: false, closedAt: '2026-12-17T12:00:00Z'}}}));
  const feedback = (ref, attempt, chips) => db.db.prepare("INSERT INTO feedback (at, day, install, version, platform, text, contact, ref, about, attempt, chips) VALUES ('2026-12-21T12:00:00.000Z', '2026-12-21', 'install-dddd', '0.9.89', 'darwin', 'secret words', '', ?, 'application', ?, ?)").run(ref, attempt, chips);
  feedback('a'.repeat(16), 'aaaa1111', 'stuck');
  feedback('b'.repeat(16), 'zzzz9999', 'not-sent');
  const now = new Date('2026-12-22T10:00:00Z'), {rows, missed: gaps} = await withStates(env, db, await causes(db, '2026-12-01'), now);
  assert.deepEqual(gaps.map(item => item.ref), ['b'.repeat(16)], 'only the report whose attempt the app said nothing about');
  assert.deepEqual(await missed(db, now), gaps);
  const html = problemsCard(rows, chip, gaps);
  assert.match(html, /fixed in 0\.9\.88<\/span> <a href="https:\/\/github\.com\/jobadabra\/jobadabra\/issues\/5102">#5102<\/a><br><small class="muted">quiet since: 41 looks on 2 installs, no report<\/small>/);
  assert.match(html, /no issue yet<\/span><br><a class="btn" href="https:\/\/github\.com\/jobadabra\/jobadabra\/issues\/new\?/);
  assert.match(html, /Seen by a person, missed by us:<\/b> 1 report this week/);
  assert.doesNotMatch(html, /Send to AI|secret words|install-/);
});
