// The days after which our servers pause Always on and the days the desktop app tells the person are one number (app-core/src/always-on.js in the public repo; owner, 13 Dec 2026: the quit pop-up says "Open Jobadabra at least every 3 days").
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PAUSE_AFTER_DAYS} from '../../../../app-core/src/always-on.js';
import {INACTIVE_DAYS} from '../../../../shared/hosted.js';

test('the site pauses after exactly the days the app says', () => {
  assert.equal(INACTIVE_DAYS, PAUSE_AFTER_DAYS, 'import the number, never write a second one here');
  assert.ok(Number.isInteger(PAUSE_AFTER_DAYS) && PAUSE_AFTER_DAYS > 0);
});
