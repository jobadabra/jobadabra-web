// The card "Features never used": the three reasons stay apart, and the question counts each person once, at the furthest step.
// Run: tools/site-run.sh node --test test/unit/admin/feature-steps.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {FEATURES, featureSteps, says} from '../../../admin/feature-steps.js';
import {page} from '../../../admin/app-usage.js';
import {QUERIES} from '../../../shared/app-usage.js';

test('the reason: nobody ready, one person, hard to find, seen but not used, used', () => {
  assert.deepEqual([says(0, 0, 0), says(1, 0, 0), says(3, 1, 1), says(1, 3, 1), says(1, 1, 2)],
    ['nobody needed it yet', 'one person only', 'hard to find', 'seen, not used: ask why', 'used']);
});

test('the least used comes first, what nobody is ready for last, and a name from outside is escaped', () => {
  const html = featureSteps([['record', 9, 0, 0, 0], ['review', 8, 1, 0, 0], ['apply', 0, 0, 1, 5], ['kit', 1, 4, 1, 0], ['<img src=x>', 0, 0, 1, 1]]);
  const at = words => { const i = html.indexOf(words); assert.ok(i > 0, words); return i; };
  assert.ok(at('Application kit') < at('&lt;img') && at('&lt;img') < at('Apply (one job)') && at('Apply (one job)') < at('Review of a recording') && at('Review of a recording') < at('Record an interview'));
  assert.match(html, /Application kit<\/td><td>1<\/td><td>4<\/td><td>1<\/td><td class="muted">0<\/td><td style="text-align:left">hard to find/);
  assert.equal(Object.keys(FEATURES).length, 18);
});

test('a person counts once, at the furthest step ever reached; with no reports yet the page still draws', () => {
  assert.match(QUERIES.steps, /max\(indexOf\(\['not-ready', 'unseen', 'unused', 'used'\]/);
  const rows = {weeks: [], path: [[0, 0, 0, 0, 0]], features: [], screens: [], buttons: [], last: [], back: []}, at = '2026-12-13T10:00:00.000Z';
  assert.match(page({rows, at}), /Features never used[\s\S]*Nothing yet/);
  assert.match(page({rows: {...rows, steps: [['kit', 1, 4, 1, 0]]}, at}), /Features never used[\s\S]*Application kit[\s\S]*hard to find/);
});
