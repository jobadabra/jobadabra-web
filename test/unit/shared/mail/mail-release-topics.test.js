// A big stable is told by topic (owner, 22 Dec 2026, on the 0.9.97 draft: "Yes, build it (Recommended)"): three highlights, then merged lines under topic names, the same in the mail, its plain text and the version page; no counts.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {body} from '../../../../admin/changelog-page.js';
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
