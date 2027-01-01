// Guard: safety, money, privacy — without it a real employer's filled form, with a person's CV and answers, could be held on our servers for anyone but the owner, past its day's count, or while a computer could send the same job again.
// Owner, 1 Jan 2027 (the phone's Apply, relayed by the Coordinator session): the owner's install only; off. Everyone here is made up.
import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {erase} from '../../../../api/ready-erase.js';
import {ready, readyToken} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';
import {heldFor} from '../../../../api/ready-held-press.js';
import {MAX_HOLDS_DAY, sendGaps} from '../../../../shared/ready-hold-real.js';
import {ME, OTHER, RUN, SITE, begun, call, fill, job, later, now, trial} from './held-trial.js';

const REAL = {READY_OWNER: ME, READY_HOLD_REAL: ME};
const posting = (id = 'j1') => job(id, `https://jobs.example.test/${id}`);
beforeEach(() => { sendGaps.closed = true; });
afterEach(() => { sendGaps.closed = false; });
/** One real run of `jobs`, sent by `install` and started. */
async function started(extra = REAL, {install = ME, jobs = [posting()], run = RUN, w = trial('', extra)} = {}) {
  const made = await call(w.e, 'POST', 'batch', fill(jobs, run), {install});
  assert.equal(made.status, 200, made.error);
  await tick(w.e, now);
  return Object.assign(w, {batch: made.batch});
}

test('the owner\'s real form is held, and is theirs to open', async () => {
  const w = await started();
  assert.deepEqual([w.e.queue[0].hold, w.held()], [true, 1]);
  await w.finish(w.batch);
  assert.deepEqual(await heldFor(w.e, ME, 'j1', later(5)), {id: w.batch});
});

test('not held: gaps still open, the setting empty or naming another, not the owner, the switch off, or two forms in a run', async () => {
  for (const [why, extra, options] of [['empty', {...REAL, READY_HOLD_REAL: ''}], ['other named', {...REAL, READY_HOLD_REAL: OTHER}], ['not the owner', {READY_OWNER: OTHER, READY_HOLD_REAL: ME}],
    ['switch off', {...REAL, READY_HOLD: 'off'}], ['two forms', REAL, {jobs: [posting(), posting('j2')]}], ['another person', REAL, {install: OTHER}]]) {
    const w = await started(extra, options);
    assert.deepEqual([w.e.queue[0].hold, w.held()], [undefined, 0], why);
  }
  sendGaps.closed = false;
  assert.equal((await started()).held(), 0, 'gaps open');
});

test(`at most ${MAX_HOLDS_DAY} real forms are held in 24 hours`, async () => {
  const w = trial('', REAL);
  for (let i = 0; i <= MAX_HOLDS_DAY; i++) await started(REAL, {w, jobs: [posting(`j${i}`)], run: `2026-12-14T08:0${i}`});
  assert.equal(w.e.queue.filter(message => message.hold).length, MAX_HOLDS_DAY);
});

test('every way of ending and deleting closes a held real form', async () => {
  const ends = {'switch off': e => { e.READY_HOLD = 'off'; }, 'setting emptied': e => { e.READY_HOLD_REAL = ''; }, 'gaps open': () => { sendGaps.closed = false; },
    'all off': e => { e.READY_TO_SEND = 'off'; }, erased: e => erase(e, ME, later(3))};
  for (const [why, change] of Object.entries(ends)) {
    sendGaps.closed = true;
    const w = await started();
    await w.finish(w.batch);
    await tick(w.e, later(2));
    assert.equal(w.held(), 1, `${why}: stays until then`);
    await change(w.e);
    await tick(w.e, later(5));
    assert.deepEqual([w.held(), w.closed.includes('/close'), await heldFor(w.e, ME, 'j1', later(6))], [0, true, null], why);
  }
});

test('the day is counted from when each hold began, not from its upload, and the cost shows as it grows', async () => {
  const w = await started({...REAL, READY_HOLD_REAL_HOURS: '4'});
  await w.finish(w.batch);
  await tick(w.e, later(60));
  const cost = () => w.e.STATS.db.prepare("SELECT usd FROM ai_cost_runs WHERE job = 'ready-hold'").get().usd;
  assert.ok(cost() > 0.04 && cost() < 0.05, `one hour: ${cost()}`);
  await tick(w.e, later(120));
  assert.ok(cost() > 0.08 && cost() < 0.09, `two hours: ${cost()}`);
  w.e.STATS.db.prepare('UPDATE ready_batches SET created_at = ?').run('2026-12-01T00:00:00.000Z');   // uploaded long before it started
  w.e.STATS.db.prepare("UPDATE ready_batches SET held = 2").run();
  const {HOLDS_COUNTED} = await import('../../../../shared/ready-hold-real.js');
  const count = at => w.e.STATS.db.prepare(`SELECT ${HOLDS_COUNTED} AS n`).get(ME, new Date(at.getTime() - 86400_000 + 3 * 3600_000).toISOString()).n;
  assert.deepEqual([count(later(23 * 60)), count(later(25 * 60))], [1, 0]);
});

test('a real form stays open 1 hour unless set longer, and is then closed by us', async () => {
  for (const [hours, open, shut] of [[undefined, 55, 80], ['4', 200, 260]]) {
    const w = await started({...REAL, ...(hours && {READY_HOLD_REAL_HOURS: hours})});
    await w.finish(w.batch);
    await tick(w.e, later(open));
    assert.deepEqual([w.held(), w.closed], [1, []], `${hours}: still open`);
    const usd = w.e.STATS.db.prepare("SELECT usd FROM ai_cost_runs WHERE job = 'ready-hold'").get().usd;
    assert.ok(Math.abs(usd - open * 60 * 12 / 1e6) < 1e-6, `${hours}: costed to now (${usd})`);
    await tick(w.e, later(shut));
    assert.deepEqual([w.held(), w.closed, await heldFor(w.e, ME, 'j1', later(shut))], [0, ['/close'], null], `${hours}: closed`);
  }
});

test('a fill that takes 80 minutes is not closed in the middle, and then its person has the whole hour', async () => {
  const w = await started();
  await tick(w.e, later(75));
  assert.deepEqual([w.held(), w.closed], [1, []], 'still filling');
  const headers = {authorization: `Bearer ${await readyToken(w.e, w.batch)}`};
  const result = await ready(new Request(`${SITE}/api/ready/result`, {method: 'POST', headers, body: JSON.stringify({job: 'j1', state: 'prepared', filled: 5, left: 0, ms: 1000, costMicro: 12})}), w.e, later(80));
  assert.equal(result.status, 200);
  const shown = await call(w.e, 'GET', 'form?job=j1');
  assert.equal(shown.form.until, later(140).toISOString(), 'what the person is told is when it closes');
  await tick(w.e, later(135));
  assert.deepEqual([w.held(), w.closed], [1, []]);
  await tick(w.e, later(141));
  assert.deepEqual([w.held(), w.closed], [0, ['/close']]);
});
