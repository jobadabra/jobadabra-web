// Guard: safety, money — without it our server could work on a job while the person's computer is there, press Send into a store that was taken over, or a waking computer could send it a second time.
// api/ready-handover.js (our server's side) against api/ready-lock.js (the computer's route) on real databases. The account's store object is stood in, following Server store's `handover` call. Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {finishJob, sendJob, startJob, stepJob} from '../../../../api/ready-handover.js';
import {ME, SITE, keyOf, later, now, trial} from './held-trial.js';
import * as sent from '../../../../shared/store/sent.js';
import {agree, VERSIONS} from '../../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../../shared/store/object.js';
import {d1} from './ready-world.js';

const ACC = 'acc_me', URL_KEY = 'jobs.example/1', MY_SECOND = '33333333-2222-4333-8444-555555555555';
const A = '11111111-aaaa-4bbb-8ccc-000000000001', B = '11111111-aaaa-4bbb-8ccc-000000000002';

/** The store object's `handover` answers: a store id, when a computer was last seen, and one claim per job. */
function storeObject() {
  const s = {id: 'store-1', seen: '', claims: new Map(), consent: true, down: false, asked: []};
  const reply = (status, body) => new Response(JSON.stringify(body), {status});
  const handover = ({claim, finish, notSent, here, known}, at) => {
    if (!s.consent) return reply(403, {ok: false, error: 'no consent'});
    const say = got => reply(200, {...got, store: s.id});
    if (known && known !== s.id && !finish && !notSent) return reply(409, {ok: false, error: 'store changed', store: s.id});
    if (claim) { if (s.claims.has(claim.urlKey)) return say({ok: false, state: s.claims.get(claim.urlKey)}); s.claims.set(claim.urlKey, 'claimed'); return say({ok: true, claim: 'claim-1'}); }
    if (finish) { if (finish.state === 'failed_before_send') s.claims.delete(finish.urlKey); else s.claims.set(finish.urlKey, finish.state); return say({ok: true}); }
    if (notSent) { s.claims.set(notSent.urlKey, 'not_sent'); return say({ok: true}); }
    if (here) s.seen = at;
    return say({ok: true, lastSeen: s.seen});
  };
  s.binding = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async (_url, options) => {
    const body = JSON.parse(options.body);
    s.asked.push(body);
    if (s.down) throw new Error('the store did not answer');
    return handover(body, s.clock);
  }})})};
  return s;
}

function world() {
  const store = storeObject(), records = d1();
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0001_store_records.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0002_sent_key.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0003_sent_attempt.sql', import.meta.url), 'utf8'));
  const w = trial('', {STORE: 'owner', STORE_OWNER_ACCOUNT: ACC, ACCOUNT_STORE: store.binding, RECORDS: records, SENT_KEY: 'k'.repeat(40)});
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES (?, 'h', 'a@example.com', 'pro', 'active', 'x')").run(ACC);
  for (const install of [ME, MY_SECOND]) w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, 'x', 'x')").run(install, ACC);
  return Object.assign(w, {store, records});
}
const mac = async (w, body, at = now, install = ME) => {
  w.store.clock = at.toISOString();
  const response = await ready(new Request(`${SITE}/api/ready/lock`, {method: 'POST', headers: await keyOf(install), body: JSON.stringify(body.do === 'here' ? body : {job: 'j1', ...body})}), w.e, at);
  return {status: response.status, ...(await response.json())};
};
/** The computer said it was there at `now`; the server takes the job `after` minutes later. -> the server's hold, with `at` */
async function held(w, after = 4) {
  await mac(w, {do: 'here'});
  const at = later(after), hold = await startJob(w.e, ACC, 'j1', 'run-1', at);
  return {...hold, at};
}
const send = (w, hold, at = hold.at, attempt = A) => sendJob(w.e, ACC, 'j1', {turn: hold.turn, store: hold.store, urlKey: URL_KEY, attempt}, at);
const ledger = w => w.records.db.prepare('SELECT state FROM sent_jobs').all().map(row => row.state);

