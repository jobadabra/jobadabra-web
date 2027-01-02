// Guard: one application must not go twice from two computers of one account, each with its own install number, also with the apps people have today (a job code, no link key).
// Plays POST /api/ready/lock through the real route and databases. Everyone here is made up.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {reservePress} from '../../../../api/ready-held-press.js';
import {ME, SITE, begun, keyOf, later, now, trial} from './held-trial.js';

const TWO = '99999999-2222-4333-8444-555555555555';

function records() {
  const db = new DatabaseSync(':memory:'), folder = new URL('../../../../db/record-migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) db.exec(readFileSync(new URL(file, folder), 'utf8'));
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), now: () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}), async run() { return this.now(); },
    first: async () => db.prepare(text).get(...args) ?? null, all: async () => ({results: db.prepare(text).all(...args)})});
  const batch = async list => { db.exec('BEGIN'); try { const done = list.map(one => one.now()); db.exec('COMMIT'); return done; } catch (error) { db.exec('ROLLBACK'); throw error; } };
  return {db, prepare: text => statement(text), batch};
}
function site({installs = [ME, TWO], mode = 'on'} = {}) {
  const w = trial('', {});
  Object.assign(w.e, {RECORDS: records(), SENT_KEY: 'k'.repeat(32), SEND_RECORD: mode});
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES ('acc_a', 'h', 'a@example.com', 'pro', 'active', 'x')").run();
  for (const install of installs) w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
  return w;
}
// What 0.9.112 sends: {do, job, turn, attempt, person?}; no link key, no writer headers.
const post = async (w, install, body, at = now) => {
  const response = await ready(new Request(`${SITE}/api/ready/lock`, {method: 'POST', headers: await keyOf(install), body: JSON.stringify(body)}), w.e, at);
  return {status: response.status, ...(await response.json())};
};
async function press(w, install, {job = '1a2b3c4d', attempt = randomUUID(), person, urlKey, at = now} = {}) {
  const {turn} = await post(w, install, {do: 'take', job}, at);
  return {...await post(w, install, {do: 'send', job, turn, attempt, ...(person && {person}), ...(urlKey && {urlKey})}, at), attempt, turn};
}

test('two computers of one account, one job: the second is refused, in the words the old app reads, also a person\'s press', async () => {
  const w = site(), one = await press(w, ME);
  assert.equal(one.status, 200);
  for (const person of [false, true]) {
    const two = await press(w, TWO, {person});
    assert.deepEqual([two.status, two.error, two.sent.state], [409, 'already', 'unknown']);
  }
  await post(w, ME, {do: 'told', job: '1a2b3c4d', attempt: one.attempt, ended: 'confirmed'});
  assert.deepEqual((await press(w, TWO, {person: true, at: later(9)})).sent, {state: 'submitted', ended: ''});
});

test('asked again after a lost answer it is the same Send; a page that took nothing frees the job for either computer', async () => {
  const w = site(), one = await press(w, ME);
  assert.equal((await post(w, ME, {do: 'send', job: '1a2b3c4d', turn: one.turn, attempt: one.attempt})).status, 200);
  assert.equal((await post(w, ME, {do: 'told', job: '1a2b3c4d', attempt: one.attempt, ended: 'not_taken'})).status, 200);
  assert.equal((await press(w, ME, {attempt: one.attempt})).status, 200);
  await post(w, ME, {do: 'told', job: '1a2b3c4d', attempt: one.attempt, ended: 'not_taken'});
  assert.equal((await press(w, TWO)).status, 200);
});

test('"No" lets only the person\'s own press follow, from either computer; "Yes" closes it for both', async () => {
  const w = site(), one = await press(w, ME);
  await post(w, ME, {do: 'told', job: '1a2b3c4d', attempt: one.attempt, ended: 'no_word'});
  assert.equal((await post(w, ME, {do: 'answer', job: '1a2b3c4d', sent: false}, later(5))).status, 200);
  assert.deepEqual((await press(w, TWO, {at: later(5)})).sent, {state: 'not_submitted', ended: 'person_not_sent'});
  const two = await press(w, TWO, {person: true, at: later(5)});
  assert.equal(two.status, 200, JSON.stringify(two));
  await post(w, TWO, {do: 'told', job: '1a2b3c4d', attempt: two.attempt, ended: 'no_word'}, later(5));
  await post(w, TWO, {do: 'answer', job: '1a2b3c4d', sent: true}, later(9));
  assert.equal((await press(w, ME, {person: true, at: later(9)})).sent.state, 'submitted');
});

