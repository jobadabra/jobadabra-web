// The Applications card's graphs (admin/application-charts.js), from invented PostHog rows; no request leaves.
// Run: tools/site-run.sh node --test test/unit/admin/application-charts.test.js
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applicationsCard} from '../../../admin/application-charts.js';
import {funnelOf} from '../../../shared/application-funnel.js';

const ROWS = [
  ['background', 'sent', '', 'greenhouse', 1, 1, 6], ['background', 'handed', 'ready-to-send', 'lever', 1, 1, 4], ['background', 'handed', 'captcha-runtime', 'workday', 1, 0, 5], ['background', 'started', '', 'other', 0, 0, 1],
  ['full-automation', 'handed', 'captcha-preflight', 'workday', 0, 0, 2], ['full-automation', 'stopped', '', 'other', 0, 0, 1],
];
const card = rows => applicationsCard({rows: {rows}});

test('the graphs come first and the exact table stays behind "Show table"', () => {
  const html = card(ROWS), [graphs, table] = html.split('<details');
  for (const words of ['19 started', '6 sent · 32%', 'Stops most: a CAPTCHA · 7', '10 · 63%', '6 of 16 sent', 'Workday', '0 of 7 sent', '7 · 88%', 'Ready, waits for Submit', 'None started']) assert.ok(graphs.includes(words), words);
  assert.ok(!graphs.includes('<table') && table.includes('<table') && table.includes('workday 0 of 5'));
});

test('with nothing to draw it says why', () => {
  assert.match(card([]), /No applications reported yet/);
  assert.match(applicationsCard({rows: null, noKey: true}), /not connected/);
  assert.match(applicationsCard({rows: null}), /did not answer yet/);
});

test('a made-up reason or form system stays text, whatever it holds: anyone can send an event with the public key', () => {
  const evil = 'x|"><img src=x onerror=alert(1)>|9', html = card([['background', 'handed', evil, '__proto__', 1, 0, 2], ['background', 'handed', evil, evil, 1, 0, 1]]);
  assert.ok(!html.includes('<img') && !html.includes('x|">') && html.includes('&lt;img') && html.includes('3 · 100%'));
  assert.deepEqual(funnelOf([['background', 'handed', evil, '__proto__', 1, 0, 2]])[1].sites, [['__proto__', 0, 2]]);
});
