// Guard: safety, money, privacy — without it a filled form could be held on our servers for a person, for an employer's page or past its money, or a fault of the held forms could stop someone's night.
// Coordinator 27's four conditions for the trial in production (owner, 21 Dec 2026: "Let's go directly in production and test this in production"). Everyone here is made up.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, readyToken, sweep} from '../../../../api/ready.js';
import {erase} from '../../../../api/ready-erase.js';
import {fillAgain} from '../../../../api/ready-again.js';
import {endHolds} from '../../../../api/ready-hold.js';
import {tick} from '../../../../api/ready-tick.js';
import {ME, OTHER, SITE, TAG, begun, call, fill, job, later, now, trial} from './held-trial.js';

test('nobody named, or a list that cannot be read: no form is held, for anyone', async () => {
  for (const list of [undefined, null, '', ' ', 'closed', 'on', '*', `${ME},*`]) {
    const w = trial(list);
    for (const [install, employer] of [[ME, 'acme'], [OTHER, 'bolt']]) assert.equal((await call(w.e, 'POST', 'batch', fill([{...job(), url: `https://jobs.example.test/${employer}/1`}]), {install})).status, 200);
    await tick(w.e, now);
    assert.deepEqual([w.e.queue.length, w.e.queue.some(message => 'hold' in message), w.held()], [2, false, 0], String(list));
  }
  const w = trial(ME);
  await call(w.e, 'POST', 'batch', fill([{...job(), url: 'https://jobs.example.test/1'}]), {install: OTHER});
  await tick(w.e, now);
  assert.deepEqual(w.e.queue.map(message => message.hold), [undefined], 'someone else while the test install is named');
});

test('only our own form, asked by the server: refused at the hand-over, and a run handed over before its install was named is filled but not held', async () => {
  const w = trial(ME);
  for (const url of ['https://jobs.example.test/1', `https://www.jobadabra.top.example.test/api/ready/form/j1-${TAG}`, `${SITE}/api/ready/form/j1`, `${SITE}/pricing`]) assert.equal((await call(w.e, 'POST', 'batch', fill([job('j1', url)]))).code, 'test-form', url);
  const early = trial('');
  assert.equal((await call(early.e, 'POST', 'batch', fill([job(), {...job('j2'), url: 'https://jobs.example.test/1'}]))).status, 200);
  early.e.READY_TEST_INSTALLS = ME;
  await tick(early.e, now);
  assert.deepEqual([early.e.queue.length, early.e.queue[0].hold, early.held()], [1, undefined, 0]);
});

test('a held form closes by itself when the switch goes off, the money limit is reached, the install is no longer named, or Ready to send goes off; until then it stays', async () => {
  const w = await begun();
  assert.deepEqual([w.e.queue[0].hold, w.held(), w.closed], [true, 1, []]);
  await tick(w.e, later(5));
  assert.deepEqual([w.held(), w.closed], [1, []], 'nothing changed: it stays');
  const ends = {off: e => { e.READY_HOLD = 'off'; }, gone: e => { delete e.READY_HOLD; }, limit: e => { e.READY_TEST_MAX_USD = '0.5'; }, spent: e => { e.STATS.db.exec('UPDATE ready_batches SET cost_micro = 3000000'); },
    unnamed: e => { e.READY_TEST_INSTALLS = 'closed'; }, 'all off': e => { e.READY_TO_SEND = 'off'; }};
  for (const [why, change] of Object.entries(ends)) {
    const one = await begun();
    change(one.e);
    await tick(one.e, later(5));
    assert.deepEqual([one.closed, one.held()], [['/close'], 0], why);
    await tick(one.e, later(10));
    assert.equal(one.closed.length, 1, `${why}: closed once`);
  }
});

