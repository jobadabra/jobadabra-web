// Guard: privacy — the app is never told "not sent" about a press the site cannot account for, and only fixed words are kept.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, readyToken} from '../../../../api/ready.js';
import {endHolds} from '../../../../api/ready-hold.js';
import {withdraw} from '../../../../api/ready-consent.js';
import {ME, OTHER, SITE, begun, call, later, now} from './held-trial.js';

const UUID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const bearer = async w => ({authorization: `Bearer ${await readyToken(w.e, w.e.STATS.db.prepare('SELECT id FROM ready_batches').get().id)}`});
const form = (w, who = ME) => call(w.e, 'GET', 'form?job=j1', undefined, {install: who});
const press = async (w, body) => call(w.e, 'POST', 'press', {job: 'j1', ...body}, {headers: await bearer(w)});

test('a held form says so to its own person, and nothing about it to another', async () => {
  const w = await begun(), mine = await form(w), theirs = await form(w, OTHER);
  assert.deepEqual([mine.status, mine.form.held, mine.form.ended, mine.press.state, mine.form.check], [200, true, '', 'idle', false]);
  assert.ok(Date.parse(mine.form.until) > now.getTime());
  assert.deepEqual([theirs.status, theirs.form.held, theirs.form.ended, theirs.form.until], [200, false, 'not_held', null]);
});

test('what the server reports is read back with the view closed; a check alone keeps the press; other words are refused', async () => {
  const w = await begun();
  assert.equal((await press(w, {state: 'sent', reason: 'answered', confirmed: true})).status, 200);
  assert.equal((await press(w, {check: true})).status, 200);
  const got = await form(w);
  assert.deepEqual([got.press.state, got.press.reason, got.press.confirmed, got.form.check], ['sent', 'answered', true, true]);
  for (const reason of ['moved_on', 'form_open']) {
    assert.equal((await press(w, {state: 'sent', reason})).status, 200);
    assert.equal((await press(w, {check: false})).status, 200);
    const now = await form(w);
    assert.deepEqual([now.press.state, now.press.reason, now.press.confirmed, now.form.check], ['sent', reason, false, false], 'never told as confirmed; a solved check is gone');
  }
  for (const body of [{state: 'done'}, {state: 'idle', reason: 'a long sentence about someone'}, {check: 'yes'}]) assert.equal((await press(w, body)).status, 400, JSON.stringify(body));
  assert.equal((await call(w.e, 'POST', 'press', {job: 'j1', check: true}, {headers: {authorization: 'Bearer RR1.x.y'}})).status, 401);
});

test('a hold that ended says why, to the person and to a late press', async () => {
  const w = await begun();
  await endHolds(w.e, later(25 * 60), true);
  assert.equal((await form(w)).form.ended, 'hold_over');
  assert.deepEqual(await call(w.e, 'POST', 'reserve', {job: 'j1', attempt: UUID}, {headers: await bearer(w)}), {status: 409, ok: false, error: 'hold_over'});
  const lost = await begun();
  lost.form = {ended: 'lost', began: 0, endedAt: 60_000};
  await endHolds(lost.e, later(10), true);
  assert.equal((await form(lost)).form.ended, 'server_stopped');
  const off = await begun();
  off.e.READY_HOLD = 'off';
  assert.equal((await form(off)).form.ended, 'not_held');
});

test('a yes taken back says so and drops what was kept about the press', async () => {
  const w = await begun();
  await press(w, {state: 'idle', reason: 'not_taken'});
  await withdraw(w.e, ME, now);
  const got = await form(w);
  assert.deepEqual([got.form.held, got.form.ended, got.press.state], [false, 'consent_withdrawn', 'idle']);
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_held_press').get().n, 0);
});

test('an attempt taken and never accounted for asks the person, never "not sent"', async () => {
  const w = await begun();
  assert.equal((await call(w.e, 'POST', 'reserve', {job: 'j1', attempt: UUID}, {headers: await bearer(w)})).status, 200);
  assert.equal((await form(w)).press.state, 'asking');
  await press(w, {state: 'asking'});
  await endHolds(w.e, later(25 * 60), true);
  const got = await form(w);
  assert.deepEqual([got.press.state, got.press.reason, got.press.confirmed], ['sent', 'no_answer', false]);
});

test('a held form\'s server may ask the AI after its run ended, never after the hold, and never past the run\'s cap', async () => {
  const w = await begun(), headers = await bearer(w), row = () => w.e.STATS.db.prepare('SELECT * FROM ready_batches').get();
  const ask = async at => (await ready(new Request(`${SITE}/api/ready/ai`, {method: 'POST', headers, body: '{}'}), w.e, at)).status;
  assert.notEqual(row().state, 'running', 'the run has ended');
  assert.equal(await ask(later(5 * 60)), 400, 'let in: an empty call is then refused as a bad call');
  assert.equal(await ask(later(25 * 60)), 401);
  w.e.STATS.db.exec("UPDATE ready_batches SET state = 'capped'");
  assert.equal(await ask(later(5 * 60)), 402);
});
