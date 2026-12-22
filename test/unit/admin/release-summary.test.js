// Guard: a stable release is mailed grouped by topic by itself, from checked text only, and never waits for a person or for the AI.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {codeSummary, noteId, promptOf, summaryFrom, summaryProblems} from '../../../shared/release-summary.js';
import {draft} from '../../../admin/release-mail.js';
import {ingest, list} from '../../../admin/changelog-store.js';
import {readSummary, storeSummary} from '../../../admin/release-summary-store.js';
import {versionPage} from '../../../admin/changelog-page.js';
import {summarise} from '../../../jobs/release-summarise.mjs';
import {outageEffect} from '../../../jobs/changelog-publish.mjs';
import {putSummary} from '../../../jobs/release-summary-put.mjs';
import {now, setup} from './release-mail-fixture.js';

const notes = [
  {kind: 'features', title: 'Send from the app', text: 'Applications can be sent from the app.'},
  {kind: 'fixes', title: 'Form field', text: 'A form field is filled again.'},
  {kind: 'improvements', title: 'Faster job search', text: 'The job search shows results sooner.'},
  {kind: 'fixes', title: 'Search count', text: 'The job search count is right.'},
];
const good = {highlights: [{emoji: '📝', title: 'Send from the app', text: 'Applications can be sent from the app.', from: [1]}],
  topics: [{id: 'apply', lines: [], small: [2]}, {id: 'find', lines: [{text: 'Searches show results sooner.', from: [3]}], small: [4]}]};

test('a good answer becomes topics, biggest first, and what has no line is counted', () => {
  const {summary} = summaryFrom(JSON.stringify(good), notes, '0.8.0');
  assert.deepEqual(summary.topics.map(topic => [topic.name, topic.lines.length, topic.more]), [['Finding jobs', 1, 1], ['Applying', 0, 1]]);
  assert.equal(summary.topics[0].moreFixes, true);
  assert.deepEqual(summary.highlights[0].from, [noteId(notes[0])]);
  assert.equal(summary.topics.every(topic => !topic.more || topic.moreFixes === true), true);
  assert.deepEqual(summaryProblems(summary, notes), []);
});

const long = (kind, count) => Array.from({length: count}, (_, at) => ({kind, title: `${kind} search ${at}`, text: `The job search does ${kind} thing number ${at} of ${at * 7} now.`}));

test('a new thing without a line is counted too, and then the count is not called fixes', () => {
  const answer = structuredClone(good);
  answer.topics[1] = {id: 'find', lines: [], small: [3, 4]};
  assert.deepEqual(summaryFrom(answer, notes).summary.topics.map(({name, more, moreFixes}) => [name, more, moreFixes])[0], ['Finding jobs', 2, false]);
});

test('an answer that invents a number, a note or a topic is refused', () => {
  const change = edit => { const answer = structuredClone(good); edit(answer); return summaryFrom(answer, notes).error; };
  assert.match(change(a => { a.highlights[0].text = 'Now 3 times faster.'; }), /number/);
  assert.match(change(a => { a.highlights[0].from = [9]; }), /no real note/);
  assert.match(change(a => { a.topics[0].id = 'misc'; }), /topic/);
  assert.match(change(a => { a.highlights = []; }), /highlights/);
});

test('without the AI, a short release names every change, fixes too, with near-twins in one line', () => {
  const twins = [...notes, {kind: 'improvements', title: 'Scored count', text: 'The Activity screen now shows how many jobs were scored.'}, {kind: 'features', title: 'Scored', text: 'Activity now shows how many jobs were scored.'},
    {kind: 'improvements', title: 'Shorter messages', text: 'Messages are brief.'}, {kind: 'improvements', title: 'Shorter, consistent messages', text: 'Every message looks alike.'}];
  const summary = codeSummary(twins, '0.8.0'), lines = summary.topics.flatMap(topic => topic.lines);
  assert.deepEqual(summary.highlights, []);
  assert.equal(summary.topics.some(topic => topic.more), false);
  assert.equal(lines.flatMap(line => line.from).length, twins.length, 'none is lost');
  assert.equal(lines.filter(line => /brief|alike/.test(line.text)).length, 1);
  assert.deepEqual(lines.filter(line => /scored/.test(line.text)).map(line => line.from.length), [2]);
});