// Codex on jobadabra-web #783: a close that reached the wrong, empty server was refused there and read as closed, so the real one ran on.
test('only the form\'s own server can say it is closed: it is asked by name, and a refusal is asked again', async () => {
  const w = await begun();
  w.e.READY_HOLD = 'off';
  w.reply = () => new Response('', {status: 401});
  await tick(w.e, later(5));
  assert.deepEqual([w.named, w.held()], [[true], 1]);
  w.reply = () => Response.json({ok: true});
  await tick(w.e, later(10));
  assert.deepEqual([w.named, w.held()], [[true, true], 0]);
});

test('erased while its server does not answer: asked again until it is closed; Fill again starts no second server meanwhile', async () => {
  const w = await begun(), e = w.e;
  w.reply = () => { throw new Error('away'); };
  assert.equal((await fillAgain(e, ME, 'j1', later(5))).status, 502);
  await erase(e, ME, later(6));
  await tick(e, later(10));
  assert.deepEqual([w.named, w.held(), e.queue.length], [[true, true, true], 1, 1]);
  w.reply = () => Response.json({ok: true});
  await tick(e, later(15));
  assert.deepEqual([w.closed.length, w.held()], [4, 0]);
});

test('a close that did not arrive is tried again; a server already gone counts as closed', async () => {
  const w = await begun();
  w.e.READY_HOLD = 'off';
  for (const [reply, closes, held] of [[() => { throw new Error('unreachable'); }, 1, 1], [() => new Response('', {status: 500}), 2, 1], [() => new Response('', {status: 410}), 3, 0]]) {
    w.reply = reply;
    await tick(w.e, later(5 * closes));
    assert.deepEqual([w.closed.length, w.held()], [closes, held]);
  }
});

test('the run\'s own time limit leaves a filled form open; a run that filled nothing is closed there', async () => {
  for (const [state, closes] of [['prepared', 0], ['partial', 0], ['filling', 1]]) {
    const w = await begun();
    w.e.STATS.db.prepare('UPDATE ready_jobs SET state = ?').run(state);
    w.e.STATS.db.exec("UPDATE ready_batches SET state = 'capped', finished_at = NULL");
    assert.equal((await tick(w.e, later(12 * 60))).finished, 1, state);
    assert.equal(w.closed.length, closes, state);
  }
});