test('a press in one computer\'s own browser is heard of once, and the other computer does not send it', async () => {
  const w = site();
  await post(w, ME, {do: 'told', job: '1a2b3c4d', attempt: randomUUID(), ended: 'no_word'});
  assert.equal((await press(w, TWO, {person: true})).error, 'already');
});

test('the lock refuses (an old turn): nothing stays recorded against the other computer', async () => {
  const w = site();
  const {turn} = await post(w, ME, {do: 'take', job: '1a2b3c4d'});
  assert.equal((await post(w, ME, {do: 'send', job: '1a2b3c4d', turn: turn + 1, attempt: randomUUID()})).error, 'old_turn');
  assert.equal((await press(w, TWO)).status, 200);
});

test('one job under two addresses: a shared link key blocks it; two job codes with no link key in common are two jobs (known limit)', async () => {
  const w = site();
  assert.equal((await press(w, ME, {job: 'aaaa1111', urlKey: 'jobs.example/acme'})).status, 200);
  assert.equal((await press(w, TWO, {job: 'bbbb2222', urlKey: 'jobs.example/acme'})).error, 'already');
  assert.equal((await press(w, ME, {job: 'cccc3333'})).status, 200);
  assert.equal((await press(w, TWO, {job: 'dddd4444'})).status, 200);
});

test('unchanged: switched off, another account while only the owner is on, and an install with no account', async () => {
  const other = site({mode: 'owner'});
  other.e.STORE_OWNER_ACCOUNT = 'acc_other';
  for (const w of [site({mode: 'off'}), other, site({installs: []})]) {
    assert.equal((await press(w, ME)).status, 200);
    assert.equal((await press(w, TWO)).status, 200);
    assert.equal(w.e.RECORDS.db.prepare('SELECT COUNT(*) AS n FROM send_record').get().n, 0);
  }
  const owner = site({mode: 'owner'});
  owner.e.STORE_OWNER_ACCOUNT = 'acc_a';
  await press(owner, ME);
  assert.equal((await press(owner, TWO)).error, 'already');
});

test('a record that cannot be written: no Send', async () => {
  const w = site();
  delete w.e.SENT_KEY;
  assert.deepEqual([(await press(w, ME)).status, w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n], [503, 0]);
});

test('sent from the other computer before the switch: asked after it, refused', async () => {
  const w = site({mode: 'off'}), before = await press(w, TWO);
  await post(w, TWO, {do: 'told', job: '1a2b3c4d', attempt: before.attempt, ended: 'confirmed'});
  w.e.SEND_RECORD = 'on';
  const got = await press(w, ME, {person: true, at: later(9)});
  assert.deepEqual([got.status, got.sent.state], [409, 'submitted']);
  const carried = w.e.RECORDS.db.prepare('SELECT state, device FROM send_record WHERE press = ?').get(before.attempt);
  assert.equal(carried.state, 'sent');
  assert.match(carried.device, /^computer:app:/);
});

