// Guard: safety — without it our server could send an application that a computer of the account already sent, or a computer could send one our server did.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, readyToken} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';
import {ME, SITE, auto, call, fill, job, later, now} from './held-trial.js';
import {ACC, URL_KEY, MY_SECOND, ledger, mac, press, stats, withRealStore} from './handover-world.js';

const A = '11111111-aaaa-4bbb-8ccc-000000000001', C = '11111111-aaaa-4bbb-8ccc-000000000003', theirs = {person: true};
const named = {...job(), urlKey: URL_KEY}, AUTO = {READY_AUTO: 'on'};
const only = w => w.e.STATS.db.prepare('SELECT * FROM ready_batches').get();
const one = w => w.e.STATS.db.prepare('SELECT * FROM ready_jobs').get();
const post = async (w, path, body) => {
  const reply = await ready(new Request(`${SITE}/api/ready/${path}`, {method: 'POST', headers: {authorization: `Bearer ${await readyToken(w.e, only(w).id)}`}, body: JSON.stringify(body)}), w.e, now);
  return [reply.status, await reply.json()];
};
/** A filled form held for its person. */
async function heldForm(w, jobs = [named]) {
  Object.assign(w.e, {READY_HOLD: 'on', READY_CLOUD: 'on'});
  const made = await call(w.e, 'POST', 'batch', fill(jobs));
  await tick(w.e, now);
  await w.finish(made.batch);
}
/** A night of Full automation, started. */
async function night(w, jobs = [named]) {
  Object.assign(w.e, AUTO);
  assert.equal((await call(w.e, 'POST', 'batch', auto(jobs))).status, 200);
  await tick(w.e, now);
  await w.e.STATS.db.prepare("UPDATE ready_batches SET state = 'running'").run();
}
const held = async (w, attempt = A) => { const [status, body] = await post(w, 'reserve', {job: 'j1', attempt}); return [status, body.error || 'ok']; };
const nightPress = async w => { const [status, body] = await post(w, 'reserve', {job: 'j1'}); return [status, body.error || 'ok', body.attempt]; };
const result = (w, state, attempt) => post(w, 'result', {job: 'j1', task: 'auto', state, attempt, ms: 1, costMicro: 1});
// Their yes to the copy taken back: only the consent record changes, the ledger stays.
const takeBack = w => w.records.db.prepare("UPDATE store_consents SET withdrawn_at = ? WHERE account = ? AND kind = 'store'").run(now.toISOString(), ACC);
const real = (name, work) => test(name, () => withRealStore(work, ME));

real('a held form: after the person\'s press on our server, their computers do not send the job', async (w, store) => {
  await heldForm(w);
  assert.deepEqual(await held(w), [200, 'ok']);
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, C, theirs)).status, 409);
  assert.deepEqual(await held(w), [200, 'ok'], 'the same open form asking again after a lost answer');
});

real('a held form: a job a computer of theirs holds is not pressed on our server, and no attempt is used', async w => {
  await heldForm(w);
  assert.equal((await press(w, MY_SECOND, C, theirs)).status, 200);
  assert.deepEqual(await held(w), [409, 'already']);
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts WHERE install = ?').get(ME).n, 0);
});

real('a held form ends its claim: confirmed is sent; refused for good frees it; "nothing taken" keeps it for the next press', async (w, store) => {
  await heldForm(w);
  await held(w);
  assert.equal((await post(w, 'press', {job: 'j1', state: 'idle', reason: 'not_taken'}))[0], 200);
  assert.deepEqual(ledger(w), ['claimed']);
  assert.deepEqual(await held(w), [200, 'ok']);
  await post(w, 'press', {job: 'j1', state: 'sent', reason: 'answered', confirmed: true});
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
});

real('a held form refused for good: the job is free for their computer', async (w, store) => {
  await heldForm(w);
  await held(w);
  await post(w, 'press', {job: 'j1', state: 'refused', reason: 'not_pressed'});
  assert.deepEqual([ledger(w), store.state()], [[], ['failed_before_send']]);
});

