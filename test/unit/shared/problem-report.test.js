// Problems the app notices by itself (shared/problem-report.js): only fixed words, whole numbers and random ids are kept, and /admin/growth/app shows one row per cause.
// Reports go in through the real Worker route. Run: tools/site-run.sh node --test test/unit/shared/problem-report.test.js
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../../../workers/www/index.js';
import {chip} from '../../../admin/chip.js';
import {problemsCard} from '../../../admin/problems-card.js';
import {BUTTONS, CHECKS, SIGNALS, causes, clean, titleOf, whereOf} from '../../../shared/problem-report.js';

function d1() {
  const db = new DatabaseSync(':memory:'), dir = new URL('../../../db/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => db.prepare(sql).run(...args), all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
const env = () => ({STATS: d1(), STATS_KEY: 'k3y', ASSETS: {fetch: () => new Response('asset')}});
const post = (e, path, body) => worker.fetch(new Request(`https://www.jobadabra.top${path}`, {method: 'POST', body: JSON.stringify(body)}), e, {waitUntil() {}});
const page = async e => (await worker.fetch(new Request('https://www.jobadabra.top/admin/growth/app?days=30', {headers: {Cookie: 'jp_stats=k3y'}}), e, {})).text();
const FROM = '2026-01-01';
const problem = (fields = {}) => ({kind: 'problem', install: 'install-aaaa', version: '0.9.81', platform: 'darwin', os: '27.3.0', at: '2026-12-21T10:00:00.000Z', signal: 'state', check: 'step-without-page', flow: 'background', step: 'fill', code: 'no-form', attempt: 'aaaa1111', ...fields});

test('a whole report is kept as it is', () => {
  const whole = problem({source: 'reddit-devops', seconds: 12, n: 3, store: 'notion', button: 'send', trail: [['queue', 0], ['fill', 12]]});
  assert.deepEqual(clean(whole), whole);
});

test('a sentence, an address, a path or an unknown word gets through no field', () => {
  for (const bad of ['Dear Ms Rossi, I apply', 'alex@example.com', '/Users/alex/cv.pdf', 'https://jobs.example.com/1', {a: 1}, ['fill'], 7.5]) {
    const got = clean({...problem({flow: bad, step: bad, code: bad, attempt: bad, seconds: bad, n: bad, store: bad, button: bad, platform: bad, os: bad, source: bad, trail: [[bad, 3], bad]}), note: bad, text: bad});
    assert.deepEqual(got, {kind: 'problem', at: '2026-12-21T10:00:00.000Z', install: 'install-aaaa', version: '0.9.81', signal: 'state', check: 'step-without-page', code: 'other', button: 'other', trail: [['other', 3]]}, String(bad));
  }
});

test('a report without a known signal or check, or without a usable time, install or version, is dropped', () => {
  for (const bad of [{signal: 'rumour'}, {signal: 'slow'}, {signal: undefined}, {check: 'a-new-check'}, {check: 'constructor'}, {check: undefined}, {at: 'yesterday'}, {at: '2026-99-99T10:00:00Z'}, {install: 'x'}, {version: 'my version'}]) assert.equal(clean(problem(bad)), null, JSON.stringify(bad));
  for (const odd of [null, undefined, 'text', 4]) assert.equal(clean(odd), null);
  assert.equal(clean(problem({signal: 'silent', button: 'send'})).check, undefined, 'a check belongs to a state only');
});

test('a step of another flow is dropped, a trail keeps its last ten pairs, numbers are whole', () => {
  const got = clean(problem({flow: 'search', step: 'fill', seconds: 1.5, n: -1, trail: Array.from({length: 14}, (_, i) => ['fill', i])}));
  assert.deepEqual([got.step, got.seconds, got.n, got.trail.length, got.trail[0][1]], [undefined, undefined, undefined, 10, 4]);
});

// The app's review of a filled form (lib/review-answers.js): a required answer it cannot read is reported with the field's shape.
test('an unread answer on a filled form is kept, under the owner\'s words', () => {
  const unread = problem({check: 'review-unread', code: 'menu-input'});
  assert.deepEqual(clean(unread), unread);
  assert.equal(titleOf(unread), 'An answer on a filled form could not be read');
});

// A342 (24 Dec 2026): the list on screen could not be read again; how long and how many tries come as whole numbers, nothing of the jobs.
test('an old job list is kept with its age and its tries, and nothing else', async () => {
  const old = {kind: 'problem', at: '2026-12-24T12:00:00.000Z', install: 'install-aaaa', version: '0.9.113', signal: 'state', check: 'list-old', seconds: 420, n: 6, store: 'notion'};
  assert.deepEqual(clean({...old, title: 'Site engineer', url: 'https://jobs.example.com/1'}), old);
  assert.equal(titleOf(old), 'The job list on screen was old for more than 5 minutes');
  assert.equal(whereOf({...old, code: 'no-answer'}), 'It could not be read again although the computer was online, tried 6 times');
  assert.deepEqual([whereOf({...old, n: 1}), whereOf({check: 'list-old'})], ['tried 1 time', '']);
  const e = env();
  await post(e, '/report/telemetry', {events: [old]});
  assert.match(await page(e), /The job list on screen was old[\s\S]*tried 6 times/, 'the Problems card shows the tries');
});

// 24 Dec 2026: each install says this once, so a report the site does not know is lost for good.
test('the number of declarations set aside is kept and shown, never their words', async () => {
  const said = {kind: 'problem', at: '2026-12-24T14:00:00.000Z', install: 'install-aaaa', version: '0.9.114', signal: 'state', check: 'declaration-worded', code: 'set-aside', n: 3};
  assert.deepEqual(clean({...said, text: 'I hereby declare', line: 'x'}), said);
  assert.deepEqual([whereOf(said), whereOf({...said, n: 1}), whereOf({check: 'declaration-worded'})], ['3 lines no longer used to fill forms', '1 line no longer used to fill forms', '']);
  const e = env();
  await post(e, '/report/telemetry', {events: [said]});
  assert.match(await page(e), /Saved declarations worded by our AI were set aside[\s\S]*3 lines no longer used/);
});

test('every check, button and signal has words', () => {
  for (const check of Object.keys(CHECKS)) assert.ok(titleOf({check, signal: 'state'}));
  assert.equal(clean(problem({check: 'sent-unknown-long', code: 'day'})).check, 'sent-unknown-long', 'A159: a question that stood for a day is kept, not dropped as an unknown check');
  assert.equal(titleOf({signal: 'struggle', button: 'panel-session'}), 'The application panel: somebody struggled');
  assert.equal(titleOf({signal: 'struggle', button: 'apply', code: 'repeat'}), 'Apply was pressed 3 times in 30 seconds');
  assert.equal(whereOf({code: 'repeat'}), '', 'the title says it: no code under it');
  assert.equal(clean({signal: 'struggle', button: 'panel-job', code: 'circle', n: 3, at: '2026-12-22T10:00:00Z', install: 'abcdefgh1234', version: '0.9.900'}).button, 'panel-job', 'a panel opened and closed 3 times is kept with its panel');
  for (const signal of SIGNALS.slice(1)) for (const button of [...Object.keys(BUTTONS), 'other', undefined]) assert.doesNotMatch(titleOf({signal, button}), /undefined/);
});

test('the route stores only the cleaned report, and the page draws no Problems card until one exists', async () => {
  const e = env();
  assert.doesNotMatch(await page(e), /id="problems"/);
  assert.equal((await post(e, '/report/telemetry', {events: [problem({employer: 'Example Ltd'}), problem({check: 'nonsense'})]})).status, 200);
  assert.deepEqual(e.STATS.db.prepare('SELECT data FROM telemetry').all().map(row => JSON.parse(row.data)), [problem()]);
  const html = await page(e);
  assert.match(html, /id="problems"[\s\S]*A step needs a page that is closed[\s\S]*no application form was found \(fill: no-form\)/);
  assert.ok(!html.includes('kind problem'), 'not a second time in the table of crashes and form issues');
});

test('one row per check, step, code and version: installs, times, first and last, the usual trail, and the people who reported the same attempt', async () => {
  const e = env(), at = hour => `2026-12-21T${hour}:00:00.000Z`;
  await post(e, '/report/telemetry', {events: [
    problem({at: at(10), trail: [['queue', 0], ['fill', 9]]}), problem({at: at(12), install: 'install-bbbb', attempt: 'bbbb2222', trail: [['queue', 0], ['fill', 20]]}), problem({at: at(11), attempt: 'cccc3333', trail: [['ready', 1]]}),
    problem({at: at(13), version: '0.9.82'}), problem({at: at(13), code: 'unclear'}), problem({at: at(14), signal: 'silent', check: undefined, button: 'cancel', step: undefined, code: undefined, flow: undefined})]});
  await post(e, '/api/feedback', {text: 'It is stuck', install: 'install-bbbb', version: '0.9.81', platform: 'darwin', about: 'application', attempt: 'bbbb2222'});
  const rows = await causes(e.STATS, FROM);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], {cause: '0.9.81|step-without-page|state|||fill|no-form', title: 'A step needs a page that is closed', where: 'no application form was found (fill: no-form)', version: '0.9.81', installs: 2, times: 3, first: at(10), last: at(12), seconds: 0, trail: [['queue', 0], ['fill', 20]], people: 1});
  assert.ok(rows.some(row => row.title === 'Cancel: a press got no answer'));
  const html = problemsCard(rows, chip);
  assert.match(html, /4 causes[\s\S]*reported by a person <b>×1<\/b>[\s\S]*queue → fill <small>\(20 s\)/);
  assert.equal(html.match(/reported by a person/g).length, 1);
});