test('without the AI, a long release folds the fixes and what has no room into a count', () => {
  const fixes = codeSummary(long('fixes', 30)).topics, features = codeSummary(long('features', 30)).topics;
  assert.deepEqual(fixes.map(({lines, more, moreFixes}) => [lines.length, more, moreFixes]), [[0, 30, true]]);
  assert.deepEqual(features.map(({lines, more, moreFixes}) => [lines.length, more, moreFixes]), [[5, 25, false]]);
});

test('a limit or a rate refusal is returned to the job by name, and asking stops at once', async () => {
  for (const [status, detail, kind] of [[400, 'You have reached your specified API usage limits.', 'limit'], [429, 'rate limit', 'rate']]) {
    let asked = 0;
    const broker = async () => { asked += 1; return {ok: false, status, detail}; };
    const made = await summarise({'0.8.42': {since: null, sections: notes}, '0.8.43': {since: null, sections: notes}}, {broker, log: () => {}});
    assert.deepEqual([made.summaries, asked, made.error.name, made.error.kind], [{}, 1, 'AiRefused', kind]);
  }
});

test('an AI summary replaces a code-made one on the page later; a release mailed with none is left alone', async () => {
  const {e, sent} = setup();
  const call = async (method, body) => (await ingest(new Request('https://site.test/changelog/data', {method, headers: {Authorization: 'Bearer k'}, body: body && JSON.stringify(body)}), e)).json();
  assert.deepEqual((await call('GET')).summaryFor, ['0.8.42']);
  await draft(e, '0.8.42', now);
  const mails = sent.length, {summaryFor} = await call('GET');
  assert.deepEqual(summaryFor, ['0.8.42'], 'code-made: still wanted from the AI');
  const {windows} = await call('POST', {entries: [], hidden: [], versions: summaryFor});
  const {summary} = summaryFrom({highlights: [{emoji: '✨', title: 'One change', text: 'Something is better.', from: [1]}], topics: []}, windows['0.8.42'].sections);
  await call('PUT', {entries: [], hidden: [], summaries: {'0.8.42': summary}});
  assert.equal((await readSummary(e, '0.8.42')).highlights[0].title, 'One change');
  assert.equal(sent.length, mails, 'no second mail');
  assert.deepEqual((await call('GET')).summaryFor, []);
  e.STATS.db.exec('DELETE FROM release_summary');
  assert.deepEqual((await call('GET')).summaryFor, [], 'mailed before summaries: not written over');
});

test('the job asks again once after a refused answer, then leaves the release to the site', async () => {
  let asked = 0;
  const broker = async () => { asked += 1; return {ok: true, message: {content: [{text: 'no'}], stop_reason: 'end_turn'}}; };
  const made = await summarise({'0.8.42': {since: null, sections: notes}}, {broker, log: () => {}});
  assert.deepEqual([made.summaries, made.calls, asked], [{}, 2, 2]);
  assert.match(promptOf(notes), /^1\. \[features\] Send from the app:/);
});

test('a release with no summary from the job is mailed grouped by code, by itself', async () => {
  const {e, sent} = setup();
  await draft(e, '0.8.42', now);
  assert.equal((await e.STATS.prepare("SELECT status FROM release_mail WHERE version = '0.8.42'").first()).status, 'sent', 'nobody pressed anything');
  assert.ok((await readSummary(e, '0.8.42')).topics.length, 'one stored copy');
  assert.ok(sent.every(mail => mail));
});

