// Guard: safety — once the data is on our servers, "Always on is off" must be true when it is said: nothing posted starts, a running run sends nothing more, nothing new is taken, and on again starts none of it. Made-up data only.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';
import {readyToken} from '../../../../api/ready.js';
import {schedule} from '../../../../api/ready-off.js';
import {tick} from '../../../../api/ready-tick.js';
import {secretHash} from '../../../../shared/device-token.js';
import {digest} from '../../../../shared/hosted-notify.js';
import {register} from '../../../../shared/install-proof.js';
import {ME, OTHER, SITE, auto, call, fill, job, keyOf, later, now, trial} from './held-trial.js';

const root = new URL('../../../../db/migrations/', import.meta.url);
const TOKEN = `DT1.dev_${'1'.repeat(32)}.${'d'.repeat(64)}`, SECRET = 'a'.repeat(64);

// The held-form site, ME's account with Always on, and its store saying where the data is.
async function world(where = 'moved') {
  const w = trial(ME, {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', DEVICE_SIGNIN: 'owner'}), {db} = w.e.STATS;
  for (const file of readdirSync(root).filter(name => name.endsWith('.sql')).sort()) { try { db.exec(readFileSync(new URL(file, root), 'utf8')); } catch { /* already made by the trial's own list */ } }
  db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(ME);
  db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?)').run(`dev_${'1'.repeat(32)}`, 'acc_a', await secretHash('d'.repeat(64)), 'mac', 'Demo Mac', new Date().toISOString(), new Date().toISOString());   // clock: relative a sign-in as old as this run
  db.prepare("INSERT INTO hosted_schedules (account, install, state, freq_hours, next_run_at, created_at, last_seen_at) VALUES ('acc_a', ?, 'on', 24, 'x', 'x', 'x')").run(ME);
  w.where = where;
  const held = () => (w.where === 'mac' ? null : {ok: false, error: 'kept', why: w.where});
  w.e.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async () => { if (w.where === 'down') throw new Error('down'); return Response.json({ok: true, held: held()}); }})})};
  const headers = {...await keyOf(ME), 'x-device-secret': SECRET};
  assert.equal((await register(new Request(`${SITE}/api/install-proof`, {method: 'POST', headers}), w.e)).status, 200);
  w.flip = async (on, body = on ? {on, turnOn: true, email: 'a@example.com'} : {on}) => {
    const answer = await schedule(new Request(`${SITE}/api/hosted/schedule`, {method: 'PUT', headers: {...headers, 'x-account-device': TOKEN}, body: JSON.stringify(body)}), w.e, now);
    return {status: answer.status, ...await answer.json()};
  };
  return w;
}
const bearer = async (w, id) => ({headers: {authorization: `Bearer ${await readyToken(w.e, id)}`}});
const rows = w => w.e.STATS.db.prepare('SELECT job, state FROM ready_jobs ORDER BY job').all().map(row => [row.job, row.state]);
const step = async (w, id, one = 'j1') => call(w.e, 'POST', 'progress', {job: one, step: 'filling', n: 1}, await bearer(w, id));
const send = async (w, id, one = 'j1') => call(w.e, 'POST', 'reserve', {job: one}, await bearer(w, id));

test('off takes back a run that has not started, and on again does not start it', async () => {
  const w = await world();
  assert.equal((await call(w.e, 'POST', 'batch', fill())).status, 200);
  const stored = [...w.e.HOSTED_STATE.m.keys()].sort();
  assert.deepEqual(await w.flip(false), {status: 200, ok: true, state: 'off', stopped: 1, sending: 0});
  assert.deepEqual(rows(w), [['j1', 'stopped']]);
  assert.deepEqual([...w.e.HOSTED_STATE.m.keys()].sort(), stored, 'nothing is deleted');
  assert.equal((await w.flip(true)).status, 200);
  assert.equal((await tick(w.e, later(5))).started, 0);
  assert.equal(w.e.queue.length, 0);
});

test('off stops a running run before its next Send; the one going out is left to be recorded', async () => {
  const w = await world(), {batch} = await call(w.e, 'POST', 'batch', auto([job('j1'), job('j2')]));
  await tick(w.e, now);
  await step(w, batch);
  assert.equal((await send(w, batch, 'j1')).ok, true);
  assert.deepEqual(await w.flip(false), {status: 200, ok: true, state: 'off', stopped: 1, sending: 1});
  assert.deepEqual(rows(w), [['j1', 'filling'], ['j2', 'stopped']]);
  assert.equal((await send(w, batch, 'j2')).ok, false);
  assert.equal((await step(w, batch, 'j1')).stop, false);
});