test('the server starts only once the computer has been silent for 3 minutes, and never for a computer it has not heard from', async () => {
  const w = world();
  assert.deepEqual(await startJob(w.e, ACC, 'j1', 'run-1', now), {refused: 'computer here'});
  await mac(w, {do: 'here'});
  assert.deepEqual(await startJob(w.e, ACC, 'j1', 'run-1', later(2)), {refused: 'computer here'});
  const hold = await startJob(w.e, ACC, 'j1', 'run-1', later(4));
  assert.deepEqual([hold.turn > 0, hold.store], [true, 'store-1']);
});

test('off unless the account\'s store is on: nothing is asked and nothing is held', async () => {
  const w = world();
  delete w.e.STORE;
  assert.deepEqual(await startJob(w.e, ACC, 'j1', 'run-1', later(4)), {refused: 'off'});
  assert.equal((await mac(w, {do: 'here'})).status, 404);
  assert.deepEqual(w.store.asked, []);
});

test('a store taken over or started again stops the server at its next step and right before Send; the job is free again and nothing was claimed', async () => {
  const w = world(), hold = await held(w);
  assert.deepEqual(await stepJob(w.e, ACC, 'j1', hold, hold.at), {ok: true});
  w.store.id = 'store-2';
  assert.deepEqual(await stepJob(w.e, ACC, 'j1', hold, hold.at), {ok: false, why: 'store'});
  assert.equal((await mac(w, {do: 'take'}, hold.at)).status, 200);
  const two = world(), other = await held(two);
  two.store.id = 'store-2';
  assert.deepEqual(await send(two, other), {press: false, why: 'store'});
  assert.deepEqual([ledger(two), [...two.store.claims]], [[], []]);
});

test('the yes taken back, or a store that does not answer, means no next step and no Send', async () => {
  for (const [spoil, why] of [[w => { w.store.consent = false; }, 'consent'], [w => { w.store.down = true; }, 'unknown']]) {
    const w = world(), hold = await held(w);
    spoil(w);
    assert.deepEqual(await stepJob(w.e, ACC, 'j1', hold, hold.at), {ok: false, why});
  }
});

test('the claim is written before the press: ledger, then the store, then the attempt', async () => {
  const w = world(), hold = await held(w), got = await send(w, hold);
  assert.deepEqual(got, {press: true, claim: 'claim-1'});
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY), w.store.asked.at(-1).known], [['claimed'], 'claimed', 'store-1']);
  assert.deepEqual(await send(w, hold, hold.at, B), {press: false, why: 'claimed'});   // never a second press
});

test('a hold that ran out during the last step is renewed right before the claim; if the computer took the job meanwhile, no press and nothing claimed', async () => {
  const quiet = world(), mine = await held(quiet);
  assert.equal((await send(quiet, mine, later(10))).press, true);
  const w = world(), hold = await held(w);
  assert.equal((await mac(w, {do: 'take'}, later(8))).status, 200);
  assert.deepEqual(await send(w, hold, later(8)), {press: false, why: 'lost'});
  assert.deepEqual([ledger(w), [...w.store.claims]], [[], []]);
});

test('the server recorded it is about to press and went silent: the computer may take the job to look, is told it may be sent, and cannot send it by itself', async () => {
  const w = world(), hold = await held(w);
  await send(w, hold);
  assert.equal((await mac(w, {do: 'take'}, later(5))).error, 'server');
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, later(5))).status, 409);   // still on its way
  const got = await mac(w, {do: 'take'}, later(30));
  assert.deepEqual([got.status, got.sent], [200, {state: 'unknown', ended: ''}]);
  assert.deepEqual((({status, error}) => [status, error])(await mac(w, {do: 'send', turn: got.turn, attempt: B}, later(30))), [409, 'already']);
  assert.equal((await mac(w, {do: 'send', turn: got.turn, attempt: B, person: true}, later(30))).error, 'already');   // their own press waits for their answer
});

