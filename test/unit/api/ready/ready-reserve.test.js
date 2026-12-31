// Guard: safety, money — without it the person's computer and our server could both prepare or send one job, or a computer waking up could press Send on a job our server took over.
// The server's hold on a job (api/ready-reserve.js) against the computer's real route (api/ready-lock.js) on a real database. Everyone here is made up.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {erase} from '../../../../api/ready-erase.js';
import {release, renew, reserve} from '../../../../api/ready-reserve.js';
import {ME, OTHER, SITE, keyOf, later, now, trial} from './held-trial.js';

const MY_SECOND = '33333333-2222-4333-8444-555555555555', ACC = 'acc_me';
const A = '11111111-aaaa-4bbb-8ccc-000000000001';

function world() {
  const w = trial('', {});
  const batch = w.e.STATS.batch.bind(w.e.STATS);
  let line = Promise.resolve();
  w.e.STATS.batch = list => (line = line.then(() => batch(list), () => batch(list)));   // as the real database does: one batch at a time, statements of others may still fall before or after it
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  for (const id of [ACC, 'acc_other']) w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES (?, ?, 'a@example.com', 'pro', 'active', 'x')").run(id, id);
  for (const [install, account] of [[ME, ACC], [MY_SECOND, ACC], [OTHER, 'acc_other']]) w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, 'x', 'x')").run(install, account);
  return w;
}
const mac = async (w, body, at = now, install = ME) => {
  const response = await ready(new Request(`${SITE}/api/ready/lock`, {method: 'POST', headers: await keyOf(install), body: JSON.stringify({job: 'j1', ...body})}), w.e, at);
  return {status: response.status, ...(await response.json())};
};
const take = (w, at = now, account = ACC, run = 'run-1') => reserve(w.e, account, 'j1', run, at);

test('first one wins, both ways, on every computer of the account; another account is not touched', async () => {
  const w = world();
  assert.equal((await mac(w, {do: 'take'})).status, 200);
  assert.deepEqual(await take(w), {refused: 'computer'});
  const two = world(), mine = await take(two);
  assert.ok(mine.turn > 0);
  for (const install of [ME, MY_SECOND]) assert.deepEqual((({status, error}) => [status, error])(await mac(two, {do: 'take'}, now, install)), [409, 'server']);
  assert.equal((await mac(two, {do: 'take'}, now, OTHER)).status, 200);
  assert.ok((await take(two, now, 'acc_other')).refused);
});

test('two takers in the same second: exactly one gets it', async () => {
  for (const order of [0, 1]) {
    const w = world(), takers = [() => take(w), () => mac(w, {do: 'take'}).then(got => (got.status === 200 ? got : {refused: got.error}))];
    const got = await Promise.all((order ? takers.reverse() : takers).map(one => one()));
    assert.equal(got.filter(each => !each.refused).length, 1, JSON.stringify(got));
  }
  const w = world(), runs = await Promise.all([take(w, now, ACC, 'run-1'), take(w, now, ACC, 'run-2')]);
  assert.equal(runs.filter(each => each.turn).length, 1);
});

test('one computer taking twice at once: each answer carries its own turn, so the older run is refused', async () => {
  const w = world(), [a, b] = await Promise.all([mac(w, {do: 'take'}), mac(w, {do: 'take'})]);
  assert.notEqual(a.turn, b.turn);
  const old = a.turn < b.turn ? a : b;
  assert.equal((await mac(w, {do: 'renew', turn: old.turn})).error, 'old_turn');
});

test('even before its turn is ended, a computer with a lapsed lock neither renews nor sends while the server holds the job', async () => {
  const w = world(), before = await mac(w, {do: 'take'});
  w.e.STATS.db.prepare("INSERT INTO ready_locks (install, job, owner, turn, batch, until, at) VALUES (?, 'j1', 'server', ?, 'run-1', ?, ?)").run(`@${ACC}`, 9, later(7).toISOString(), later(4).toISOString());   // the server's take, its second statement not yet run
  for (const body of [{do: 'renew'}, {do: 'give'}, {do: 'send', attempt: A}]) assert.equal((await mac(w, {turn: before.turn, ...body}, later(4))).status, 409, body.do);
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 0);
});

test('the computer wakes while the server works: its old turn renews and sends nothing, and it cannot take the job back', async () => {
  const w = world(), before = await mac(w, {do: 'take'}), server = await take(w, later(4));
  assert.ok(server.turn > 0);
  for (const body of [{do: 'renew'}, {do: 'send', attempt: A}, {do: 'send', attempt: A, person: true}]) assert.equal((await mac(w, {turn: before.turn, ...body}, later(4))).error, 'old_turn', body.do);
  assert.equal((await mac(w, {do: 'take'}, later(4))).error, 'server');
  assert.equal(await renew(w.e, ACC, 'j1', server.turn, later(5)), true);
  assert.equal(w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 0);
});

test('the server loses the job halfway: after 3 silent minutes the computer takes it, and the server can neither renew nor give it away', async () => {
  const w = world(), server = await take(w);
  assert.equal((await mac(w, {do: 'take'}, later(2))).error, 'server');
  const got = await mac(w, {do: 'take'}, later(4));
  assert.equal(got.status, 200);
  assert.equal(await renew(w.e, ACC, 'j1', server.turn, later(4)), false);
  await release(w.e, ACC, 'j1', server.turn);
  assert.equal((await mac(w, {do: 'renew', turn: got.turn}, later(4))).status, 200);
  assert.deepEqual(await take(w, later(4)), {refused: 'computer'});
});

test('a finished server job is given back at once, and its old turn holds nothing', async () => {
  const w = world(), server = await take(w);
  await release(w.e, ACC, 'j1', server.turn);
  assert.equal((await mac(w, {do: 'take'})).status, 200);
  assert.equal(await renew(w.e, ACC, 'j1', server.turn, now), false);
});

test('once Send may have been pressed, on any computer of the account, the server never takes the job: not later, and not after "I did not send it"', async () => {
  const w = world(), held = await mac(w, {do: 'take'}, now, MY_SECOND);
  assert.equal((await mac(w, {do: 'send', turn: held.turn, attempt: A}, now, MY_SECOND)).status, 200);
  assert.deepEqual(await take(w, later(60)), {refused: 'sent'});
  await mac(w, {do: 'told', attempt: A, ended: 'no_word'}, later(60), MY_SECOND);
  await mac(w, {do: 'answer', sent: false}, later(61), MY_SECOND);
  assert.deepEqual(await take(w, later(600)), {refused: 'sent'});
});

test('an account that is not known gets nothing, and "Delete everything" takes its holds', async () => {
  const w = world();
  assert.deepEqual(await reserve(w.e, '', 'j1', 'run-1', now), {refused: 'unknown'});
  await take(w);
  await erase(w.e, ME, now);
  assert.equal(w.e.STATS.db.prepare("SELECT COUNT(*) AS n FROM ready_locks WHERE install LIKE '@%'").get().n, 1);   // the account's other computer still counts on it
  w.e.STATS.db.prepare('DELETE FROM pro_devices WHERE install = ?').run(MY_SECOND);
  await erase(w.e, ME, now);
  assert.equal(w.e.STATS.db.prepare("SELECT COUNT(*) AS n FROM ready_locks WHERE install LIKE '@%'").get().n, 0);
});