test('while off nothing is taken, started or sent, also what was posted as it went off', async () => {
  const w = await world();
  assert.equal((await w.flip(false)).stopped, 0);
  const refused = await call(w.e, 'POST', 'batch', fill());
  assert.deepEqual([refused.status, refused.code], [503, 'off']);
  // A run stored at the same moment as the switch: only the row, as if the check at the door had just passed.
  w.e.STATS.db.prepare("UPDATE hosted_schedules SET state = 'on'").run();
  const {batch} = await call(w.e, 'POST', 'batch', auto());
  w.e.STATS.db.prepare("UPDATE hosted_schedules SET state = 'off'").run();
  assert.equal((await tick(w.e, now)).started, 0);
  assert.deepEqual([rows(w), w.e.queue.length], [[['j1', 'stopped']], 0]);
  assert.equal((await call(w.e, 'POST', 'again', {job: 'j1'})).ok, false);
  assert.equal((await send(w, batch)).ok, false);
  assert.deepEqual(await digest(w.e, 'acc_a', [{job: 'x', title: 't', company: 'c', url: 'https://example.test', fit: 95}], now), {sent: false, why: 'off'});
});

test('the store does not answer: "off" is not said, and asking again finishes it', async () => {
  const w = await world();
  await call(w.e, 'POST', 'batch', fill());
  w.where = 'down';
  assert.equal((await w.flip(false)).status, 503);
  w.where = 'moved';
  assert.deepEqual([(await w.flip(false)).stopped, rows(w)], [1, [['j1', 'stopped']]]);
});

test('an account still on the computer is as before: off answers the same and its runs go on', async () => {
  const w = await world('mac');
  await call(w.e, 'POST', 'batch', fill());
  assert.deepEqual(await w.flip(false), {status: 200, ok: true, state: 'off'});
  assert.equal((await tick(w.e, now)).started, 1);
  assert.equal((await call(w.e, 'POST', 'batch', fill([job('j9', `${SITE}/other`)]), {install: OTHER})).status === 503, false);
});

// Off is only what the person switched off: none of these did. "Find jobs: Only when I ask" (0 hours) leaves Always on on; so do no schedule and a pause, and none needs a new mark.
for (const [name, set] of [['Only when I ask', "UPDATE hosted_schedules SET freq_hours = 0"], ['no schedule at all', 'DELETE FROM hosted_schedules'], ['paused, not switched off', "UPDATE hosted_schedules SET state = 'paused'"]]) {
  test(`${name}: an application started by hand is taken, runs and may be sent`, async () => {
    const w = await world();
    w.e.STATS.db.exec(set);
    const {batch, status} = await call(w.e, 'POST', 'batch', auto());
    assert.equal(status, 200);
    assert.equal((await tick(w.e, now)).started, 1);
    await step(w, batch);
    assert.equal((await send(w, batch)).ok, true);
  });
}

const schedules = w => w.e.STATS.db.prepare('SELECT state, freq_hours FROM hosted_schedules').all().map(row => [row.state, row.freq_hours]);

test('hours from a second computer while off are kept and it stays off; only the person\'s press turns it on', async () => {
  const w = await world();
  await w.flip(false);
  for (const body of [{on: true, freqHours: 6}, {on: true, email: 'a@example.com', freqHours: 6}]) {   // its own hours update, and a start that names the address
    const said = await w.flip(true, body);
    assert.deepEqual([said.status, said.ok, said.state, said.nextRunAt], [200, true, 'off', null]);
    assert.deepEqual(schedules(w), [['off', 6]]);
  }
  assert.equal((await call(w.e, 'POST', 'batch', fill())).status, 503);
  assert.equal((await w.flip(true)).state, 'on');
  assert.equal(schedules(w)[0][0], 'on');
});

test('not moved, or moved and not off: hours are sent as before, with no mark', async () => {
  for (const [where, off] of [['mac', true], ['moved', false]]) {
    const w = await world(where);
    if (off) await w.flip(false);
    assert.equal((await w.flip(true, {on: true, freqHours: 6})).state, 'on');
    assert.equal(schedules(w)[0][0], 'on');
  }
});

test('the switch cannot be read: nothing is taken or started, and nobody is told it is off', async () => {
  const w = await world();
  await call(w.e, 'POST', 'batch', fill());
  w.where = 'down';
  w.e.STATS.db.prepare("UPDATE hosted_schedules SET state = 'off'").run();   // only a row that says off asks the store
  const refused = await call(w.e, 'POST', 'batch', fill([job('j2', `${SITE}/two`)], '2026-12-14T17:00'));
  assert.deepEqual([refused.status, refused.code], [503, 'later']);
  assert.equal((await tick(w.e, now)).started, 0);
  assert.deepEqual(rows(w), [['j1', 'queued']], 'it waits; it is not taken back on a guess');
});

test('an account named in STORE_ACCOUNTS is off the same way', async () => {
  const w = await world();
  w.e.STORE_OWNER_ACCOUNT = 'acc_other'; w.e.STORE = 'list'; w.e.STORE_ACCOUNTS = 'acc_a';
  await w.flip(false);
  assert.equal((await call(w.e, 'POST', 'batch', fill())).status, 503);
});