// Codex on jobadabra-web #783: the daily clean-up counts from when a run was sent, so one sent 12 hours early lost its form 12 hours into its own day.
test('a run sent 12 hours before it starts: what was sent is deleted after a day, the open form stays for its own 24 hours, then its rows go too', async () => {
  const w = await begun(), e = w.e, [{id}] = e.STATS.db.prepare('SELECT id FROM ready_batches').all();
  const left = () => [e.HOSTED_STATE.m.size, e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_jobs WHERE cleared_at IS NULL').get().n, w.closed.length];
  e.STATS.db.prepare('UPDATE ready_batches SET created_at = ?').run(later(-12 * 60).toISOString());
  assert.deepEqual(left(), [1, 1, 0]);
  for (const hours of [13, 23.9]) {
    await tick(e, later(hours * 60)); await sweep(e, later(hours * 60));
    assert.deepEqual(left(), [0, 1, 0], `${hours} h`);
  }
  assert.equal((await fillAgain(e, ME, 'j1', later(13 * 60))).status, 410, 'nothing left to fill it from: the open form is not closed for it');
  await tick(e, later(24.5 * 60)); await sweep(e, later(24.5 * 60));
  assert.deepEqual([left(), w.held(), e.STATS.db.prepare('SELECT state FROM ready_batches WHERE id = ?').get(id).state], [[0, 0, 1], 0, 'deleted']);
});

test('a server that takes the close and never answers holds nobody up: given up after its limit, still marked open, closed on a later tick', {timeout: 5000}, async () => {
  const w = await begun();
  w.e.READY_HOLD = 'off';
  w.reply = () => new Promise(() => {});
  assert.equal(await endHolds(w.e, later(5), true, {closeMs: 20}), 0);
  assert.deepEqual([w.closed.length, w.held()], [1, 1]);
  w.reply = () => Response.json({ok: true});
  await tick(w.e, later(10));
  assert.deepEqual([w.closed.length, w.held()], [2, 0]);
});

// Codex on jobadabra-web #783: the same run id reached the object that had ended, which never starts twice, so the form stayed queued until its time was up.
test('Fill again on a held form: its server closes and the new fill goes to one of the usual kind, closed at its end; the held day stays counted once', async () => {
  const w = await begun();
  const e = w.e, [{id}] = e.STATS.db.prepare('SELECT id FROM ready_batches').all();
  assert.equal((await fillAgain(e, ME, 'j1', later(10))).status, 202);
  assert.deepEqual([w.closed, e.queue.map(message => [message.batch, message.hold]), w.held()], [['/close'], [[id, true], [id, undefined]], 0]);
  await w.finish(id);
  assert.deepEqual(w.closed, ['/close', '/close']);
  assert.equal(Math.round((await call(e, 'GET', 'caught')).costUsd * 100) / 100, 1.04);
});

// Codex on jobadabra-web #783: the mark stayed when the queue refused the run, so a day nobody held was charged for good.
test('a run the queue refused holds nothing and costs no day; the next tick holds it', async () => {
  const w = trial(ME), send = w.e.READY_QUEUE.send;
  await call(w.e, 'POST', 'batch', fill());
  w.e.READY_QUEUE.send = async () => { throw new Error('queue down'); };
  assert.equal((await tick(w.e, now)).started, 0);
  assert.deepEqual([w.held(), (await call(w.e, 'GET', 'caught')).costUsd], [0, 0]);
  w.e.READY_QUEUE.send = send;
  assert.equal((await tick(w.e, later(5))).started, 1);
  assert.deepEqual([w.held(), w.e.queue.at(-1).hold], [1, true]);
});

// Codex on jobadabra-web #783: a run taken while the switch was off had reserved no day, and got one as it started.
test('the switch goes on after a run was taken: it is held only when its day still fits the money limit', async () => {
  for (const [spent, held] of [[1_900_000, 1], [2_500_000, 0]]) {
    const w = trial(ME, {READY_HOLD: 'off'}), old = await call(w.e, 'POST', 'batch', fill([job('j0')], '2026-12-14T07:00'));
    w.e.STATS.db.prepare("UPDATE ready_batches SET state = 'finished', cost_micro = ? WHERE id = ?").run(spent, old.batch);
    assert.equal((await call(w.e, 'POST', 'batch', fill())).status, 200);
    w.e.READY_HOLD = 'on';
    assert.equal((await tick(w.e, now)).started, 1, 'it runs either way');
    assert.deepEqual([w.held(), !!w.e.queue[0].hold], [held, !!held], String(spent));
  }
});

// Codex on jobadabra-web #783: every old scheduled run was counted as a held day, so two of them refused the first real trial.
test('only a form that was held costs its day: runs taken back or filled before the switch cost none, one waiting to start is reserved, and an ended hold stays counted', async () => {
  const cost = async e => { const got = await call(e, 'GET', 'caught'); return [Math.round(got.costUsd * 100) / 100, Math.round(got.stillOpenUsd * 100) / 100]; };
  const w = trial(ME, {READY_HOLD: 'off'});
  for (const hour of ['05', '06', '07']) await call(w.e, 'POST', 'batch', fill([job(`j${hour}`)], `2026-12-14T${hour}:00`));
  w.e.STATS.db.exec("UPDATE ready_batches SET state = 'finished', deleted_at = '2026-12-14T05:00:00Z'");
  w.e.READY_HOLD = 'on';
  assert.deepEqual(await cost(w.e), [0, 0]);
  const made = await call(w.e, 'POST', 'batch', fill());
  assert.deepEqual([made.status, await cost(w.e)], [200, [0, 2.04]], 'its fill and its day are reserved');
  await tick(w.e, now);
  await w.finish(made.batch);
  assert.deepEqual(await cost(w.e), [1.04, 0]);
  w.e.READY_HOLD = 'off';
  await tick(w.e, later(5));
  assert.deepEqual([w.held(), await cost(w.e)], [0, [1.04, 0]], 'the money is spent');
});

test('a fault of the held forms stops no run: without its column a person\'s run is taken, filled and closed as before; only the test install waits', async () => {
  const w = trial(ME), broken = w.e.STATS.prepare;
  w.e.STATS.prepare = text => { if (/held/.test(text)) throw new Error('no such column: held'); return broken(text); };
  await assert.rejects(call(w.e, 'POST', 'batch', fill()), /held/);
  const made = await call(w.e, 'POST', 'batch', fill([{...job(), url: 'https://jobs.example.test/1'}]), {install: OTHER});
  assert.deepEqual(await tick(w.e, now), {started: 1, finished: 0});
  assert.equal(w.e.queue.some(message => 'hold' in message), false);
  assert.equal((await w.finish(made.batch)).status, 200);
  assert.deepEqual(w.closed, ['/close']);
});

// Why (31 Dec 2026, read in the code): a phone page already open went on taking words after the computer had the job; they reached nobody.
const take = (w, id) => call(w.e, 'POST', 'lock', {job: id, do: 'take'});
const formNow = (w, id = 'j1') => call(w.e, 'GET', `form?job=${id}`);

test('the computer takes the job of a held form: its server is closed at once, and the form says the computer has it', async () => {
  const w = await begun();
  assert.equal((await formNow(w)).form.taken, undefined);
  assert.equal((await take(w, 'j1')).status, 200);
  assert.deepEqual([w.closed, w.held()], [['/close'], 0]);
  const {form} = await formNow(w);
  assert.deepEqual([form.held, form.taken, form.ended], [false, true, 'not_held']);
});

test('a close that fails leaves the take standing, and the tick closes the server', async () => {
  const w = await begun();
  w.reply = () => { throw new Error('away'); };
  assert.equal((await take(w, 'j1')).status, 200);
  assert.equal(w.held(), 1);
  assert.equal((await formNow(w)).form.taken, true);
  w.reply = () => Response.json({ok: true});
  await tick(w.e, later(5));
  assert.equal(w.held(), 0);
});

test('a server that still holds another job of the person stays open; the taken one alone is over', async () => {
  const w = trial(ME), made = await call(w.e, 'POST', 'batch', fill([job(), job('j2')]));
  await tick(w.e, now);
  for (const id of ['j1', 'j2']) await call(w.e, 'POST', 'result', {job: id, state: 'prepared', filled: 5, left: 0, ms: 1000, costMicro: 12}, {headers: {authorization: `Bearer ${await readyToken(w.e, made.batch)}`}});
  assert.equal((await take(w, 'j1')).status, 200);
  await tick(w.e, later(5));
  assert.deepEqual([w.closed, w.held()], [[], 1]);
  assert.deepEqual([(await formNow(w)).form.taken, (await formNow(w, 'j2')).form.held], [true, true]);
});

test('a fault in asking who has the job stops nothing: the tick goes on, and the phone still gets its form', async t => {
  const w = await begun(), prepare = w.e.STATS.prepare.bind(w.e.STATS), logged = t.mock.method(console, 'error', () => {});
  const away = pattern => sql => pattern.test(sql) ? {bind: () => ({first: async () => { throw new Error('away'); }})} : prepare(sql);   // fails when run, as a database does
  w.e.STATS.prepare = away(/^SELECT 1 AS yes WHERE EXISTS /);
  await tick(w.e, later(5));
  assert.deepEqual([w.closed, w.held(), logged.mock.calls.filter(each => /away/.test(each.arguments.join(' '))).length], [[], 1, 0], 'the other held forms are still looked at');
  w.e.STATS.prepare = prepare;
  await take(w, 'j1');
  w.e.STATS.prepare = away(/^SELECT EXISTS /);
  const got = await formNow(w);
  assert.deepEqual([got.status, got.form.held, got.form.taken], [200, false, undefined]);
});
