// Guard: safety, privacy — without it a form held open on our servers could be sent twice, sent without the person's stored yes, or seen by someone else; and a server that broke under it would go unnoticed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {ready, readyToken} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';
import {ME, OTHER, SITE, begun, call, later, now} from './held-trial.js';

const only = w => w.e.STATS.db.prepare('SELECT * FROM ready_batches').get();
const bearer = async (w, id = only(w).id) => ({headers: {authorization: `Bearer ${await readyToken(w.e, id)}`}});
const A = '11111111-aaaa-4bbb-8ccc-000000000001', B = '11111111-aaaa-4bbb-8ccc-000000000002';
const press = async (w, at = now, job = 'j1', attempt = A) => {
  const reply = await ready(new Request(`${SITE}/api/ready/reserve`, {method: 'POST', ...await bearer(w), body: JSON.stringify({job, attempt})}), w.e, at);
  return [reply.status, (await reply.json()).error || 'ok'];
};
const attempts = w => w.e.STATS.db.prepare('SELECT job, attempt FROM ready_attempts').all();

test('the person\'s press takes the job\'s one attempt, also hours after the fill ended; a second press and Full automation find it taken', async () => {
  const w = await begun();
  assert.equal(only(w).state, 'finished');
  assert.deepEqual(await press(w, later(20 * 60)), [200, 'ok']);
  assert.deepEqual(await press(w, later(20 * 60 + 1), 'j1', B), [409, 'already']);
  assert.deepEqual(await press(w, later(20 * 60 + 1)), [200, 'ok'], 'the same open form asking again after an answer it never got');
  assert.equal(w.e.STATS.db.prepare('SELECT SUM(submits) AS n FROM ready_read_days').get().n, 1, 'counted once');
  assert.equal(attempts(w).length, 1);
  assert.equal(w.e.STATS.db.prepare('SELECT attempt FROM ready_jobs').get().attempt, attempts(w)[0].attempt);
  assert.deepEqual((await call(w.e, 'GET', 'runs')).attempts.map(each => [each.job, each.state]), [['j1', 'unknown']], 'the app asks the person whether it went');
});

test('a job already sent another way is never sent from its held form', async () => {
  const w = await begun();
  w.e.STATS.db.prepare("INSERT INTO ready_attempts (install, session, job, attempt, batch, at) VALUES (?, 's1', 'j1', 'a', 'b', 'x')").run(ME);
  assert.deepEqual(await press(w), [409, 'already']);
});

test('nothing is reserved once the day is over, the yes is taken back, the switch is off, the form is gone or the day\'s ceiling is reached', async () => {
  const db = sql => e => e.STATS.db.exec(sql);
  const ends = {withdrawn: [db("UPDATE ready_consents SET withdrawn_at = 'x'"), 401], off: [e => { e.READY_HOLD = 'off'; }, 401], unnamed: [e => { e.READY_TEST_INSTALLS = ''; }, 401], closed: [db('UPDATE ready_batches SET held = 2'), 401],
    deleted: [db("UPDATE ready_batches SET deleted_at = 'x'"), 401], cleared: [db("UPDATE ready_jobs SET cleared_at = 'x'"), 409], unfilled: [db("UPDATE ready_jobs SET state = 'wall'"), 409], ceiling: [e => { e.READY_AUTO_MAX = '1'; e.STATS.db.exec("UPDATE ready_read_days SET submits = 1"); }, 429]};
  for (const [why, [change, status]] of Object.entries(ends)) {
    const w = await begun();
    change(w.e);
    assert.deepEqual([(await press(w))[0], attempts(w).length], [status, 0], why);
  }
  const late = await begun();
  assert.deepEqual([(await press(late, later(24 * 60 + 11)))[0], attempts(late).length], [401, 0]);
  const other = await begun();
  assert.deepEqual(await press(other, now, 'j9'), [409, 'not held']);
  assert.deepEqual(await press(other, now, 'j1', ''), [400, 'bad job']);
  const forged = await ready(new Request(`${SITE}/api/ready/reserve`, {method: 'POST', headers: {authorization: `Bearer RR1.${only(other).id}.x`}, body: JSON.stringify({job: 'j1', attempt: A})}), other.e, now);
  assert.equal(forged.status, 401);
});

test('the live view of a held form opens for its own person only, and only while it is held', async () => {
  const w = await begun(), live = async (install = ME, at = now) => (await call(w.e, 'GET', 'live?job=j1', undefined, {install})).status;
  assert.equal(await live(), 200);
  assert.deepEqual([w.calls.at(-1).pathname, w.calls.at(-1).searchParams.get('batch'), w.calls.at(-1).searchParams.get('job')], ['/live', only(w).id, 'j1']);
  assert.equal(await live(OTHER), 401);
  w.e.STATS.db.exec("UPDATE ready_consents SET withdrawn_at = 'x'");
  assert.equal(await live(), 401);
  w.e.STATS.db.exec('UPDATE ready_consents SET withdrawn_at = NULL; UPDATE ready_batches SET held = 0');
  assert.equal(await live(), 401, 'an ordinary run stays the owner\'s');
});

test('a held form whose server broke is told to the owner once, with its reason and minutes; one that ended as asked is not', async () => {
  for (const [ended, told] of [['lost', 1], ['failed', 1], ['empty', 1], ['closed', 0], ['time', 0]]) {
    const w = await begun();
    for (const file of ['0133_notify.sql', '0162_notify_text.sql']) w.e.STATS.db.exec(readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8'));
    w.form = {began: 0, until: 1};
    await tick(w.e, later(5));
    assert.equal(w.held(), 1, 'an open form stays');
    w.form = {began: 0, ended, endedAt: 90 * 60_000};
    await tick(w.e, later(10)); await tick(w.e, later(15));
    const said = w.e.STATS.db.prepare("SELECT text FROM notify_log WHERE event = 'held-form-ended'").all();
    assert.deepEqual([said.length, w.held()], [told, 0], ended);
    if (told) assert.match(said[0].text, new RegExp(`\\(${ended}\\), after 90 minutes`));
  }
});
