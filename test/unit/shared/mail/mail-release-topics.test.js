// A big stable is told by topic (owner, 22 Dec 2026, on the 0.9.97 draft: "Yes, build it (Recommended)"): three highlights, then merged lines under topic names, the same in the mail, its plain text and the version page; no counts.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {body, described} from '../../../../admin/changelog-page.js';
import {releaseHtml, releaseText} from '../../../../shared/mail-release.js';

const high = n => ({emoji: '🧭', title: `Highlight ${n}`, text: `What *highlight* ${n} gives.`, from: [`features:h${n}`]});
const summary = {version: '0.9.97', since: '0.9.64', highlights: [high(1), high(2), high(3)], topics: [
  {emoji: '📨', name: 'Applying', lines: [{text: 'Sent <once>.', from: ['fixes:a', 'fixes:b']}, {text: 'A batch says how it ended.', from: ['features:c']}]},
  {emoji: '🔎', name: 'Finding jobs', lines: [{text: 'The list loads faster.', from: ['improvements:d']}]}]};
const sections = [{kind: 'features', title: 'An old note', text: 'Never shown beside a summary.', emoji: '🧩', version: '0.9.97'}];
const data = {version: '0.9.97', previousStable: '0.9.64', sections, summary};
const PARTS = ['Here’s what changed since version 0.9.64.', 'Highlight 1', 'Highlight 3', 'Applying', 'A batch says how it ended.', 'Finding jobs', 'The list loads faster.', 'Thank you for using Jobadabra'];
const inOrder = (source, parts) => { const at = parts.map(part => source.indexOf(part)); assert.ok(at.every((place, i) => place > (at[i - 1] ?? -1)), at.join(' ')); };

test('the mail, its plain text and the page say the same, in the same order, and no single note is listed', () => {
  const page = body({...data, channel: 'stable', date: '2026-12-22', top: sections}, true);
  for (const source of [releaseHtml(data), releaseText(data), page]) { inOrder(source, PARTS); assert.doesNotMatch(source, /An old note|fixes:a|Also improved|\d+ (changes|fixed|new)\b/); }
  assert.match(releaseHtml(data), /href="[^"]*\/changelog\/0\.9\.97"[^>]*>See everything new →/);
});

test('text goes in escaped', () => {
  for (const source of [releaseHtml(data), body({...data, channel: 'stable', date: '2026-12-22', top: sections}, true)]) assert.ok(source.includes('Sent &lt;once&gt;.') && !source.includes('<once>'));
});

test('without a summary the mail is as before', () => {
  const html = releaseHtml({...data, summary: null});
  assert.match(html, /An old note/);
  assert.doesNotMatch(html, /Applying|See everything new/);
});

// Owner, 22 Dec 2026, via coordinator 27: "Do the grouping by yourself. Automatically." When the AI has no usable answer, code groups the notes: topics only, perhaps long ones, perhaps with no icon.
test('a summary made by code, with topics and no highlights, has no empty part and drops no line', () => {
  const lines = Array.from({length: 12}, (_, n) => ({text: `Plain line ${n + 1}`, from: [`fixes:${n}`]}));
  const plain = {...data, summary: {version: '0.9.97', since: '0.9.64', highlights: [], topics: [{name: 'Applying', lines}, {emoji: '🔎', name: 'Finding jobs', lines: [{text: 'One more.', from: ['fixes:z']}]}]}};
  const page = body({...plain, channel: 'stable', date: '2026-12-22', top: sections}, true);
  for (const source of [releaseHtml(plain), releaseText(plain), page]) {
    inOrder(source, ['Here’s what changed since version 0.9.64.', 'Applying', 'Plain line 1', 'Plain line 12', 'Finding jobs', 'One more.']);
    assert.doesNotMatch(source, /undefined|An old note|class="rel-top"/);
  }
});

test('a small release may have one highlight and no topic; folded small fixes are one count line', () => {
  const small = {...data, summary: {version: '0.9.98', since: '0.9.97', highlights: [high(1)], topics: []}};
  const folded = (more, moreFixes = true) => ({...data, summary: {...summary, topics: [{...summary.topics[0], more, moreFixes}]}});
  const drawn = given => [releaseHtml(given), releaseText(given), body({...given, channel: 'stable', date: '2026-12-22', top: sections}, true)];
  for (const source of drawn(small)) { inOrder(source, ['Highlight 1', 'Thank you for using Jobadabra']); assert.doesNotMatch(source, /undefined|An old note|rel-topic|small fix/); }
  for (const source of drawn(folded(12))) inOrder(source, ['A batch says how it ended.', 'And 12 small fixes.', 'Thank you']);
  for (const source of drawn(folded(1))) assert.match(source, /And 1 small fix\./);
  for (const source of drawn(folded(3, false))) { assert.match(source, /And 3 more\./); assert.doesNotMatch(source, /small fix/); }
  const bare = {...data, summary: {...summary, topics: [{...summary.topics[0], lines: [], more: 3, moreFixes: true}]}};
  for (const source of drawn(bare)) { assert.match(source, /And 3 small fixes\./); assert.doesNotMatch(source, /<ul[^>]*><\/ul>/, 'a topic of left-out fixes only has no empty list'); }
  for (const source of drawn(folded(0))) assert.doesNotMatch(source, /small fix/);
});

// Review of #794: the fallback to topic names must not need a summary.
test('the page description names the highlights, else the topics, and never fails without either', () => {
  assert.match(described({top: [{title: 'One'}, {title: 'Two'}]}, '1.0.0'), /^One, Two and more: every change in Jobadabra 1\.0\.0\.$/);
  assert.match(described({top: [], summary: {highlights: [], topics: [{name: 'Applying'}]}}, '1.0.0'), /^Applying and more/);
  for (const entry of [{top: []}, {top: [], summary: {highlights: []}}]) assert.equal(described(entry, '1.0.0'), 'Every change in Jobadabra 1.0.0.');
});
