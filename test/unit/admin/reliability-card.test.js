// What the graph says (admin/reliability-card.js): "n of m" and never a bare percent, the green part "at most", a kind not recorded yet said once, and from how many installs.
// Run: tools/site-run.sh node --test test/unit/admin/reliability-card.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fieldsCard, reliabilityBlock} from '../../../admin/reliability-card.js';

const data = {answers: {rows: {rows: [['2026-12-21', '0.9.100', 'standard', 'sent', '', 7], ['2026-12-21', '0.9.100', 'standard', 'failed', 'no-form', 1]], installs: [[3]]}}, releases: [['2026-12-22', '0.9.100']]};
const now = new Date('2026-12-23T10:00:00Z');
const visible = html => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ');

test('the graph counts n of m, calls the green part "at most", and names the installs', () => {
  const html = reliabilityBlock(data, now), text = visible(html);
  assert.match(text, /7 of 8/);
  assert.match(text, /Clean, at most/);
  assert.match(text, /3 installs/);
  assert.match(text, /0\.9\.100/);
  assert.doesNotMatch(visible(html.replace(/<th class="vz-st-axis">[\s\S]*?<\/th>/g, ' ')), /\d%/, 'no percent outside the axis');
  assert.match(text, /25%[\s\S]*0%/, 'the axis, so two weeks can be compared');
  assert.equal(text.match(/not recorded yet/g).length, 10, 'once for each kind with no record, in the week view and in the version view');
});

test('with nothing recorded it says so, never zeros', () => {
  assert.match(visible(reliabilityBlock({answers: {rows: null}, releases: []}, now)), /did not answer/);
});

test('the fields line shows filled of required and the number of forms', () => {
  const text = visible(fieldsCard([{week: '2026-10-05', filled: 57, required: 99, forms: 16}, {week: '2026-10-19', filled: 8, required: 10, forms: 2}], now));
  assert.match(text, /57 of 99/);
  assert.match(text, /16 forms/);
  assert.match(text, /8 of 10/);
});
