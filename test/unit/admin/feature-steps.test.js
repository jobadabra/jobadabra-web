// The card "Features never used": the three reasons stay apart, and the question counts each person once, at the furthest step.
// Run: tools/site-run.sh node --test test/unit/admin/feature-steps.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {featureSteps} from '../../../admin/feature-steps.js';
import {FEATURES, leastUsed, says} from '../../../shared/feature-steps.js';
import {page} from '../../../admin/app-usage.js';
import {QUERIES} from '../../../shared/app-usage.js';

test('the reason: nobody ready, one person, hard to find, seen but not used, used', () => {
  assert.deepEqual([says(0, 0, 0), says(1, 0, 0), says(3, 1, 1), says(1, 3, 1), says(1, 1, 2)],
    ['nobody needed it yet', 'one person only', 'hard to find', 'seen, not used: ask why', 'used']);
});

test('the least used comes first, what nobody is ready for last, and a name from outside is escaped', () => {
  const html = featureSteps([['record', 9, 0, 0, 0], ['review', 8, 1, 0, 0], ['apply', 0, 0, 1, 5], ['import', 1, 4, 1, 0], ['<img src=x>', 0, 0, 1, 1]]);
  const at = words => { const i = html.indexOf(words); assert.ok(i > 0, words); return i; };
  assert.ok(at('Import a job') < at('&lt;img') && at('&lt;img') < at('Apply (one job)') && at('Apply (one job)') < at('Review of a recording') && at('Review of a recording') < at('Record an interview'));
  assert.match(html, /Import a job<\/td><td>1<\/td><td>4<\/td><td>1<\/td><td class="muted">0<\/td><td class="muted">–<\/td><td style="text-align:left">hard to find/);
  assert.equal(Object.keys(FEATURES).length, 16);
});

test('a person counts once, at the furthest step ever reached; with no reports yet the page still draws', () => {
  for (const name of Object.keys(FEATURES)) assert.ok(QUERIES.steps.includes(`'${name}'`), `${name}: names from outside are dropped before the limit, so they cannot push ours out`);
  assert.match(QUERIES.steps, /properties\.feature\) IN \('/);
  assert.match(QUERIES.steps, /max\(indexOf\(\['not-ready', 'unseen', 'unused', 'used'\]/);
  const rows = {weeks: [], path: [[0, 0, 0, 0, 0]], features: [], screens: [], buttons: [], last: [], back: []}, at = '2026-12-13T10:00:00.000Z';
  assert.match(page({rows, at}), /How far people get with each feature[\s\S]*Nothing yet/);
  assert.match(page({rows: {...rows, steps: [['import', 1, 4, 1, 0]]}, at}), /How far people get with each feature[\s\S]*Import a job[\s\S]*hard to find/);
});

test('the one feature to name: of those 2 or more people could use, the least used, then the one that concerns most people', () => {
  assert.equal(leastUsed([]), null);
  assert.equal(leastUsed(undefined), null);
  assert.equal(leastUsed([['record', 9, 1, 0, 0], ['apply', 0, 0, 1, 5]]), null, 'one person is no pattern, and half of them using it is used');
  assert.deepEqual(leastUsed([['gmail', 0, 2, 0, 0], ['import', 0, 5, 2, 0], ['telegram', 0, 1, 8, 1]]), {name: 'Import a job', unseen: 5, unused: 2, used: 0, hidden: true});
  assert.equal(leastUsed([['<b>call me</b>', 0, 9, 0, 0]]), null, 'PostHog takes events from anyone who has the public key: only our own names go to Telegram');
});

test('used after a hint: of the people the app hinted to, never of everyone; no hint yet is a dash, and the question asks for our own names only', () => {
  const html = featureSteps([['tailor', 0, 4, 2, 3], ['batch', 0, 3, 0, 0]], [['tailor', 5, 1, 2]]);
  assert.match(html, /Tailor CV \+ cover letter<\/td>.*?<td title="1 said Not now">2 of 5<\/td>/);
  assert.match(html, /Apply to several jobs<\/td>(<td[^>]*>\d<\/td>){4}<td class="muted">–<\/td>/);
  for (const name of Object.keys(FEATURES)) assert.ok(QUERIES.hints.includes(`'${name}'`), name);
  assert.match(QUERIES.hints, /countIf\(hinted AND took\)/);
});
