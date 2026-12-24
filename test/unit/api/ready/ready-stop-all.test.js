// Guard: safety, money — the one switch must stop every run on our servers at once, the owner's own too, let no Send start after it, and never lose or repeat a Send that may already be out.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readyToken} from '../../../../api/ready.js';
import {startAgain, stateOfAll, stopAll} from '../../../../api/ready-stop-all.js';
import {tick} from '../../../../api/ready-tick.js';
import {ME, OTHER, auto, begun, call, fill, job, later, now, trial} from './held-trial.js';

const bearer = async (w, id) => ({headers: {authorization: `Bearer ${await readyToken(w.e, id)}`}});
const rows = w => w.e.STATS.db.prepare('SELECT job, state, wall FROM ready_jobs ORDER BY job').all().map(row => ({...row}));
const step = async (w, id, one = 'j1') => call(w.e, 'POST', 'progress', {job: one, step: 'filling', n: 1}, await bearer(w, id));
const send = async (w, id, one = 'j1') => call(w.e, 'POST', 'reserve', {job: one}, await bearer(w, id));

test('stopped: nothing new is taken or started, and a waiting run ends with its job given back', async () => {
  const w = trial(ME), waiting = await call(w.e, 'POST', 'batch', fill());
  assert.equal(waiting.status, 200);
  assert.deepEqual(await stopAll(w.e, now), {at: now.toISOString(), runs: 1, pressed: 0, failed: 0});
  assert.deepEqual(rows(w), [{job: 'j1', state: 'stopped', wall: 'stopped_all'}]);
  assert.equal((await tick(w.e, later(5))).started, 0);
  const refused = await call(w.e, 'POST', 'batch', fill([job('j2')], '2026-12-14T17:00'));
  assert.deepEqual([refused.status, refused.code], [503, 'off'], 'the app keeps the job on the computer');
  assert.equal((await call(w.e, 'POST', 'again', {job: 'j1'})).ok, false, 'nor filled again');
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_locks').get().n, 0, 'no job stays with a server');
});

test('stopped: a run at work ends at its next step, also when its row could not be ended with the others', async () => {
  const w = trial(ME), {batch} = await call(w.e, 'POST', 'batch', fill());
  await tick(w.e, now);
  assert.equal((await step(w, batch)).stop, false);
  w.e.STATS.db.prepare('INSERT INTO ready_stop (id, at) VALUES (1, ?)').run(now.toISOString());   // only the switch: the moment before the runs are ended
  assert.equal((await step(w, batch)).stop, true);
  assert.equal(rows(w)[0].state, 'stopped');
  assert.equal((await stateOfAll(w.e)).now.running, 0);
});

test('stopped: no Send starts; one that may be out is left for its result, and counted', async () => {
  const w = trial(ME), {batch} = await call(w.e, 'POST', 'batch', auto([job('j1'), job('j2')]));
  await tick(w.e, now);
  await step(w, batch);
  assert.equal((await send(w, batch, 'j1')).ok, true);
  const done = await stopAll(w.e, now);
  assert.deepEqual([done.runs, done.pressed], [1, 1]);
  assert.deepEqual(rows(w).map(row => [row.job, row.state]), [['j1', 'filling'], ['j2', 'stopped']]);
  assert.equal((await send(w, batch, 'j2')).ok, false);
  assert.equal((await step(w, batch, 'j1')).stop, false, 'it goes on to say what became of its Send');
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 1);
});

test('a form kept open for its person stays open; only its Send waits', async () => {
  const w = await begun(ME), {id} = w.e.STATS.db.prepare('SELECT id FROM ready_batches').get(), attempt = crypto.randomUUID();
  await stopAll(w.e, now);
  assert.equal(w.held(), 1);
  const press = async () => call(w.e, 'POST', 'reserve', {job: 'j1', attempt}, await bearer(w, id));
  const said = async () => (await call(w.e, 'GET', 'form?job=j1')).form;
  assert.deepEqual([(await said()).held, (await said()).paused], [true, true], 'its person reads why Send waits');
  assert.deepEqual([(await press()).status, w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n], [503, 0]);
  await startAgain(w.e);
  assert.equal((await said()).paused, undefined);
  assert.equal((await press()).ok, true);
});

test('it reaches every install, the owner\'s own too; switched on again only new runs start', async () => {
  const w = trial(ME, {READY_OWNER: OTHER, READY_CLOUD: 'off'});
  for (const [install, jobs] of [[ME, [job()]], [OTHER, [job('j9', 'https://jobs.example.test/9')]]]) assert.equal((await call(w.e, 'POST', 'batch', fill(jobs), {install})).status, 200);
  const done = await stopAll(w.e, now);
  assert.equal(done.runs, 2);
  assert.deepEqual([await stopAll(w.e, later(1)), (await stateOfAll(w.e)).stopped], [{at: now.toISOString(), runs: 0, pressed: 0, failed: 0}, {at: now.toISOString(), runs: 2, pressed: 0}], 'pressed twice: the first time stands');
  await startAgain(w.e);
  assert.equal((await tick(w.e, later(5))).started, 0, 'what was stopped stays stopped');
  assert.equal((await call(w.e, 'POST', 'batch', fill([job('j3')], '2026-12-14T17:00'))).status, 200);
});

test('the switch\'s table not there yet: all goes on; a database that does not answer: no Send', async () => {
  const w = trial(ME);
  w.e.STATS.db.exec('DROP TABLE ready_stop');
  const {batch, status} = await call(w.e, 'POST', 'batch', auto());
  assert.equal(status, 200);
  await tick(w.e, now); await step(w, batch);
  const prepare = w.e.STATS.prepare;
  w.e.STATS.prepare = text => { if (/ready_stop/.test(text)) throw new Error('D1 is away'); return prepare(text); };
  assert.equal((await send(w, batch)).ok, false);
  w.e.STATS.prepare = prepare;
  assert.equal((await send(w, batch)).ok, true);
});
