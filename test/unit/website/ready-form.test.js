// Guard: safety — without it the phone's page of a held form could say "Sent" for a send nobody confirmed, or offer Send again after one that may have gone (website/public/ready-form.js).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {fitted, maySend, refusedCheck, screenOf, takenWords, words} from '../../../web/public/ready-form.js';

const open = (over = {}) => ({link: 'open', form: {held: true, check: false}, press: {state: 'idle', reason: ''}, said: '', fields: [{id: '0:1', left: false}], needs: {left: []}, saving: new Map(), ...over});
const pressed = (state, reason, more = {}) => open({press: {state, reason, ...more}});

test('"Sent" only for a confirmed send; every other ending is not confirmed, and none of them can send again', () => {
  assert.equal(screenOf(pressed('sent', 'answered', {confirmed: true})), 'sent');
  for (const reason of ['moved_on', 'no_answer', 'form_open', 'a_new_word']) assert.equal(screenOf(pressed('sent', reason)), 'unsure', reason);
  assert.equal(screenOf(pressed('a_new_state', 'x')), 'unsure', 'a word this page does not know');
  assert.equal(screenOf(pressed('refused', 'attempt_already_reserved')), 'unsure');
  for (const each of [pressed('sent', 'moved_on'), pressed('sent', ''), pressed('asking', ''), pressed('refused', 'blocked_status'), pressed('a_new_state', 'x'), pressed('sent', 'answered', {confirmed: true})]) assert.equal(maySend(each), false, JSON.stringify(each.press));
});

test('Send waits for every answer, for the check, for a change on its way and for the connection', () => {
  assert.equal(maySend(open()), true);
  assert.equal(maySend(open({needs: {left: [{label: 'Years'}]}})), false);
  assert.equal(maySend(open({fields: [{id: '0:1', left: true}]})), false);
  assert.equal(maySend(open({form: {held: true, check: true}})), false);
  assert.equal(maySend(open({saving: new Map([['0:1', 'x']])})), false);
  for (const over of [{link: 'offline'}, {link: 'connecting'}, {fields: null}, {needs: null}, {form: {held: false}}]) assert.equal(maySend(open(over)), false, JSON.stringify(over));
});

test('a press our server did not make can be made again; one it refused goes to the computer', () => {
  for (const reason of ['not_pressed', 'not_a_button', 'reserve_failed', 'not_taken']) assert.equal(maySend(pressed('idle', reason)), true, reason);
  assert.equal(screenOf(pressed('idle', 'a_new_word')), 'computer');
  assert.equal(screenOf(pressed('refused', 'blocked_status')), 'refused');
});

test('a check that stands is shown first, also after a send nobody confirmed; an answer of the person ends it', () => {
  const check = {held: true, check: true};
  assert.equal(screenOf(open({form: check, press: {state: 'sent', reason: 'moved_on'}})), 'form');
  assert.equal(screenOf(open({form: check, checkRefused: true})), 'check-refused');
  assert.equal(screenOf({...pressed('sent', 'moved_on'), said: 'sent'}), 'said-sent');
  assert.equal(screenOf({...pressed('sent', 'moved_on'), said: 'not_sent'}), 'said-not');
});

test('a check has refused our server only after two minutes the person could work on it, did, and rested', () => {
  const stands = over => open({form: {held: true, check: true}, checkFrom: 1000, touched: 5000, checkRefused: false, ...over}), late = 1000 + 121_000;
  assert.equal(refusedCheck(stands(), late), true);
  assert.equal(refusedCheck(stands(), 1000 + 119_000), false, 'not yet two minutes');
  assert.equal(refusedCheck(stands({touched: late - 5000}), late), false, 'still at it');
  assert.equal(refusedCheck(stands({touched: 0}), late), false, 'never tried');
  assert.equal(refusedCheck(stands({needs: {left: [{label: 'Years'}]}}), late), false, 'questions come first');
  assert.equal(refusedCheck(stands({checkFrom: 0}), late), false);
});

test('the form\'s own column fills the phone, and the picture never leaves its frame', () => {
  const {zoom, panX} = fitted({x: 0.25, w: 0.5}, 390);
  assert.ok(0.25 * 390 * zoom + panX >= 0 && 0.75 * 390 * zoom + panX <= 390 && zoom > 1.8);
  assert.deepEqual(fitted(null, 390), {zoom: 1, panX: 0});
  for (const area of [{x: 0, w: 1}, {x: 0.9, w: 0.1}, {x: 0, w: 0.05}]) { const fit = fitted(area, 390); assert.ok(fit.panX <= 0 && fit.panX >= 390 - 390 * fit.zoom - 0.01, JSON.stringify(area)); }
});

test('a box nobody ticked never reads as "Yes" (it may be a consent the person did not give), and an empty answer never as "Filled in"', () => {
  assert.equal(words({type: 'tick', value: ''}), '');
  assert.equal(words({type: 'tick', value: 'yes'}), 'Yes');
  assert.equal(words({type: 'choice', value: '', options: [{value: '0', text: 'Small'}]}), '');
  assert.equal(words({type: 'page', value: '', filled: true}), 'Filled in', 'its answer is not read out');
  assert.equal(words({type: 'page', value: '', filled: false}), '');
});

test('the page loads nothing from another site and writes no answer to a log or to the phone', () => {
  const read = name => readFileSync(new URL(`../../../web/public/${name}`, import.meta.url), 'utf8'), code = read('ready-form.js');
  assert.doesNotMatch(read('ready-form.html') + read('ready-form.css'), /(?:src|href)="https?:|url\(\s*['"]?https?:|@import/);
  assert.doesNotMatch(code, /console\.|localStorage|sessionStorage|innerHTML/);
});

test('a form the computer took ends the page, and what the person typed there is read back, never silently dropped', () => {
  assert.equal(screenOf(open({form: {held: false, taken: true}})), 'ended');
  assert.deepEqual(takenWords([]).rows, []);
  const said = takenWords([{label: 'Years', words: '5'}, {label: 'City', words: ''}]);
  assert.deepEqual(said.rows, ['Years: 5', 'City: cleared']);
  assert.match(said.text, /may not be on your computer/);
  assert.doesNotMatch(takenWords([]).text, /typed/);
});