test('the job reads the notes, then publishes its summary: stored, mailed with it and listed', async () => {
  const {e} = setup();
  e.SELFHEAL_PUBLISH_KEY = 'k';
  const call = (method, body) => ingest(new Request('https://site.test/changelog/data', {method, headers: {Authorization: 'Bearer k'}, body: body && JSON.stringify(body)}), e);
  const {windows} = await (await call('POST', {entries: [], hidden: [], versions: ['0.8.42']})).json();
  const sections = windows['0.8.42'].sections;
  const {summary} = summaryFrom({highlights: [{emoji: '✨', title: 'One change', text: 'Something is better.', from: [1]}], topics: []}, sections);
  await call('PUT', {entries: [], hidden: [], channels: {'0.8.42': 'stable'}, summaries: {'0.8.42': summary}});
  assert.equal((await readSummary(e, '0.8.42')).highlights[0].title, 'One change');
  const feed = await (await list(new Request('https://site.test/changelog.json'), e)).json();
  assert.equal(JSON.stringify(feed).includes('"One change"'), true);
});

test('the version page tells the stored summary', async () => {
  const {e} = setup();
  const shell = readFileSync(new URL('../../../web/public/changelog.html', import.meta.url), 'utf8');
  e.ASSETS = {fetch: async () => new Response(shell, {headers: {'Content-Type': 'text/html'}})};
  await storeSummary(e, '0.8.42', {since: '0.8.0', highlights: [{emoji: '✨', title: 'One big change', text: 'Something is better.', from: ['features:calendar']}], topics: []}, true, now);
  const page = await (await versionPage(new Request('https://site.test/changelog/0.8.42'), e, '0.8.42')).text();
  assert.match(page, /One big change/);
});

test('the alert says what the outage cost: plain entries, the grouping, or both', () => {
  assert.match(outageEffect(2, false), /^2 plain/);
  assert.match(outageEffect(0, true), /^A release's changes were grouped by code/);
  assert.match(outageEffect(1, true), /^1 plain.*grouped by code/);
});

test('an approved text names its own topics and can be stored alone: no draft and no mail; a wrong one says why', async () => {
  const {e: env} = setup();
  const groups = [{kind: 'features', items: notes.filter(note => note.kind === 'features').map(note => ({lead: note.title, text: note.text}))}];
  env.STATS.db.prepare("INSERT INTO changelog_entries (version, date, channel, hidden, body, at, plain) VALUES ('0.9.1', '2026-10-28', 'stable', 0, ?, 'x', 0)").run(JSON.stringify(groups));
  const own = {since: null, highlights: good.highlights.map(one => ({...one, from: [noteId(notes[0])]})), topics: [{emoji: '📨', name: 'Forms and answers', lines: [{text: 'Applications can be sent from the app.', from: [noteId(notes[0])]}]}]};
  const put = summary => putSummary({version: '0.9.1', json: JSON.stringify(summary), key: env.SELFHEAL_PUBLISH_KEY, fetcher: (url, init) => ingest(new Request(url, init), env)});
  await assert.rejects(put({...own, topics: [{...own.topics[0], name: 'x'.repeat(41)}]}), /not stored: topic/);
  assert.equal(await put(own), '0.9.1');
  await assert.rejects(put(own), /not stored: already stored/);
  assert.deepEqual((await readSummary(env, '0.9.1')).topics.map(topic => topic.name), ['Forms and answers']);
  assert.equal(env.STATS.db.prepare('SELECT COUNT(*) AS n FROM release_mail').get().n, 0);
});

test('a store the database refuses answers a fixed word, never the database\'s own text', async () => {
  const {e: env} = setup();
  env.STATS.prepare = () => { throw new Error('D1_ERROR: secret detail'); };
  const ask = () => ingest(new Request('https://x/changelog/data', {method: 'PUT', headers: {authorization: `Bearer ${env.SELFHEAL_PUBLISH_KEY}`}, body: JSON.stringify({summaries: {'0.9.1': {}}})}), env);
  const reply = await ask();
  assert.deepEqual([reply.status, await reply.json()], [500, {ok: false, error: 'database'}]);
  await assert.rejects(putSummary({version: '0.9.1', json: '{}', key: env.SELFHEAL_PUBLISH_KEY, fetcher: ask}), /the site answered 500 \(database\)/);
});
