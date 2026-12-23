// Guard: safety, privacy — without it a form held open on our servers could be sent twice, sent without the person's stored yes, or seen by someone else; and a server that broke under it would go unnoticed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {ready, readyToken} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';
import {heldFor, reservePress} from '../../../../api/ready-held-press.js';
import {seal} from '../../../../shared/notify-vault.js';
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
  // A held run that may no longer be used answers 409 with why (ready-held-state.js); a deleted one is nobody's token.
  const ends = {spent: [e => { e.READY_TEST_MAX_USD = '0.5'; }, 409], withdrawn: [db("UPDATE ready_consents SET withdrawn_at = 'x'"), 409], off: [e => { e.READY_HOLD = 'off'; }, 409], unnamed: [e => { e.READY_TEST_INSTALLS = ''; }, 409], closed: [db('UPDATE ready_batches SET held = 2'), 409],
    deleted: [db("UPDATE ready_batches SET deleted_at = 'x'"), 401], cleared: [db("UPDATE ready_jobs SET cleared_at = 'x'"), 409], unfilled: [db("UPDATE ready_jobs SET state = 'wall'"), 409], ceiling: [e => { e.READY_AUTO_MAX = '1'; e.STATS.db.prepare("INSERT INTO ready_read_days (install, day, submits) VALUES (?, '2026-12-14', 1) ON CONFLICT (install, day) DO UPDATE SET submits = 1").run(ME); }, 429]};
  for (const [why, [change, status]] of Object.entries(ends)) {
    const w = await begun();
    change(w.e);
    assert.deepEqual([(await press(w))[0], attempts(w).length], [status, 0], why);
  }
  const late = await begun();
  assert.deepEqual([(await press(late, later(24 * 60 + 11)))[0], attempts(late).length], [409, 0]);
  const other = await begun();
  assert.deepEqual(await press(other, now, 'j9'), [409, 'not held']);
  assert.deepEqual(await press(other, now, 'j1', ''), [400, 'bad job']);
  const forged = await ready(new Request(`${SITE}/api/ready/reserve`, {method: 'POST', headers: {authorization: `Bearer RR1.${only(other).id}.x`}, body: JSON.stringify({job: 'j1', attempt: A})}), other.e, now);
  assert.equal(forged.status, 401);
});

test('what changes while the press is on its way counts: a yes taken back, a form cleared, and a write that failed leaves nothing half done', async () => {
  const w = await begun(), row = only(w), ask = (attempt = A) => reservePress(w.e, row, {job: 'j1', attempt}, now);
  w.e.STATS.db.exec("UPDATE ready_consents SET withdrawn_at = 'x'");
  assert.deepEqual([(await ask()).body.error, attempts(w).length], ['not held', 0]);
  w.e.STATS.db.exec('UPDATE ready_consents SET withdrawn_at = NULL');
  w.e.STATS.db.exec("CREATE TRIGGER broken BEFORE UPDATE OF attempt ON ready_jobs BEGIN SELECT RAISE(ABORT, 'disk'); END");
  assert.deepEqual([(await ask()).status, attempts(w).length], [503, 0]);
  w.e.STATS.db.exec('DROP TRIGGER broken');
  assert.equal((await ask()).status, 200);
  w.e.STATS.db.exec("UPDATE ready_jobs SET cleared_at = 'x'");
  assert.equal((await ask()).body.error, 'not held', 'cleared meanwhile: asking again opens nothing');
  assert.equal((await ask(B)).body.error, 'already');
});

test('a newer form of the same job that ended does not hide the one still open', async () => {
  const w = await begun(), row = only(w);
  w.e.STATS.db.prepare("INSERT INTO ready_batches (id, install, night, created_at, task, run, state, held, expires_at) VALUES ('newer', ?, '2026-12-15', '2026-12-15T00:00:00Z', 'fill', '2026-12-15T00:00', 'finished', 1, '2026-12-13T00:00:00Z')").run(ME);
  w.e.STATS.db.exec("INSERT INTO ready_jobs (batch, job, host, state) VALUES ('newer', 'j1', 'x', 'prepared')");
  assert.deepEqual(await heldFor(w.e, ME, 'j1', now), {id: row.id});
});