test('a read that fails says so: the whole card, or only the count of people', async () => {
  assert.match(problemsCard(null), /could not be read/);
  assert.equal(problemsCard([]), '');
  const e = env();
  await post(e, '/report/telemetry', {events: [problem()]});
  e.STATS.db.exec('ALTER TABLE feedback RENAME TO gone');
  const rows = await causes(e.STATS, FROM);
  assert.equal(rows[0].people, null);
  assert.match(problemsCard(rows, chip), /which of them a person reported too could not be read/);
});

test('a job at a robot check that did not move to Jobadabra\'s own browser is kept with its fixed code (jobadabra #5420)', () => {
  const kept = clean({kind: 'problem', at: '2026-12-24T12:00:00.000Z', install: 'install-aaaa', version: '0.9.114', signal: 'state', check: 'own-browser-move', code: 'not-opened'});
  assert.deepEqual([kept?.check, kept?.code], ['own-browser-move', 'not-opened']);
  assert.match(titleOf(kept), /did not move to Jobadabra's own browser/);
});

// The app sends these (jobadabra desktop/renderer/state-checks.js); a check this list does not name is dropped on arrival, so no alert ever says it.
test('the dropped-click and late-check reports of the app are kept, not thrown away', () => {
  for (const [check, code] of [['live-clicks-dropped', 'page-changed'], ['check-after-none', 'held']]) {
    const kept = clean({at: '2026-12-31T10:00:00.000Z', install: 'abcdef12-3456', version: '0.9.120', signal: 'state', check, code});
    assert.equal(kept?.check, check);
    assert.equal(kept.code, code);
    assert.equal(titleOf(kept), CHECKS[check]);
  }
});