real('a held form: "sent", then a late "refused" (also twice) keeps the claim', async (w, store) => {
  await heldForm(w);
  await held(w);
  await post(w, 'press', {job: 'j1', state: 'sent', reason: 'no_answer'});
  await post(w, 'press', {job: 'j1', state: 'refused', reason: 'blocked_status'});
  await post(w, 'press', {job: 'j1', state: 'refused', reason: 'blocked_status'});
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
});

real('a batch that cannot be read means no press, and is not counted as a job without a link', async w => {
  await night(w);
  w.e.HOSTED_STATE.get = async () => null;
  assert.deepEqual((await nightPress(w)).slice(0, 2), [503, 'reserve failed']);
  assert.equal(one(w).wall, 'reserve');
  assert.equal(w.e.STATS.db.prepare("SELECT COUNT(*) AS n FROM ready_lock_days WHERE what = 'no_key'").get().n, 0);
});

// Why (1 Jan 2027, Codex on #938): the container asks again after 8 s with the same attempt; the slow first request then failed and freed the claim under the press.
real('a held form asked twice: the slow first request, failing late, frees nothing under the second one\'s press', async (w, store) => {
  await heldForm(w);
  const batch = w.e.STATS.batch;
  let second;
  w.e.STATS.batch = async list => {
    if (second) return batch(list);
    second = 'asking';
    second = await held(w);
    throw new Error('the database is away');
  };
  assert.deepEqual(await held(w), [503, 'reserve failed']);
  assert.deepEqual(second, [200, 'ok']);
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, C, theirs)).status, 409);
  await post(w, 'press', {job: 'j1', state: 'refused', reason: 'not_pressed'});
  assert.deepEqual([ledger(w), store.state()], [[], ['failed_before_send']], 'a final refusal still frees it, whichever request holds it');
});

real('a night: its press claims the job, and each end closes it', async (w, store) => {
  await night(w);
  const [status, , attempt] = await nightPress(w);
  assert.equal(status, 200);
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, C, theirs)).status, 409);
  await result(w, 'submitted', attempt);
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
});

for (const [state, book, object] of [['not_submitted', [], ['failed_before_send']], ['unknown', ['unknown'], ['unknown']]]) {
  real(`a night that ends ${state} leaves the ledger ${JSON.stringify(book)}`, async (w, store) => {
    await night(w);
    const [, , attempt] = await nightPress(w);
    await result(w, state, attempt);
    assert.deepEqual([ledger(w), store.state()], [book, object]);
  });
}

real('a night: a job their computer holds is not sent by our server', async w => {
  await night(w);
  assert.equal((await press(w, MY_SECOND, C, theirs)).status, 200);
  assert.deepEqual((await nightPress(w)).slice(0, 2), [409, 'already']);
  assert.equal(one(w).state, 'unknown', 'never "not sent": they are asked');
  await result(w, 'not_submitted', '');
  assert.equal(one(w).state, 'unknown', 'what the container says after the refusal changes nothing');
  assert.deepEqual(ledger(w), ['claimed'], 'their claim is left alone');
  const got = await call(w.e, 'POST', 'reads', {});
  assert.deepEqual(got.submits.map(each => [each.job, each.state]), [['j1', 'unknown']]);
  assert.deepEqual((await call(w.e, 'GET', 'runs')).attempts.map(each => [each.job, each.state]), [['j1', 'unknown']]);
});

real('a night: a job already proven sent by their computer ends as sent', async w => {
  await night(w);
  const first = await press(w, MY_SECOND, C, theirs);
  await mac(w, {do: 'told', attempt: C, ended: 'confirmed', urlKey: URL_KEY, claim: first.claim}, now, MY_SECOND);
  assert.deepEqual(ledger(w), ['sent']);
  assert.deepEqual((await nightPress(w)).slice(0, 2), [409, 'already']);
  assert.equal(one(w).state, 'submitted');
  const got = await call(w.e, 'POST', 'reads', {});
  assert.deepEqual(got.submits.map(each => [each.job, each.state]), [['j1', 'submitted']]);
});

