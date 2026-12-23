// The "What we learned" card (admin/learned-card.js): "n of m", "–" for a number not known, "too early" under 5 forms, and "No data yet" (never an example) until the app sends counts.
// Run: tools/site-run.sh node --test test/unit/admin/learned-card.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {learnedCard} from '../../../admin/learned-card.js';

const now = new Date('2026-12-23T10:00:00Z');
const visible = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const install = more => ({label: 'Install 1', forms: 12, active: '2026-12-22', strength: {part: 41, whole: 52, forms: 10}, trend: [{part: 11, whole: 29}, {part: 41, whole: 52}], held: {confirmed: 118, fresh: 14, guess: 8, contradiction: 2}, open: 9,
  growth: {gained: 24, widened: 6, matched: 11, merged: 1, added: 3}, waste: {again: 3, had: null, corrected: 5}, periods: [{from: '2026-11-30', part: 36, whole: 49, held: 118}, {from: '2026-12-14', part: 41, whole: 52, held: 142}], ...more});
const learned = (installs, more) => ({curve: [{at: 1, part: 7, whole: 18, installs: 1}, {at: 10, part: 11, whole: 17, installs: 1}, {at: 30, part: 0, whole: 0, installs: 0}], installs, ...more});

test('with no count sent yet it says so, and a database that did not answer is told apart', () => {
  for (const none of [undefined, learned([])]) assert.match(visible(learnedCard(none, now)), /No data yet/);
  assert.match(visible(learnedCard(null, now)), /could not be read/);
});

test('the sentence compares the first application with the furthest one reached', () => {
  const text = visible(learnedCard(learned([install()]), now));
  assert.match(text, /At the 1st application 7 of 18 questions about the person need no asking; at the 10th, 11 of 17\./);
  assert.doesNotMatch(text, /left out of this line/);
});

test('one install is open, with what it holds, its growth and its waste; a number not known is a dash', () => {
  const html = learnedCard(learned([install()]), now), text = visible(html);
  assert.match(html, /<details open>/);
  assert.match(text, /41 of 52/);
  assert.match(text, /142 118 confirmed · 9 open 3 yesterday/);
  assert.match(text, /24 new topics, 6 widened, 11 heard again/);
  assert.match(text, /– asked although a saved text had it/);
});

test('several installs are closed; one under 5 forms is too early and shows no share', () => {
  const html = learnedCard(learned([install(), install({label: 'Install 2', forms: 3, strength: null, trend: [], held: null, open: null, waste: null, growth: null, periods: []})]), now), second = visible(html.split('Install 2')[1]);
  assert.doesNotMatch(html, /<details open>/);
  assert.match(second, /too early under 5 forms – 3 – – yesterday/);
  assert.doesNotMatch(second, /NaN|undefined|null/);
});

// The words the owner approved, 23 Dec 2026 ("Yes, use both").
test('installs left out of the line are named under it, the waste says its two weeks, and one is singular', () => {
  const one = visible(learnedCard(learned([install({held: {confirmed: 1, fresh: 1, guess: 1, contradiction: 1}})], {curveLeftOut: 1}), now));
  assert.match(one, /1 installation is left out of this line: we do not hold its first forms\./);
  assert.match(one, /Waste in the last two weeks: questions that should not have been needed/);
  assert.match(one, /1 confirmed · 1 new · 1 guess · 1 contradiction\./);
  assert.match(visible(learnedCard(learned([install()], {curveLeftOut: 3}), now)), /3 installations are left out of this line: we do not hold their first forms\./);
});