test('only the person\'s "No" opens it again, and only for their own Send; the ledger and the store hear it', async () => {
  const w = world(), hold = await held(w);
  await send(w, hold);
  const got = await mac(w, {do: 'take'}, later(30));
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, later(30))).status, 200);
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [[sent.answerNotSent ? 'not_sent' : 'claimed'], 'not_sent']);   // the ledger's own "No" arrives with the store's claims
  assert.equal((await mac(w, {do: 'send', turn: got.turn, attempt: B}, later(30))).error, 'already');
  assert.equal((await mac(w, {do: 'send', turn: got.turn, attempt: B, person: true}, later(30))).status, 200);
  assert.deepEqual(await startJob(w.e, ACC, 'j1', 'run-2', later(90)), {refused: 'sent'});
});

test('how the server\'s Send ended is recorded: confirmed is sent for good, no word is unknown; a result for another attempt changes nothing', async () => {
  for (const [ended, state, kept] of [['confirmed', 'submitted', 'sent'], ['no_word', 'unknown', 'unknown']]) {
    const w = world(), hold = await held(w), {claim} = await send(w, hold);
    w.store.id = 'store-2';   // recorded even so
    await finishJob(w.e, ACC, 'j1', {turn: hold.turn, attempt: B, claim, urlKey: URL_KEY, ended}, hold.at);
    assert.deepEqual(ledger(w), ['claimed']);
    await finishJob(w.e, ACC, 'j1', {turn: hold.turn, attempt: A, claim, urlKey: URL_KEY, ended}, hold.at);
    assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [[kept], kept]);
    const got = await mac(w, {do: 'take'}, later(30));
    assert.equal(got.sent.state, state);
  }
});

/** A computer's Send, as the app asks it: take the job, then `send` with the job's link key. */
async function press(w, install, attempt, extra = {}, at = now) {
  const {turn} = await mac(w, {do: 'take'}, at, install);
  return mac(w, {do: 'send', turn, attempt, urlKey: URL_KEY, ...extra}, at, install);
}

test('two computers of one person cannot both send one job, one after the other or in the same second', async () => {
  const w = world(), first = await press(w, ME, A);
  assert.deepEqual([first.status, first.claim], [200, 'claim-1']);
  const second = await press(w, MY_SECOND, B);
  assert.deepEqual([second.status, second.error], [409, 'already']);
  assert.equal((await press(w, MY_SECOND, B, {person: true})).status, 409);
  const two = world(), turns = [await mac(two, {do: 'take'}, now, ME), await mac(two, {do: 'take'}, now, MY_SECOND)];
  const both = await Promise.all([[ME, A], [MY_SECOND, B]].map(([install, attempt], i) => mac(two, {do: 'send', turn: turns[i].turn, attempt, urlKey: URL_KEY}, now, install)));
  assert.deepEqual(both.map(each => each.status).sort(), [200, 409]);
  assert.equal(two.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n, 1);
});

test('asking again after a lost answer is the same Send; the other computer stays refused after it was confirmed', async () => {
  const w = world(), first = await press(w, ME, A);
  assert.equal((await press(w, ME, A)).status, 200);
  await mac(w, {do: 'told', attempt: A, ended: 'confirmed', claim: first.claim, urlKey: URL_KEY});
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['sent'], 'sent']);
  assert.equal((await press(w, MY_SECOND, B, {}, later(30))).status, 409);
});

test('a Send that could not be claimed is not permitted, and leaves no claim behind', async () => {
  for (const spoil of [w => { w.store.down = true; }, w => { w.store.consent = false; }, w => { delete w.e.SENT_KEY; }]) {
    const w = world();
    spoil(w);
    const got = await press(w, ME, A);
    assert.notEqual(got.status, 200);
    assert.deepEqual([ledger(w), [...w.store.claims], w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n], [[], [], 0]);
  }
});

test('a computer sent it: our server does not press it, and a job sent in the person\'s own browser is claimed for good', async () => {
  const w = world();
  await mac(w, {do: 'told', chrome: true, urlKey: URL_KEY});
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['sent'], 'sent']);
  assert.equal((await press(w, MY_SECOND, B)).status, 409);
});