test('the earlier sends cannot be read or carried over: "later", nothing permitted; asked again it finishes', async () => {
  const w = site({mode: 'off'});
  await press(w, TWO);
  w.e.SEND_RECORD = 'on';
  const real = w.e.RECORDS.batch;
  w.e.RECORDS.batch = async () => { throw new Error('down'); };
  assert.deepEqual([(await press(w, ME, {at: later(5)})).status, w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts WHERE install = ?').get(ME).n], [503, 0]);
  w.e.RECORDS.batch = real;
  assert.equal((await press(w, ME, {at: later(6)})).error, 'already');
});

test('still open on the other computer before the switch: refused; the person\'s "No" on either computer then lets their own press', async () => {
  const w = site({mode: 'off'}), before = await press(w, TWO);
  await post(w, TWO, {do: 'told', job: '1a2b3c4d', attempt: before.attempt, ended: 'no_word'});
  w.e.SEND_RECORD = 'on';
  assert.equal((await press(w, ME, {person: true, at: later(2)})).sent.state, 'unknown');
  assert.equal((await post(w, ME, {do: 'answer', job: '1a2b3c4d', sent: false}, later(5))).status, 200);
  assert.equal((await press(w, ME, {at: later(5)})).sent.state, 'not_submitted');
  assert.equal((await press(w, ME, {person: true, at: later(5)})).status, 200);
});

test('a permit given before the switch and never told of is open; one whose page took nothing is not', async () => {
  const w = site({mode: 'off'}), one = await press(w, TWO, {job: 'aaaa1111'}), two = await press(w, TWO, {job: 'bbbb2222'});
  assert.equal(one.status, 200);
  await post(w, TWO, {do: 'told', job: 'bbbb2222', attempt: two.attempt, ended: 'not_taken'});
  w.e.SEND_RECORD = 'on';
  assert.equal((await press(w, ME, {job: 'aaaa1111', at: later(5)})).error, 'already');
  assert.equal((await press(w, ME, {job: 'bbbb2222', at: later(5)})).status, 200);
});

test('the same attempt again after its page took nothing, while the other computer has since pressed: refused, not "later"', async () => {
  const w = site(), one = await press(w, ME);
  await post(w, ME, {do: 'told', job: '1a2b3c4d', attempt: one.attempt, ended: 'not_taken'});
  assert.equal((await press(w, TWO)).status, 200);
  const again = await press(w, ME, {attempt: one.attempt});
  assert.deepEqual([again.status, again.error, again.sent.state], [409, 'already', 'unknown']);
});

test('a Send still going out on the other computer when the switch goes on: a "No" cannot free it before its time (#946)', async () => {
  const w = site({mode: 'off'});
  const live = await press(w, TWO);
  w.e.SEND_RECORD = 'on';
  assert.equal((await press(w, ME, {person: true})).status, 409);
  const no = at => post(w, ME, {do: 'answer', job: '1a2b3c4d', attempt: live.attempt, sent: false}, at);
  assert.equal((await no(now)).error, 'sending');
  const later = new Date(now.getTime() + 3600000);
  await no(later);
  assert.equal(w.e.RECORDS.db.prepare('SELECT state FROM send_record WHERE press = ?').get(live.attempt).state, 'not_sent');
});

test('a Send with no readable time is taken as just started (#951)', async () => {
  const w = site({mode: 'off'}), live = await press(w, TWO);
  w.e.STATS.db.exec("UPDATE ready_attempts SET at = ''; UPDATE ready_locks SET until = ''");
  w.e.SEND_RECORD = 'on';
  await press(w, ME, {person: true});
  assert.equal((await post(w, ME, {do: 'answer', job: '1a2b3c4d', attempt: live.attempt, sent: false})).error, 'sending');
});

test('our server\'s press asks the record too: a job a computer pressed is not pressed again, and one our server pressed is not sent from a computer', async () => {
  const held = async () => {
    const w = await begun();
    Object.assign(w.e, {RECORDS: records(), SENT_KEY: 'k'.repeat(32), SEND_RECORD: 'on'});
    w.e.STATS.db.exec('DELETE FROM pro_devices');
    w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES ('acc_a', 'h', 'a@example.com', 'pro', 'active', 'x')").run();
    for (const install of [ME, TWO]) w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(install);
    return w;
  };
  const server = w => reservePress(w.e, w.e.STATS.db.prepare('SELECT * FROM ready_batches').get(), {job: 'j1', attempt: randomUUID()}, now);

  const first = await held();
  assert.equal((await press(first, TWO, {job: 'j1'})).status, 200);
  assert.equal((await server(first)).body.error, 'already');

  const other = await held();
  assert.equal((await server(other)).status, 200);
  assert.equal((await press(other, TWO, {job: 'j1', person: true})).error, 'already');
});