test('the live view of a held form opens for its own person only, and only while it is held', async () => {
  const w = await begun(), live = async (install = ME, at = now) => (await call(w.e, 'GET', 'live?job=j1', undefined, {install})).status;
  assert.equal(await live(), 200);
  assert.deepEqual([w.calls.at(-1).pathname, w.calls.at(-1).searchParams.get('batch'), w.calls.at(-1).searchParams.get('job')], ['/live', only(w).id, 'j1']);
  assert.equal(w.calls.at(-1).searchParams.get('by'), 'person', 'its own person may also send');
  assert.equal(await live(OTHER), 401);
  w.e.STATS.db.exec("UPDATE ready_consents SET withdrawn_at = 'x'");
  assert.equal(await live(), 401);
  w.e.STATS.db.exec('UPDATE ready_consents SET withdrawn_at = NULL; UPDATE ready_batches SET held = 0');
  assert.equal(await live(), 401, 'an ordinary run stays the owner\'s');
});

const migrated = w => { for (const file of ['0133_notify.sql', '0162_notify_text.sql']) w.e.STATS.db.exec(readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8')); return w; };
/** Runs `work` with Telegram standing in: `took()` says whether it takes a message. -> the texts it was sent. */
async function telegram(w, work, took = () => true) {
  const real = globalThis.fetch, sent = [];
  w.e.NOTIFY_SECRET = 'notify-secret-for-tests';
  w.e.STATS.db.prepare("INSERT INTO notify_channels (channel, token_enc, chat_id, bot_name, chat_title, at) VALUES ('engineering', ?, '1', 'b', 'c', 'x') ON CONFLICT DO NOTHING").run(await seal(w.e, '1:made-up'));
  globalThis.fetch = async (_url, options) => { sent.push(String(options?.body)); return took() ? Response.json({ok: true, result: {message_id: 1}}) : Response.json({ok: false, description: 'no'}, {status: 400}); };
  try { await work(); } finally { globalThis.fetch = real; }
  return sent;
}

test('a held form whose server broke is told to the owner once, with its reason and minutes; one that ended as asked is not', async () => {
  for (const [ended, told] of [['lost', 1], ['failed', 1], ['empty', 1], ['closed', 0], ['time', 0]]) {
    const w = migrated(await begun());
    const sent = await telegram(w, async () => {
      w.form = {began: 0, until: 1};
      await tick(w.e, later(5));
      assert.equal(w.held(), 1, 'an open form stays');
      w.form = {began: 0, ended, endedAt: 90 * 60_000};
      await tick(w.e, later(10)); await tick(w.e, later(15));
    });
    assert.deepEqual([sent.length, w.held(), w.closed], [told, 0, []], ended);
    if (told) assert.match(sent[0], new RegExp(`\\(${ended}\\), after 90 minutes`));
  }
});

test('a message Telegram did not take is tried again; a form that broke just before it was closed is told too', async () => {
  const w = migrated(await begun());
  let takes = false;
  w.form = {began: 0, ended: 'lost', endedAt: 60_000};
  assert.equal((await telegram(w, async () => { await tick(w.e, later(5)); takes = true; await tick(w.e, later(10)); await tick(w.e, later(15)); }, () => takes)).length, 2);
  assert.equal(w.held(), 0);
  for (const change of [e => { e.READY_HOLD = 'off'; }, e => e.STATS.db.exec("UPDATE ready_batches SET deleted_at = 'x'")]) {
    const one = migrated(await begun());
    one.form = {began: 0, ended: 'lost', endedAt: 60_000}; change(one.e);
    assert.equal((await telegram(one, () => tick(one.e, later(5)))).length, 1);
  }
  const late = migrated(await begun());
  late.form = {began: 0, ended: 'lost', endedAt: 60_000};
  assert.equal((await telegram(late, () => tick(late.e, later(25 * 60)), () => false)).length, 1);
  assert.equal(late.held(), 0, 'its day is over: not asked for ever');
});

test('the phone\'s network reaches a kept form only for its own person, and only once READY_PHONE_NET is on', async () => {
  const w = await begun(), net = async (install = ME, headers) => (await call(w.e, 'GET', 'net?job=j1', undefined, {install, headers})).status;
  assert.equal(await net(), 404, 'switched off');
  w.e.READY_PHONE_NET = 'on';
  assert.equal(await net(), 200);
  assert.deepEqual([w.calls.at(-1).pathname, w.calls.at(-1).searchParams.get('by')], ['/net', 'person']);
  assert.equal(await net(OTHER), 401, 'another person');
  assert.equal(await net(ME, {}), 401, 'nobody');
  w.e.READY_HOLD = 'off';
  assert.equal(await net(), 401, 'no kept form');
});