test('an app that sends no link key works as before, and nothing is asked of the store', async () => {
  const w = world(), {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A})).status, 200);
  assert.deepEqual([ledger(w), w.store.asked], [[], []]);
});

test('taking a job again after `old_turn`: the take says whether anything was sent, so a computer keeps its filled form only when nothing was', async () => {
  const clean = world(), mine = await mac(clean, {do: 'take'}), hold = await held(clean);
  await stepJob(clean.e, ACC, 'j1', hold, hold.at);
  assert.equal((await mac(clean, {do: 'renew', turn: mine.turn}, hold.at)).error, 'old_turn');
  const again = await mac(clean, {do: 'take'}, later(9));
  assert.deepEqual([again.status, again.sent], [200, null]);
  const w = world(), old = await mac(w, {do: 'take'}), other = await held(w);
  await send(w, other);
  assert.equal((await mac(w, {do: 'renew', turn: old.turn}, other.at)).error, 'old_turn');
  assert.equal((await mac(w, {do: 'take'}, other.at)).status, 409);   // still being pressed
  const after = await mac(w, {do: 'take'}, later(30));
  assert.deepEqual([after.status, after.sent], [200, {state: 'unknown', ended: ''}]);
});

// Why (31 Dec 2026, checking the store's claims): the ledger's own word for the person's "No" is `not_sent`, which the app does not know and reads as "it may have gone out".
test('a job the person said was not sent refuses an automatic press in the word the app knows', async () => {
  const w = world(), got = await mac(w, {do: 'take'});
  await sent.claimJob(w.e, ACC, URL_KEY);
  w.records.db.prepare("UPDATE sent_jobs SET state = 'not_sent'").run();
  const refused = await mac(w, {do: 'send', turn: got.turn, attempt: B, urlKey: URL_KEY});
  assert.deepEqual([refused.status, refused.sent], [409, {state: 'not_submitted', ended: ''}]);
});

// The same calls against the account's real store object, not the stand-in above: a route asking for something the object does not answer refuses every Send that names its job.
test('with the real store: two computers cannot both send, and the server presses once after the computer is away', async () => {
  const w = world(), before = VERSIONS.store, objects = new Map();
  const bucket = () => { const m = new Map(); return {get: async n => (m.has(n) ? {arrayBuffer: async () => m.get(n).slice().buffer} : null), put: async (n, bytes) => { m.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (m.has(n) ? {} : null), delete: async n => { m.delete(n); }, list: async () => ({objects: []})}; };
  const storage = () => { const db = new DatabaseSync(':memory:'); return {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(row => ({...row}))}; }},
    transactionSync: work => work(), deleteAll: async () => {}}; };
  Object.assign(w.e, {STORE_KEYS: bucket(), STORE_FILES: bucket(), STORE_KEK: 'k'.repeat(32), STORE_SECRETS_SAVED: 'yes', ACCOUNT_STORE: {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, w.e));
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})}});
  VERSIONS.store = 1;   // nobody can say yes while no screen shows the words
  try {
    await agree(w.e, {account: ACC, install: ME, kind: 'store', version: 1});
    const first = await press(w, ME, A);
    assert.equal(first.status, 200);
    assert.ok(first.claim);
    assert.equal((await press(w, MY_SECOND, B)).status, 409);
    await mac(w, {do: 'told', attempt: A, ended: 'confirmed', claim: first.claim, urlKey: URL_KEY});
    assert.deepEqual(ledger(w), ['sent']);
    await mac(w, {do: 'here'});
    const at = new Date(Date.now() + 4 * 60_000), hold = await startJob(w.e, ACC, 'j2', 'run-1', at);   // the store stamps "seen" with the real clock
    assert.deepEqual(await stepJob(w.e, ACC, 'j2', hold, at), {ok: true});
    const got = await sendJob(w.e, ACC, 'j2', {turn: hold.turn, store: hold.store, urlKey: 'jobs.example/2', attempt: B}, at);
    assert.equal(got.press, true);
  } finally { VERSIONS.store = before; }
});
