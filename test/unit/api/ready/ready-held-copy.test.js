// Guard: safety, privacy — without it a form could close while its Send is on its way (and a second one follow), or our copy of a person's answers stay after the app said it can go.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, readyToken} from '../../../../api/ready.js';
import {keptKey} from '../../../../api/ready-kept.js';
import {ME, OTHER, SITE, begun, keyOf, later, now} from './held-trial.js';

const A = '11111111-aaaa-4bbb-8ccc-000000000001', B = '11111111-aaaa-4bbb-8ccc-000000000002';
const post = async (w, path, body, headers, at) => {
  const got = await ready(new Request(`${SITE}/api/ready/${path}`, {method: 'POST', headers, body: JSON.stringify(body)}), w.e, at);
  return {status: got.status, ...(await got.json())};
};
const done = async (w, word, at = now, install = ME) => post(w, 'form', {job: 'j1', done: word}, await keyOf(install), at);
const lock = async (w, body, at = now) => post(w, 'lock', {job: 'j1', ...body}, await keyOf(ME), at);
const token = async w => ({authorization: `Bearer ${await readyToken(w.e, w.e.STATS.db.prepare('SELECT id FROM ready_batches').get().id)}`});
const server = async (w, path, body, at = now) => post(w, path, {job: 'j1', ...body}, await token(w), at);
const files = w => [...w.e.HOSTED_STATE.m.keys()].filter(key => key.startsWith(`ready/${ME}/`)).length;
const holder = w => { const {owner, until} = w.e.STATS.db.prepare("SELECT owner, until FROM ready_locks WHERE job = 'j1'").get(); return [owner, !!until]; };
/** A held form with its page kept, and the server's lock on the job as a real fill leaves it. */
async function held() {
  const w = await begun(), {id} = w.e.STATS.db.prepare('SELECT id FROM ready_batches').get();
  w.e.STATS.db.prepare("INSERT INTO ready_locks (install, job, owner, turn, batch, until, at) VALUES (?, 'j1', 'server', 7, ?, ?, ?)").run(ME, id, later(24 * 60).toISOString(), now.toISOString());
  await w.e.HOSTED_STATE.put(keptKey(ME, 'handoff', id, 'j1'), new TextEncoder().encode('the sealed page'));   // as the fill left it
  assert.ok(files(w) >= 2, 'the batch and the page');
  return w;
}

test('kept, sent and cancelled each close the form, delete everything kept of it and give the job back; said twice, the same answer', async () => {
  for (const word of ['kept', 'sent', 'cancelled']) {
    const w = await held();
    assert.equal((await lock(w, {do: 'take'})).error, 'server');
    assert.equal((await done(w, word)).status, 200, word);
    assert.deepEqual([files(w), w.closed.filter(path => path === '/close').length], [0, 1], word);
    assert.notEqual((await server(w, 'reserve', {attempt: A})).status, 200, 'the closed form can send nothing');
    assert.equal((await lock(w, {do: 'take'})).status, 200, word);
    assert.equal((await done(w, word)).status, 200, 'said again');
    assert.deepEqual(holder(w), ['computer', true], 'a late word leaves the computer\'s own lock alone');
  }
});

test('a press with no answer: kept waits for the person\'s word, whatever its age; their "No" or the page\'s refusal lets it go', async () => {
  const w = await held(), late = later(60);
  assert.equal((await server(w, 'reserve', {attempt: A})).status, 200);
  for (const at of [now, late]) assert.deepEqual(await done(w, 'kept', at), {status: 409, ok: false, error: 'asking'});
  assert.ok(files(w) >= 2, 'nothing was deleted');
  assert.equal((await lock(w, {do: 'take'}, late)).error, 'server');
  await server(w, 'press', {state: 'sent'}, late);
  assert.equal((await done(w, 'kept', late)).error, 'asking', 'pressed, and nobody knows');
  assert.equal((await lock(w, {do: 'answer', sent: false}, late)).status, 200);
  assert.equal((await done(w, 'kept', late)).status, 200);
  const {turn} = await lock(w, {do: 'take'}, late);
  assert.equal((await lock(w, {do: 'send', turn, attempt: B, person: true}, late)).status, 200);
  const missing = await held();
  await server(missing, 'reserve', {attempt: A});
  await server(missing, 'press', {state: 'idle', reason: 'not_taken'});
  assert.equal((await done(missing, 'kept')).status, 200, 'the page named what is missing: nothing went out');
  assert.equal((await lock(missing, {do: 'take'})).status, 200);
});

test('cancelled and sent wait only while the press may still get its answer; no second Send follows either', async () => {
  for (const word of ['cancelled', 'sent']) {
    const w = await held();
    await server(w, 'reserve', {attempt: A});
    assert.equal((await done(w, word, later(1))).error, 'asking', word);
    assert.equal((await done(w, word, later(3))).status, 200, word);
    assert.equal(files(w), 0);
    const {turn} = await lock(w, {do: 'take'}, later(3));
    assert.equal((await lock(w, {do: 'send', turn, attempt: B, person: true}, later(3))).error, 'already', word);
  }
});

test('only the person\'s own form and the three words; a file that stays is never told as deleted, and the next word deletes it', async () => {
  const w = await held();
  assert.equal((await done(w, 'kept', now, OTHER)).status, 200);
  assert.deepEqual([files(w) >= 2, w.held()], [true, 1], 'another install changes nothing');
  assert.equal((await done(w, 'gone')).status, 400);
  assert.equal((await post(w, 'form', {job: 'j1', done: 'kept'}, {}, now)).status, 401);
  const real = w.e.HOSTED_STATE.delete;
  w.e.HOSTED_STATE.delete = async key => { if ([key].flat().some(one => one.includes('/handoff/'))) throw new Error('store down'); return real(key); };
  await assert.rejects(done(w, 'kept'), /store down/);
  assert.equal(files(w), 1);
  w.e.HOSTED_STATE.delete = real;
  assert.equal((await done(w, 'kept')).status, 200);
  assert.equal(files(w), 0);
});