real('a night: a proven "sent" elsewhere is never turned into "not sent" by a database that fails halfway', async w => {
  await night(w);
  const first = await press(w, MY_SECOND, C, theirs);
  await mac(w, {do: 'told', attempt: C, ended: 'confirmed', urlKey: URL_KEY, claim: first.claim}, now, MY_SECOND);
  const whole = w.e.STATS.prepare;
  w.e.STATS.prepare = sql => { if (/wall = 'elsewhere'/.test(sql)) throw new Error('the database is away'); return whole.call(w.e.STATS, sql); };
  assert.equal((await nightPress(w))[0], 409);
  w.e.STATS.prepare = whole;
  assert.notEqual(one(w).state, 'not_submitted');
  assert.deepEqual((await call(w.e, 'GET', 'runs')).attempts.map(each => [each.job, each.state]), [['j1', 'unknown']]);
});

real('a night: after their "No", only their own Send may follow, and the job is told as not sent', async w => {
  await night(w);
  const first = await press(w, MY_SECOND, C, theirs);
  await mac(w, {do: 'told', attempt: C, ended: 'no_word', urlKey: URL_KEY, claim: first.claim}, now, MY_SECOND);
  await mac(w, {do: 'answer', sent: false, attempt: C, urlKey: URL_KEY}, later(10), MY_SECOND);
  assert.deepEqual((await nightPress(w)).slice(0, 2), [409, 'already']);
  assert.deepEqual([one(w).state, one(w).wall], ['not_submitted', 'person']);
});

for (const [name, withKey] of [['the app names no job', false], ['the job is named', true]]) {
  real(`a yes taken back, ${name}: our server goes on as without the copy`, async w => {
    await night(w, [withKey ? named : job()]);
    await takeBack(w);
    assert.equal((await nightPress(w))[0], 200);
    assert.deepEqual(ledger(w), []);
  });
}

real('a yes taken back: a job the ledger already has is still not sent', async w => {
  await night(w);
  assert.equal((await press(w, MY_SECOND, C, theirs)).status, 200);
  await takeBack(w);
  assert.deepEqual((await nightPress(w)).slice(0, 2), [409, 'already']);
});

real('a job that came without its link key is sent by neither path, and counted as that', async w => {
  await night(w, [job()]);
  assert.deepEqual((await nightPress(w)).slice(0, 2), [503, 'reserve failed']);
  assert.deepEqual([one(w).state, one(w).wall], ['not_submitted', 'no_key']);
  assert.equal(w.e.STATS.db.prepare("SELECT n FROM ready_lock_days WHERE what = 'no_key'").get().n, 1);
});

real('a held form without the link key is not pressed', async w => {
  await heldForm(w, [{...job(), urlKey: 'x'.repeat(2001)}]);
  assert.deepEqual(await held(w), [429, 'ceiling'], 'final for this form, in words the apps have');
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 0);
});

real('a claim that cannot be written means no press', async w => {
  await heldForm(w);
  w.records.prepare = () => { throw new Error('the database is away'); };
  assert.deepEqual(await held(w), [503, 'reserve failed']);
});

real('while a night works on the job, a "No" from another computer is too early, however old the claim', async w => {
  await night(w);
  await nightPress(w);
  const answer = await mac(w, {do: 'answer', sent: false, attempt: one(w).attempt, urlKey: URL_KEY}, later(10), MY_SECOND);
  assert.deepEqual([answer.status, answer.error], [409, 'sending']);
  assert.deepEqual(ledger(w), ['claimed']);
});

for (const [name, change] of [['the copy is off', w => { w.e.STORE = 'off'; }], ['the account is another one', w => { w.e.STORE_OWNER_ACCOUNT = `${ACC}-other`; }]]) {
  real(`${name}: a held form is pressed as before without a link key, and no link is kept or claimed`, async w => {
    change(w);
    await heldForm(w);
    assert.deepEqual(await held(w), [200, 'ok']);
    assert.deepEqual(ledger(w), []);
    assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_lock_days').get().n, 0);
  });
  real(`${name}: a night is pressed as before, and nothing is claimed`, async w => {
    change(w);
    await night(w, [job()]);
    const [status, , attempt] = await nightPress(w);
    assert.equal(status, 200);
    await result(w, 'submitted', attempt);
    assert.deepEqual([ledger(w), one(w).state], [[], 'submitted']);
  });
}
