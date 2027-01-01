// Guard: safety, money — without it our server could work on a job while the person's computer is there, press Send into a store that was taken over, or a waking computer could send it a second time.
// api/ready-handover.js (our server's side) against api/ready-lock.js (the computer's route) on real databases. The account's store object is stood in, following Server store's `handover` call. Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ready} from '../../../../api/ready.js';
import {claimForComputer, finishJob, settleElsewhere, sendJob, startJob, stepJob} from '../../../../api/ready-handover.js';
import {ME, SITE, keyOf, later, now, trial} from './held-trial.js';
import * as sent from '../../../../shared/store/sent.js';
import {agree, VERSIONS, withdraw} from '../../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../../shared/store/object.js';
import {d1} from './ready-world.js';

VERSIONS.store = 1;   // the words are shown in this file: without a standing yes the site writes nothing about a job (nobody can say yes while the version is 0)
const ACC = 'acc_me', URL_KEY = 'jobs.example/1', MY_SECOND = '33333333-2222-4333-8444-555555555555';
const A = '11111111-aaaa-4bbb-8ccc-000000000001', B = '11111111-aaaa-4bbb-8ccc-000000000002';

/** The store object's `handover` answers: a store id, when a computer was last seen, and one claim per job. */
function storeObject() {
  const s = {id: 'store-1', seen: '', computers: {}, claims: new Map(), holders: new Map(), consent: true, down: false, asked: []};
  const reply = (status, body) => new Response(JSON.stringify(body), {status});
  const handover = ({claim, finish, notSent, held, here, away, known}, at) => {
    if (!s.consent) return reply(403, {ok: false, error: 'no consent'});
    const say = got => reply(200, {...got, store: s.id});
    if (known && known !== s.id && !finish && !notSent) return reply(409, {ok: false, error: 'store changed', store: s.id});
    if (claim) { const who = `${claim.writer} ${claim.attempt}`; if (s.claims.has(claim.urlKey) && !(claim.by === 'person' && s.claims.get(claim.urlKey) === 'not_sent') && !(s.holders.get(claim.urlKey) === who && s.claims.get(claim.urlKey) === 'claimed')) return say({ok: false, state: s.claims.get(claim.urlKey)}); s.claims.set(claim.urlKey, 'claimed'); s.holders.set(claim.urlKey, who); return say({ok: true, claim: 'claim-1'}); }
    if (finish) { if (finish.state === 'failed_before_send') s.claims.delete(finish.urlKey); else s.claims.set(finish.urlKey, finish.state); return say({ok: true}); }
    if (notSent) { s.claims.set(notSent.urlKey, 'not_sent'); return say({ok: true}); }
    if (held) return say({ok: true, held: null});
    if (here) s.seen = s.computers[here] = at;
    return say({ok: true, lastSeen: s.seen, ...(away ? {computers: s.computers} : {})});
  };
  s.binding = {jurisdiction: () => ({idFromName: name => name, get: () => ({fetch: async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.where && !s.down) return Response.json({ok: true, state: 'mac'});   // not moved (api/ready-lock.js movedRefusal); not a handover question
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
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0004_sent_call.sql', import.meta.url), 'utf8'));
  records.db.exec(readFileSync(new URL('../../../../db/record-migrations/0005_sent_presses.sql', import.meta.url), 'utf8'));
  const w = trial('', {STORE: 'owner', STORE_SENDS: 'on', STORE_OWNER_ACCOUNT: ACC, ACCOUNT_STORE: store.binding, RECORDS: records, SENT_KEY: 'k'.repeat(40)});
  w.e.STATS.db.exec('DELETE FROM pro_devices');
  w.e.STATS.db.prepare("INSERT OR IGNORE INTO pro_accounts (id, email_hash, email, plan, status, created_at) VALUES (?, 'h', 'a@example.com', 'pro', 'active', 'x')").run(ACC);
  for (const install of [ME, MY_SECOND]) w.e.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, 'x', 'x')").run(install, ACC);
  records.db.prepare("INSERT INTO store_consents (account, kind, version, agreed_at, install) VALUES (?, 'store', 1, 'x', ?)").run(ACC, ME);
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

test('"No" while that Send is still on its way keeps its claim; once it is over, "No" frees it', async () => {
  const w = world(), {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 200);
  w.e.STATS.db.exec("INSERT INTO ready_batches (id, install, night, created_at) VALUES ('b1', '" + ME + "', 'n', 'x'); INSERT INTO ready_jobs (batch, job, state, attempt) VALUES ('b1', 'j1', 'filling', '" + A + "')");
  const early = await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY});
  assert.deepEqual([early.status, early.error], [409, 'sending']);
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['claimed'], 'claimed']);
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true})).error, 'already');
  w.e.STATS.db.exec("UPDATE ready_jobs SET state = 'prepared'");
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY})).status, 200);
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['not_sent'], 'not_sent']);
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY})).status, 200, 'the same "No" again');
});

test('a "No" already recorded, said again while a Send is on its way, is heard and frees nothing', async () => {
  const w = world(), {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 200);
  w.e.STATS.db.exec("UPDATE ready_attempts SET state = 'not_submitted', ended = 'person_not_sent'");
  w.e.STATS.db.exec("INSERT INTO ready_batches (id, install, night, created_at) VALUES ('b1', '" + ME + "', 'n', 'x'); INSERT INTO ready_jobs (batch, job, state, attempt) VALUES ('b1', 'j1', 'filling', '" + A + "')");
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY})).status, 200);
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['claimed'], 'claimed']);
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
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['not_sent'], 'not_sent']);
  assert.equal((await mac(w, {do: 'send', turn: got.turn, attempt: B}, later(30))).error, 'already');
  assert.equal((await mac(w, {do: 'send', turn: got.turn, attempt: B, urlKey: URL_KEY}, later(30))).error, 'already');
  assert.equal((await mac(w, {do: 'send', turn: got.turn, attempt: B, urlKey: URL_KEY, person: true}, later(30))).status, 200);
  assert.deepEqual([ledger(w), w.store.claims.get(URL_KEY)], [['claimed_by_person'], 'claimed']);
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
  const clean = world(), mine = await mac(clean, {do: 'take'}, later(-5)), hold = await held(clean);   // its hold ran out before it was last heard from
  await stepJob(clean.e, ACC, 'j1', hold, hold.at);
  assert.equal((await mac(clean, {do: 'renew', turn: mine.turn}, hold.at)).error, 'old_turn');
  const again = await mac(clean, {do: 'take'}, later(9));
  assert.deepEqual([again.status, again.sent], [200, null]);
  const w = world(), old = await mac(w, {do: 'take'}, later(-5)), other = await held(w);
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

// The same calls against the account's real store object, not the stand-in above (it knows nothing of who holds a claim): a route asking for something the object does not answer refuses every Send that names its job.
/** Runs `work(w, store)` with the real object. `store.state()` is its claim on the one job; `store.lose(kind, times)` carries out the next `claim`s or `finish`es and loses their answers. */
async function withRealStore(work) {
  const w = world(), before = VERSIONS.store, objects = new Map(), lost = {};
  let db;
  const bucket = () => { const m = new Map(); return {get: async n => (m.has(n) ? {arrayBuffer: async () => m.get(n).slice().buffer} : null), put: async (n, bytes) => { m.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (m.has(n) ? {} : null), delete: async n => { m.delete(n); }, list: async () => ({objects: []})}; };
  const storage = () => { db = new DatabaseSync(':memory:'); const own = db; return {sql: {exec: (q, ...v) => { const s = own.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(row => ({...row}))}; }},
    transactionSync: work => work(), deleteAll: async () => {}}; };
  Object.assign(w.e, {STORE_KEYS: bucket(), STORE_FILES: bucket(), STORE_KEK: 'k'.repeat(32), STORE_SECRETS_SAVED: 'yes', ACCOUNT_STORE: {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) objects.set(id, new AccountStoreObject({storage: storage()}, w.e));
    return {fetch: async (url, init) => {
      const kind = Object.keys(lost).find(one => lost[one] > 0 && JSON.parse(init.body)[one]), answer = await objects.get(id).fetch(new Request(url, init));
      if (!kind) return answer;
      lost[kind] -= 1;
      throw new Error('the answer was lost');
    }};
  }})}});
  VERSIONS.store = 1;   // nobody can say yes while no screen shows the words
  try {
    await agree(w.e, {account: ACC, install: ME, kind: 'store', version: 1});
    await work(w, {state: () => db.prepare('SELECT state FROM sends').all().map(row => row.state), lose: (kind, times = 1) => { lost[kind] = times; }});
  } finally { VERSIONS.store = before; }
}
const stats = w => w.e.STATS.db.prepare('SELECT install, state, ended FROM ready_attempts ORDER BY install').all().map(row => [row.install.startsWith('@') ? 'server' : 'computer', row.state, row.ended]);
const all = (w, store) => [ledger(w), store.state(), stats(w)];
const C = '11111111-aaaa-4bbb-8ccc-000000000003';

test('with the real store: two computers cannot both send, and the server presses once after the computer is away', () => withRealStore(async w => {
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
}));

/** As held(), on the real clock (the real store stamps "seen" with it). `minutes(n)` is n minutes after it. */
const minutes = n => new Date(Date.now() + n * 60_000);
async function heldNow(w) {
  await mac(w, {do: 'here'}, new Date());
  const at = minutes(4), hold = await startJob(w.e, ACC, 'j1', 'run-1', at);
  return {...hold, at};
}

/** The server pressed attempt A, went silent, the person took the job and answered "No". -> what the server still knows, and the computer's turn */
async function saidNo(w) {
  const hold = await heldNow(w), {claim} = await send(w, hold);
  const {turn} = await mac(w, {do: 'take'}, minutes(30));
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, minutes(30))).status, 200);
  return {turn, finish: ended => finishJob(w.e, ACC, 'j1', {turn: hold.turn, attempt: A, claim, urlKey: URL_KEY, ended}, minutes(31))};
}

test('a proof of sending that comes after the person\'s "No" wins everywhere, and nothing after it undoes it', () => withRealStore(async (w, store) => {
  const {turn, finish} = await saidNo(w);
  assert.equal(await finish('confirmed'), true);
  const proven = [['sent'], ['sent'], [['server', 'submitted', 'confirmed']]];
  assert.deepEqual(all(w, store), proven);
  for (const ended of ['no_word', 'not_taken']) await finish(ended);
  await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, minutes(32));
  assert.deepEqual(all(w, store), proven);
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true}, minutes(32))).error, 'already');
}));

test('a proof wins over a newer claim of another attempt, and that attempt\'s own end changes nothing', () => withRealStore(async (w, store) => {
  const {turn, finish} = await saidNo(w);
  const own = await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true}, minutes(30));
  assert.equal(own.status, 200);
  assert.equal(await finish('confirmed'), true);
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
  await mac(w, {do: 'told', attempt: B, ended: 'no_word', claim: own.claim, urlKey: URL_KEY}, minutes(32));
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
  assert.equal((await mac(w, {do: 'send', turn, attempt: C, urlKey: URL_KEY, person: true}, minutes(33))).error, 'already');
}));

test('a computer\'s late "confirmed" wins too, also over a newer claim of the person\'s other computer', () => withRealStore(async (w, store) => {
  const first = await press(w, ME, A);
  await mac(w, {do: 'told', attempt: A, ended: 'no_word', claim: first.claim, urlKey: URL_KEY});
  const turn = (await mac(w, {do: 'take'})).turn;
  await mac(w, {do: 'answer', sent: false});
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true})).status, 200);
  await mac(w, {do: 'told', attempt: A, ended: 'confirmed', claim: first.claim, urlKey: URL_KEY});
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
  assert.equal((await press(w, MY_SECOND, C, {person: true})).status, 409);
}));

test('the store\'s answer to a claim is lost: the same attempt gets through when it asks again, and so does another one when the claim was taken back', () => withRealStore(async (w, store) => {
  store.lose('claim');
  assert.equal((await press(w, ME, A)).status, 503);
  assert.deepEqual([ledger(w), store.state()], [[], ['failed_before_send']]);
  store.lose('claim');
  assert.equal((await press(w, ME, A)).status, 503);
  store.lose('claim'); store.lose('finish');
  assert.equal((await press(w, ME, A)).status, 503);
  const again = await press(w, ME, A);
  assert.equal(again.status, 200);
  assert.deepEqual([ledger(w), store.state(), (await press(w, ME, A)).claim], [['claimed'], ['claimed'], again.claim]);
}));

/** Every `finish` from here fails before the store sees it. */
function finishDown(w) {
  const real = w.e.ACCOUNT_STORE.jurisdiction;
  w.e.ACCOUNT_STORE.jurisdiction = () => { const space = real(); return {...space, get: id => { const stub = space.get(id); return {fetch: (url, init) => (JSON.parse(init.body).finish ? Promise.reject(new Error('down')) : stub.fetch(url, init))}; }}; };
  return () => { w.e.ACCOUNT_STORE.jurisdiction = real; };
}

test('the claim could not be taken back at all: the same attempt still gets it, in the store too', () => withRealStore(async (w, store) => {
  store.lose('claim');
  finishDown(w);
  assert.equal((await press(w, ME, A)).status, 503);
  assert.deepEqual(store.state(), ['claimed']);
  assert.equal((await press(w, ME, A)).status, 200);
}));

test('writing the permit fails after both claims: they are taken back, and the next ask goes through', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'}), batch = w.e.STATS.batch;
  w.e.STATS.batch = async () => { throw new Error('no database'); };
  await assert.rejects(() => mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY}));
  assert.deepEqual([ledger(w), store.state()], [[], ['failed_before_send']]);
  w.e.STATS.batch = batch;
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 200);
}));

test('a computer that was permitted and asks again after it lost the job keeps its claim: that permit may have been used', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 200);
  const batch = w.e.STATS.batch;
  w.e.STATS.batch = async () => { throw new Error('no database'); };
  await assert.rejects(() => mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY}));
  w.e.STATS.batch = batch;
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
}));

test('our server asking again for the same attempt never presses twice and takes nothing back', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w);
  assert.equal((await send(w, hold)).press, true);
  assert.deepEqual(await send(w, hold), {press: false, why: 'claimed'});
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  const two = await Promise.all([send(w, hold), send(w, hold)]);
  assert.deepEqual(two.map(each => each.press), [false, false]);
}));

test('two calls of our server for one attempt at once: one press, and its claim stays', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w), both = await Promise.all([send(w, hold), send(w, hold)]);
  assert.deepEqual(both.map(each => each.press).sort(), [false, true]);
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
}));

test('after our server\'s page took nothing, the person\'s own Send goes through', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w), {claim} = await send(w, hold);
  await finishJob(w.e, ACC, 'j1', {turn: hold.turn, attempt: A, claim, urlKey: URL_KEY, ended: 'not_taken'}, hold.at);
  const {turn} = await mac(w, {do: 'take'}, minutes(5));
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY}, minutes(5))).error, 'already');
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true}, minutes(5))).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['claimed_by_person'], ['claimed_by_person']]);
}));

test('"No" and then "I submitted it" closes the job as sent everywhere; a later "No" does not undo it', () => withRealStore(async (w, store) => {
  const first = await press(w, ME, A);
  await mac(w, {do: 'told', attempt: A, ended: 'no_word', claim: first.claim, urlKey: URL_KEY});
  const say = sent => mac(w, {do: 'answer', sent, urlKey: URL_KEY});
  assert.equal((await say(false)).status, 200);
  assert.equal((await say(true)).status, 200);
  const closed = [['sent'], ['sent'], [['computer', 'submitted', 'person_sent']]];
  assert.deepEqual(all(w, store), closed);
  assert.equal((await say(false)).error, 'settled');
  assert.deepEqual(all(w, store), closed);
  assert.equal((await press(w, MY_SECOND, B, {person: true})).status, 409);
}));

test('the same about our server\'s Send', () => withRealStore(async (w, store) => {
  const {turn} = await saidNo(w);
  assert.equal((await mac(w, {do: 'answer', sent: true, urlKey: URL_KEY}, minutes(30))).status, 200);
  const closed = [['sent'], ['sent'], [['server', 'submitted', 'person_sent']]];
  assert.deepEqual(all(w, store), closed);
  await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, minutes(31));
  assert.deepEqual(all(w, store), closed);
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true}, minutes(31))).error, 'already');
}));

test('"I submitted it" about an older Send closes the job and the newer one\'s row; an older "No" changes nothing', () => withRealStore(async (w, store) => {
  const first = await press(w, ME, A);
  await mac(w, {do: 'told', attempt: A, ended: 'no_word', claim: first.claim, urlKey: URL_KEY});
  await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY});
  const {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true})).status, 200);
  const say = sent => mac(w, {do: 'answer', sent, attempt: A, urlKey: URL_KEY});
  assert.equal((await say(false)).error, 'settled');
  assert.deepEqual(all(w, store), [['claimed_by_person'], ['claimed_by_person'], [['computer', null, null]]]);
  assert.equal((await say(true)).status, 200);
  assert.equal((await say(true)).status, 200);   // the same message twice
  assert.deepEqual(all(w, store), [['sent'], ['sent'], [['computer', 'submitted', 'person_sent']]]);
}));

test('"I submitted it" from their own browser, with nothing recorded before, closes the job', () => withRealStore(async (w, store) => {
  assert.equal((await mac(w, {do: 'answer', sent: true, chrome: true, urlKey: URL_KEY})).status, 200);
  assert.deepEqual(all(w, store), [['sent'], ['sent'], [['computer', 'submitted', 'confirmed']]]);
  assert.equal((await press(w, MY_SECOND, B, {person: true})).status, 409);
}));

/** Holds the answer of the next store claim back until `fail()`: the store has the claim, the first call does not know yet. */
function slowClaim(w) {
  const real = w.e.ACCOUNT_STORE.jurisdiction;
  let held = false, fail, reached;
  const arrived = new Promise(done => { reached = done; });
  w.e.ACCOUNT_STORE.jurisdiction = () => { const space = real(); return {...space, get: id => { const stub = space.get(id); return {fetch: async (url, init) => {
    const answer = await stub.fetch(url, init);
    if (held || !JSON.parse(init.body).claim) return answer;
    held = true;
    reached();
    return new Promise((_, reject) => { fail = () => reject(new Error('timed out')); });
  }}; }}; };
  return {arrived, fail: () => fail()};
}

test('a first call that fails after its retry got through takes nothing back: the store\'s slow answer', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'}), slow = slowClaim(w), ask = {do: 'send', turn, attempt: A, urlKey: URL_KEY};
  const first = mac(w, ask);
  await slow.arrived;
  assert.equal((await mac(w, ask)).status, 200);
  slow.fail();
  assert.equal((await first).status, 503);
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, B)).status, 409);
}));

test('a first call that fails after its retry got through takes nothing back: its own permit write', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'}), ask = {do: 'send', turn, attempt: A, urlKey: URL_KEY}, batch = w.e.STATS.batch;
  let fail, reached;
  const arrived = new Promise(done => { reached = done; });
  w.e.STATS.batch = () => { w.e.STATS.batch = batch; reached(); return new Promise((_, reject) => { fail = reject; }); };
  const first = mac(w, ask);
  await arrived;
  assert.equal((await mac(w, ask)).status, 200);
  fail(new Error('no database'));
  await assert.rejects(first);
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, B, {person: true})).status, 409);
}));

test('a claim left with no permit: the person\'s "No" frees it for their own Send, once it is older than a lock', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  store.lose('claim');
  const up = finishDown(w);
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 503);
  up();
  assert.deepEqual(store.state(), ['claimed']);   // the store kept it, the ledger did not
  const b = {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true}, no = at => mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, at);
  assert.equal((await mac(w, b)).error, 'already');
  assert.equal((await no(new Date())).error, 'sending');
  assert.equal((await no(minutes(4))).status, 200);
  assert.equal((await mac(w, {...b, person: false}, minutes(4))).error, 'already');
  assert.equal((await mac(w, b, minutes(4))).status, 200);
}));

test('a claim left by a server that died after it: the person\'s "No" frees it', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w), prepare = w.e.STATS.prepare;
  w.e.STATS.prepare = text => { if (text.includes("SELECT ?, 'server', ?, ?")) throw new Error('the worker died'); return prepare(text); };
  await assert.rejects(() => send(w, hold));
  w.e.STATS.prepare = prepare;
  const {turn} = await mac(w, {do: 'take'}, minutes(8));
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, minutes(8))).status, 200);
  assert.equal((await mac(w, {do: 'send', turn, attempt: B, urlKey: URL_KEY, person: true}, minutes(8))).status, 200);
}));

test('two computers with one attempt id (copied app data) are not both permitted', () => withRealStore(async w => {
  assert.equal((await press(w, ME, A)).status, 200);
  assert.equal((await press(w, MY_SECOND, A)).status, 409);
}));

test('a proof that cannot be written is reported, and saying it again writes it', () => withRealStore(async (w, store) => {
  const first = await press(w, ME, A), say = () => mac(w, {do: 'told', attempt: A, ended: 'confirmed', claim: first.claim, urlKey: URL_KEY});
  store.lose('finish');
  assert.equal((await say()).status, 503);
  const key = w.e.SENT_KEY;
  delete w.e.SENT_KEY;
  assert.equal((await say()).status, 503);
  w.e.SENT_KEY = key;
  assert.equal((await say()).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
  const two = await heldNow(w);
  assert.equal(two.refused, 'sent');
}));

test('the server\'s proof that cannot be written is not reported as recorded', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w), {claim} = await send(w, hold), finish = () => finishJob(w.e, ACC, 'j1', {turn: hold.turn, attempt: A, claim, urlKey: URL_KEY, ended: 'no_word'}, hold.at);
  store.lose('finish');
  assert.equal(await finish(), false);
  assert.equal(await finish(), true);
}));

test('their "No" about a computer\'s own Send reaches the ledger and the store at once; "Yes" naming another attempt counts with the store off too', () => withRealStore(async (w, store) => {
  const first = await press(w, ME, A);
  await mac(w, {do: 'told', attempt: A, ended: 'no_word', claim: first.claim, urlKey: URL_KEY});
  await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY});
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
  delete w.e.STORE;
  assert.equal((await mac(w, {do: 'answer', sent: true, attempt: B})).status, 200);
  assert.deepEqual(stats(w), [['computer', 'submitted', 'person_sent']]);
}));

/** A claim in both places with no permit, and `during` run between the "No" reading the claims and freeing them. */
const claimed = (w, at = now) => claimForComputer(w.e, ACC, URL_KEY, {attempt: A, install: ME}, at);
function between(w, kind, during) {
  const real = w.e.ACCOUNT_STORE.jurisdiction;
  let done = false;
  w.e.ACCOUNT_STORE = {jurisdiction: place => { const there = real(place); return {idFromName: there.idFromName, get: id => { const stub = there.get(id); return {fetch: async (url, init) => {
    const answer = await stub.fetch(url, init);
    if (!done && JSON.parse(init.body)[kind]) { done = true; await during(); }
    return answer;
  }}; }}; }};
}

test('the same attempt gets its permit between the "No" reading an old claim and freeing it: nothing is freed', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  await claimed(w);
  between(w, 'held', async () => assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY}, minutes(4))).status, 200));
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, undefined, URL_KEY, minutes(4)), 'young');
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, B, {person: true})).status, 409);
}));

test('a retry only as far as the ledger, between the reading and the freeing: the store is left alone too', () => withRealStore(async (w, store) => {
  await claimed(w);
  between(w, 'held', () => sent.claimJob(w.e, ACC, URL_KEY, minutes(4), {attempt: A, call: ME + '/again'}));
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, undefined, URL_KEY, minutes(4)), 'young');
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
}));

test('freed first, the late retry of that attempt is refused', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  await claimed(w);
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, undefined, URL_KEY, minutes(4)), 'freed');
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY}, minutes(4))).error, 'already');
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
}));

test('the ledger freed and the store not: refused for both computers, also for their own press on the other one', () => withRealStore(async (w, store) => {
  await claimed(w);
  const real = w.e.ACCOUNT_STORE.jurisdiction;
  w.e.ACCOUNT_STORE = {jurisdiction: place => { const there = real(place); return {idFromName: there.idFromName, get: id => { const stub = there.get(id); return {fetch: async (url, init) => {
    if (JSON.parse(init.body).notSent) throw new Error('the store did not answer');
    return stub.fetch(url, init);
  }}; }}; }};
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, undefined, URL_KEY, minutes(4)), 'later', 'half freed is not freed');
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, B)).status, 409);
  assert.equal((await press(w, MY_SECOND, B, {person: true})).status, 409);
  w.e.ACCOUNT_STORE = {jurisdiction: real};
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, undefined, URL_KEY, minutes(5)), 'freed', 'asked again, what is left is freed');
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
}));

test('a "No" about another computer\'s claim does not free it once its retry has it back', () => withRealStore(async (w, store) => {
  const turn = await orphan(w), ask = {do: 'send', turn, attempt: A, urlKey: URL_KEY};
  // Computer 2 says "No" four minutes later; computer 1 retries just before the ledger is freed.
  const prepare = w.e.RECORDS.prepare;
  let go, reached;
  const arrived = new Promise(done => { reached = done; }), gate = new Promise(done => { go = done; });
  w.e.RECORDS.prepare = text => {
    const statement = prepare(text);
    if (!/UPDATE sent_jobs SET state = CASE/.test(text)) return statement;
    return {bind: (...values) => ({run: async () => { reached(); await gate; return statement.bind(...values).run(); }})};
  };
  const no = mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, minutes(4), MY_SECOND);
  // The "No" must stop at the ledger's statement: if it ends first, the hook above no longer matches it (it hung the file, and CI, without saying so).
  assert.equal(await Promise.race([arrived.then(() => 'held'), no.then(() => 'ended')]), 'held');
  w.e.RECORDS.prepare = prepare;
  assert.equal((await mac(w, ask, minutes(4))).status, 200);
  go();
  assert.equal((await no).error, 'sending');
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal((await press(w, MY_SECOND, B, {person: true}, minutes(4))).status, 409);
}));

/** The request dies after both claims and never writes a permit (the worker died). -> the computer's turn */
async function orphan(w) {
  const {turn} = await mac(w, {do: 'take'}), batch = w.e.STATS.batch;
  let reached;
  const died = new Promise(done => { reached = done; });
  w.e.STATS.batch = () => { w.e.STATS.batch = batch; reached(); return new Promise(() => {}); };
  mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY});
  await died;
  return turn;
}

/** Computer 1 was permitted and never heard how it went. */
async function unproven(w) {
  const first = await press(w, ME, A);
  await mac(w, {do: 'told', attempt: A, ended: 'no_word', claim: first.claim, urlKey: URL_KEY});
}
const fromSecond = (w, sent, at) => mac(w, {do: 'answer', sent, urlKey: URL_KEY}, at, MY_SECOND);

test('another computer of the account answers for an unproven Send, once the claim is older than a lock: "No" opens the person\'s own Send', () => withRealStore(async (w, store) => {
  await unproven(w);
  assert.deepEqual((await press(w, MY_SECOND, B, {person: true})).sent, {state: 'unknown', ended: '', attempt: A, other: true});
  assert.equal((await fromSecond(w, false, new Date())).error, 'sending');   // clock: relative the real store stamps with the real clock
  assert.equal((await fromSecond(w, false, minutes(600))).status, 200);
  assert.deepEqual(all(w, store), [['not_sent'], ['not_sent'], [['computer', 'not_submitted', 'person_not_sent']]]);
  assert.equal((await press(w, MY_SECOND, B, {}, minutes(600))).status, 409);
  assert.equal((await press(w, MY_SECOND, B, {person: true}, minutes(600))).status, 200);
}));

test('another computer says "Yes": the job is closed, and the first computer\'s row says so', () => withRealStore(async (w, store) => {
  await unproven(w);
  assert.equal((await fromSecond(w, true, minutes(600))).status, 200);
  assert.deepEqual(all(w, store), [['sent'], ['sent'], [['computer', 'submitted', 'person_sent']]]);
  assert.equal((await press(w, MY_SECOND, B, {person: true}, minutes(600))).status, 409);
}));

test('a "Yes" after the claim was freed, with no row anywhere, still closes the job', () => withRealStore(async (w, store) => {
  await orphan(w);
  assert.equal((await mac(w, {do: 'answer', sent: false, urlKey: URL_KEY}, minutes(4))).status, 200);
  assert.equal((await mac(w, {do: 'answer', sent: true, attempt: A, urlKey: URL_KEY}, minutes(5))).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
}));

test('a "No" that does not reach the ledger is answered "later", and saying it again writes it', () => withRealStore(async (w, store) => {
  await unproven(w);
  const prepare = w.e.RECORDS.prepare, no = () => mac(w, {do: 'answer', sent: false, attempt: A, urlKey: URL_KEY});
  w.e.RECORDS.prepare = () => { throw new Error('down'); };
  assert.equal((await no()).status, 503);
  w.e.RECORDS.prepare = prepare;
  assert.equal((await no()).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
}));

// Coordinator, 31 Dec 2026: a "Yes" that arrives after the copy was deleted (or Always on turned off, which deletes it) stores neither the job nor the link again, whatever the app sends.
const takenBack = w => withdraw(w.e, ACC, 'store');
const rows = w => w.records.db.prepare('SELECT job, state FROM sent_jobs').all().map(each => [each.job, each.state]);

test('named, then deleted, then a late "Yes": the claim that is there is closed, and nothing else is written', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 200);
  const [[job]] = rows(w);
  await takenBack(w);
  const before = store.state();
  assert.equal((await mac(w, {do: 'answer', sent: true, urlKey: URL_KEY}, later(5))).status, 200);
  assert.deepEqual([rows(w), store.state()], [[[job, 'sent']], before], 'the same row, closed; nothing into the store');
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: URL_KEY}, later(6))).status, 200);
  assert.deepEqual(rows(w), [[job, 'sent']]);
}));

test('deleted with no claim left: a late "Yes", a confirmation and a Send in their own browser store nothing', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: URL_KEY})).status, 200);
  await takenBack(w);
  w.records.db.prepare('DELETE FROM sent_jobs').run();
  const before = store.state();
  assert.equal((await mac(w, {do: 'answer', sent: true, urlKey: URL_KEY}, later(5))).status, 200);
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: URL_KEY}, later(6))).status, 200);
  assert.equal((await mac(w, {do: 'told', chrome: true, job: 'j2', urlKey: 'jobs.example/2'}, later(7))).status, 200);
  assert.deepEqual([rows(w), store.state()], [[], before]);
}));

test('after deletion a Send that names its job is not held up and claims nothing; a job proven sent is still refused', () => withRealStore(async (w, store) => {
  assert.equal((await mac(w, {do: 'told', chrome: true, urlKey: URL_KEY})).status, 200);
  await takenBack(w);
  const kept = rows(w);
  assert.equal(kept[0][1], 'sent');
  const other = await mac(w, {do: 'take', job: 'j2'}, later(1));
  assert.equal((await mac(w, {do: 'send', job: 'j2', turn: other.turn, attempt: B, urlKey: 'jobs.example/2'}, later(1))).status, 200);
  assert.deepEqual(rows(w), kept);
  const again = await mac(w, {do: 'take', job: 'j3'}, later(2), MY_SECOND);
  const refused = await mac(w, {do: 'send', job: 'j3', turn: again.turn, attempt: C, urlKey: URL_KEY}, later(2), MY_SECOND);
  assert.deepEqual([refused.status, refused.error, refused.sent.state], [409, 'already', 'sent']);
}));

// The late word carries the job's link also after a deletion (31 Dec 2026), so the link must reach no log, no alert and no row on that path, also when writing fails.
test('a late "Yes" after deletion leaves the link in no log and no database row', () => withRealStore(async (w, store) => {
  const link = 'jobs.example/SECRET-7f3', said = [], kept = {};
  for (const name of ['log', 'warn', 'error', 'info']) { kept[name] = console[name]; console[name] = (...words) => said.push(words.map(String).join(' ')); }
  try {
    const {turn} = await mac(w, {do: 'take'});
    assert.equal((await mac(w, {do: 'send', turn, attempt: A, urlKey: link})).status, 200);
    await takenBack(w);
    assert.equal((await mac(w, {do: 'answer', sent: true, urlKey: link}, later(5))).status, 200);
    assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: link}, later(6))).status, 200);
    const prepare = w.records.prepare;
    w.records.prepare = () => { throw new Error('no database'); };
    assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: link}, later(7))).status, 503);
    w.records.prepare = prepare;
  } finally { Object.assign(console, kept); }
  const tables = db => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({name}) => db.prepare(`SELECT * FROM "${name}"`).all());
  assert.ok(said.length, 'the failed write is said');
  assert.doesNotMatch(JSON.stringify([said, tables(w.e.STATS.db), tables(w.records.db), store.state()]), /SECRET-7f3/);
}));

// A press in the person's own Chrome asks for no permit: its word is how the account learns of it (Coordinator, 31 Dec 2026, from Scout's two computers).
const press0 = (w, attempt, more = {}, at = now, install = ME) => mac(w, {do: 'told', attempt, ended: 'no_word', urlKey: URL_KEY, ...more}, at, install);
const no = (w, at, install = ME, more = {}) => mac(w, {do: 'answer', sent: false, urlKey: URL_KEY, ...more}, at, install);
const elsewhere = async (w, at) => { const {turn} = await mac(w, {do: 'take'}, at, MY_SECOND); return mac(w, {do: 'send', turn, attempt: C, urlKey: URL_KEY}, at, MY_SECOND); };

test('a press whose outcome is open claims the job: another computer cannot send it, saying it again changes nothing, and their "No" frees it for their own Send', () => withRealStore(async (w, store) => {
  assert.equal((await press0(w, A)).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['unknown'], ['unknown']]);
  assert.equal((await press0(w, A, {}, later(1))).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['unknown'], ['unknown']]);
  assert.equal((await elsewhere(w, later(2))).status, 409);
  assert.equal((await no(w, later(3))).status, 200);   // the form refused it: their "No", with no attempt named
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
  assert.equal((await press0(w, A, {}, later(4))).status, 200);
  assert.deepEqual(ledger(w), ['not_sent'], 'the old word, said again, takes nothing back');
  assert.equal((await press0(w, B, {}, later(5))).status, 200);
  assert.deepEqual(ledger(w), ['unknown'], 'their next press is a new one');
}));

test('the "No" frees the press also when this computer had an older, unnamed Send noted for the job', () => withRealStore(async (w, store) => {
  const {turn} = await mac(w, {do: 'take'});
  assert.equal((await mac(w, {do: 'send', turn, attempt: A})).status, 200);
  assert.equal((await press0(w, B, {}, later(1))).status, 200);
  assert.deepEqual(ledger(w), ['unknown']);
  assert.equal((await no(w, later(2))).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['not_sent'], ['not_sent']]);
}));

test('a press is not claimed without the link, without the standing yes, or when it cannot be written; then it is said again', () => withRealStore(async (w, store) => {
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'no_word'})).status, 200);
  assert.deepEqual(ledger(w), []);
  const prepare = w.records.prepare;
  w.records.prepare = () => { throw new Error('no database'); };
  assert.equal((await press0(w, A, {}, later(1))).status, 503);
  w.records.prepare = prepare;
  await takenBack(w);
  assert.equal((await press0(w, A, {}, later(2))).status, 200);
  assert.deepEqual(rows(w), []);
}));

test('asked about another computer\'s Send: "No", and later "Yes, it was sent" closes the job for both', () => withRealStore(async (w, store) => {
  assert.equal((await press0(w, A, {}, minutes(0))).status, 200);
  const refused = await elsewhere(w, minutes(5));
  assert.deepEqual([refused.sent.other, refused.sent.attempt], [true, A]);
  assert.equal((await no(w, minutes(6), MY_SECOND, {attempt: A})).status, 200);
  assert.equal((await mac(w, {do: 'answer', sent: true, attempt: A, urlKey: URL_KEY}, minutes(7), MY_SECOND)).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['sent'], ['sent']]);
  assert.equal((await elsewhere(w, minutes(20))).status, 409);
}));

test('a job a computer took and did not give back is not started until that computer is heard from after the hold ran out', async () => {
  const w = world();
  await mac(w, {do: 'here'});
  await mac(w, {do: 'take'}, later(1));   // taken after its last word, then silent: it may have pressed Submit in its own browser
  assert.deepEqual(await startJob(w.e, ACC, 'j1', 'run-1', later(10)), {refused: 'computer'});
  await mac(w, {do: 'here'}, later(2));   // heard while it still held the job: it says nothing of what came after
  assert.deepEqual(await startJob(w.e, ACC, 'j1', 'run-1', later(10)), {refused: 'computer'});
  await mac(w, {do: 'here'}, later(5));
  assert.ok((await startJob(w.e, ACC, 'j1', 'run-1', later(10))).turn > 0);
});

test('a job given back is started at once; one of two computers still unheard keeps it; another job is not touched', async () => {
  const back = world(), {turn} = await mac(back, {do: 'take'});
  await mac(back, {do: 'give', turn});
  assert.ok((await held(back)).turn > 0);
  const two = world();
  await mac(two, {do: 'here'});
  await mac(two, {do: 'take'}, later(1), MY_SECOND);
  await mac(two, {do: 'here'}, later(2));
  assert.deepEqual(await startJob(two.e, ACC, 'j1', 'run-1', later(10)), {refused: 'computer'});
  assert.ok((await startJob(two.e, ACC, 'j2', 'run-1', later(10))).turn > 0);
});
// Why (1 Jan 2027): with the store open for the owner and no yes yet, every Send of their computer answered "later". Without a yes the computer sends as with the handover off; our server still cannot.
const attempts = w => w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_attempts').get().n;
const yes = records => records.db.prepare("INSERT INTO store_consents (account, kind, version, install, agreed_at) VALUES ('acc_me', 'store', 1, 'x', 'x')").run();
const noYes = () => { const w = world(); w.records.db.exec('DELETE FROM store_consents'); w.store.consent = false; return w; };
const giveYes = w => { yes(w.records); w.store.consent = true; };
const takeYes = w => { w.records.db.exec("UPDATE store_consents SET withdrawn_at = 'x'"); w.store.consent = false; };

test('no yes: the computer sends and reports as ever, nothing is recorded, and our server still does not send', async () => {
  const w = noYes(), got = await press(w, ME, A);
  assert.deepEqual([got.status, got.claim, attempts(w)], [200, undefined, 1]);
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: URL_KEY})).status, 200);
  await mac(w, {do: 'told', chrome: true, urlKey: 'jobs.example/2'});
  assert.deepEqual([ledger(w), [...w.store.claims]], [[], []]);
  assert.equal((await startJob(w.e, ACC, 'j2', 'run-1', later(4))).refused, 'consent');
});

test('the store not answering still means later', async () => {
  const w = world();
  w.store.down = true;
  assert.equal((await press(w, ME, A)).status, 503);
  const gone = world();
  gone.records.db.exec('DROP TABLE store_consents');
  assert.equal((await press(gone, ME, A)).status, 503, 'a yes that cannot be read is not a no');
});

for (const [ended, state] of [['confirmed', 'sent'], ['no_word', 'unknown']]) {
  test(`a yes given between a Send and its end (${ended}): the end is recorded, so the job is not sent again`, async () => {
    const w = noYes();
    await press(w, ME, A);
    giveYes(w);
    assert.equal((await mac(w, {do: 'told', attempt: A, ended, urlKey: URL_KEY})).status, 200);
    assert.deepEqual(ledger(w), [state]);
    assert.equal((await press(w, MY_SECOND, B)).status, 409);
  });
}

test('a yes taken back after a claim: the end is still recorded there, and the job is not sent again', async () => {
  const w = world(), first = await press(w, ME, A);
  takeYes(w);
  assert.equal((await press(w, MY_SECOND, B)).status, 409, 'while the first is on its way');
  assert.equal((await press(w, ME, A)).status, 200, 'the same Send, its answer lost');
  assert.equal((await mac(w, {do: 'told', attempt: A, ended: 'confirmed', claim: first.claim, urlKey: URL_KEY})).status, 200);
  assert.deepEqual(ledger(w), ['sent']);
  assert.equal((await press(w, MY_SECOND, B)).status, 409);
});

test('a yes to other words is no yes: the computer sends, nothing is recorded, also for their own browser', async () => {
  const w = world();
  w.records.db.exec('UPDATE store_consents SET version = 2');
  w.store.consent = false;
  assert.equal((await press(w, ME, A)).status, 200);
  await mac(w, {do: 'told', attempt: A, ended: 'confirmed', urlKey: URL_KEY});
  await mac(w, {do: 'told', chrome: true, urlKey: 'jobs.example/2'});
  assert.deepEqual([ledger(w), [...w.store.claims]], [[], []]);
});

test('a late claim the store cannot take answers later, so the report is said again and the Send gets recorded', async () => {
  const w = noYes();
  await press(w, ME, A);
  giveYes(w);
  w.store.down = true;
  const report = {do: 'told', attempt: A, ended: 'no_word', urlKey: URL_KEY};
  assert.equal((await mac(w, report)).status, 503);
  w.store.down = false;
  assert.equal((await mac(w, report)).status, 200);
  assert.deepEqual(ledger(w), ['unknown']);
});

test('a standing yes is read once: a second read that fails cannot turn it into no yes', async () => {
  const w = world(), prepare = w.records.prepare.bind(w.records);
  let reads = 0;
  w.e.RECORDS = {...w.records, prepare: sql => { if (/^SELECT[^(]* FROM store_consents/.test(sql) && ++reads > 1) throw new Error('down'); return prepare(sql); }};
  assert.equal((await press(w, ME, A)).status, 200);
  assert.deepEqual(ledger(w), ['claimed']);
});

test('a "No" about this computer\'s own press frees no other attempt: our server\'s unproven Send stays unproven', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w), pressed = await send(w, hold, hold.at, B);
  assert.equal(pressed.press, true);
  await finishJob(w.e, ACC, 'j1', {turn: hold.turn, attempt: B, claim: pressed.claim, urlKey: URL_KEY, ended: 'no_word'}, hold.at);
  await mac(w, {do: 'take'}, minutes(10));
  assert.equal((await press0(w, A, {}, minutes(11))).status, 200);   // sent by hand in their own Chrome: the claim is refused, the press is noted
  for (const more of [{attempt: A}, {}]) {
    assert.equal((await no(w, minutes(30), ME, more)).status, 200);
    assert.deepEqual([ledger(w), store.state()], [['unknown'], ['unknown']]);
    assert.deepEqual(w.e.STATS.db.prepare('SELECT ended FROM ready_attempts WHERE attempt = ?').all(B).map(row => row.ended), ['no_word']);
  }
}));

// Why (1 Jan 2027, Gitar on #905): with no yes ever given the record is not even read (reading it writes the key's mark), so a missing SENT_KEY changes nothing for that computer.
test('never a yes, and no SENT_KEY: every word of the computer is taken as with the handover off, and the record is not touched', async () => {
  const w = noYes();
  delete w.e.SENT_KEY;
  assert.equal((await press(w, ME, A)).status, 200);
  for (const words of [{do: 'told', attempt: A, ended: 'no_word'}, {do: 'told', attempt: A, ended: 'confirmed'}, {do: 'told', chrome: true}, {do: 'answer', sent: true}]) {
    assert.equal((await mac(w, {...words, urlKey: URL_KEY})).status, 200, JSON.stringify(words));
  }
  assert.equal((await press(w, MY_SECOND, B)).status, 200, 'as with the handover off: nothing joins the two computers');
  const count = table => w.records.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  assert.deepEqual([count('sent_jobs'), count('sent_key')], [0, 0]);
});

// Why (1 Jan 2027, #937 review): a late "No" that names an older attempt freed whatever claim was open by then.
test('a "No" that names an attempt frees no other one, on a computer with no row', () => withRealStore(async (w, store) => {
  await claimed(w);
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, B, URL_KEY, minutes(9)), '');
  assert.deepEqual([ledger(w), store.state()], [['claimed'], ['claimed']]);
  assert.equal(await settleElsewhere(w.e, ACC, MY_SECOND, null, A, URL_KEY, minutes(9)), 'freed');
}));

test('a "No" that names an older attempt leaves our server\'s newer Send alone', () => withRealStore(async (w, store) => {
  const hold = await heldNow(w);
  await send(w, hold);
  const before = all(w, store);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: B, urlKey: URL_KEY}, minutes(30))).error, 'settled');
  assert.deepEqual(all(w, store), before);
}));

// Why (1 Jan 2027, second read of #5584): A's permit answer was lost, B's press in Chrome found the job held and left no trace, and A's "not taken" then let A send it again.
test('a press heard while a lost permit holds the job is kept: the holder\'s "not taken" frees nothing, and the presser\'s own "No" does', async () => {
  const w = world(), C = '11111111-aaaa-4bbb-8ccc-000000000003', D = '11111111-aaaa-4bbb-8ccc-000000000004';
  const a = await mac(w, {do: 'take'});
  const send_ = attempt => mac(w, {do: 'send', turn: a.turn, attempt, person: true, urlKey: URL_KEY});
  assert.equal((await send_(C)).status, 200);
  assert.equal((await mac(w, {do: 'told', attempt: B, ended: 'no_word', urlKey: URL_KEY}, now, MY_SECOND)).status, 200);
  assert.deepEqual(ledger(w), ['unknown']);
  await mac(w, {do: 'told', attempt: C, ended: 'not_taken', urlKey: URL_KEY});
  assert.equal((await send_(D)).status, 409);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: B, urlKey: URL_KEY}, now, MY_SECOND)).status, 200);
  assert.equal((await send_(D)).status, 200);
});

test('with the real store: A pressed, B pressed in Chrome, B says "No": nobody sends until A\'s attempt is answered too', () => withRealStore(async (w, store) => {
  const D = '11111111-aaaa-4bbb-8ccc-00000000000d', E = '11111111-aaaa-4bbb-8ccc-00000000000e', theirs = {person: true};
  const first = await press(w, ME, C, theirs);
  await mac(w, {do: 'told', attempt: B, ended: 'no_word', urlKey: URL_KEY}, now, MY_SECOND);
  await mac(w, {do: 'told', attempt: C, ended: 'no_word', urlKey: URL_KEY, claim: first.claim});
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: B, urlKey: URL_KEY}, now, MY_SECOND)).status, 200);
  assert.deepEqual([ledger(w), store.state()], [['unknown'], ['unknown']], 'A\'s open press holds the claim again');
  const onB = await press(w, MY_SECOND, E, theirs);
  assert.deepEqual([onB.status, onB.sent.attempt, onB.sent.other], [409, C, true], 'B is asked about A\'s attempt');
  assert.equal((await press(w, ME, D, theirs)).status, 409);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: C, urlKey: URL_KEY})).status, 200);
  assert.equal((await press(w, ME, D, theirs)).status, 200);
}));

// Why (1 Jan 2027, Coordinator's question on #905): A had pressed with no word, B's press in Chrome found the row open and left no trace, and A's "No" then freed the job.
test('with the real store: B presses in Chrome after A pressed with no word, and A\'s "No" alone frees nothing', () => withRealStore(async w => {
  const D = '11111111-aaaa-4bbb-8ccc-00000000000d', theirs = {person: true};
  const first = await press(w, ME, C, theirs);
  await mac(w, {do: 'told', attempt: C, ended: 'no_word', urlKey: URL_KEY, claim: first.claim});
  await mac(w, {do: 'told', attempt: B, ended: 'no_word', urlKey: URL_KEY}, now, MY_SECOND);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: C, urlKey: URL_KEY})).status, 200);
  assert.equal((await press(w, ME, D, theirs)).status, 409);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: B, urlKey: URL_KEY}, now, MY_SECOND)).status, 200);
  assert.equal((await press(w, ME, D, theirs)).status, 200);
}));

// Why (1 Jan 2027, Coordinator): a job id is made from the raw address (a tracking link gives another one); only the link key is the same on two computers.
test('with the real store: the two computers know the job by different ids, and A\'s "No" alone still frees nothing', () => withRealStore(async w => {
  const D = '11111111-aaaa-4bbb-8ccc-00000000000d', theirs = {person: true};
  const first = await press(w, ME, C, theirs);
  await mac(w, {do: 'told', attempt: C, ended: 'no_word', urlKey: URL_KEY, claim: first.claim});
  await mac(w, {do: 'told', attempt: B, ended: 'no_word', urlKey: URL_KEY, job: 'j9'}, now, MY_SECOND);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: C, urlKey: URL_KEY})).status, 200);
  assert.equal((await press(w, ME, D, theirs)).status, 409);
  assert.equal((await mac(w, {do: 'answer', sent: false, attempt: B, urlKey: URL_KEY, job: 'j9'}, now, MY_SECOND)).status, 200);
  assert.equal((await press(w, ME, D, theirs)).status, 200);
}));

test('with the real store: a "No" the ledger could not write is answered "later", and said again it is taken and guards the same', () => withRealStore(async w => {
  const D = '11111111-aaaa-4bbb-8ccc-00000000000d', theirs = {person: true};
  const first = await press(w, ME, C, theirs);
  await mac(w, {do: 'told', attempt: C, ended: 'no_word', urlKey: URL_KEY, claim: first.claim});
  await mac(w, {do: 'told', attempt: B, ended: 'no_word', urlKey: URL_KEY}, now, MY_SECOND);
  const whole = w.records.prepare;
  w.records.prepare = sql => { if (/UPDATE sent_jobs SET state = CASE/.test(sql)) throw new Error('the database is away'); return whole.call(w.records, sql); };
  const no_ = () => mac(w, {do: 'answer', sent: false, attempt: C, urlKey: URL_KEY});
  assert.equal((await no_()).status, 503);
  w.records.prepare = whole;
  assert.equal((await no_()).status, 200);
  assert.equal((await press(w, ME, D, theirs)).status, 409);
}));

// Why (1 Jan 2027, Codex on #938): an old report said again listed the answered press once more, and a later "No" handed the job back to it.
test('with the real store: an old "no word" said again after their "No" does not ask about it a second time', () => withRealStore(async w => {
  const D = '11111111-aaaa-4bbb-8ccc-00000000000d', theirs = {person: true};
  const first = await press(w, ME, C, theirs), old = {do: 'told', attempt: C, ended: 'no_word', urlKey: URL_KEY, claim: first.claim};
  await mac(w, old);
  await mac(w, {do: 'answer', sent: false, attempt: C, urlKey: URL_KEY}, minutes(5));
  await mac(w, old, minutes(5));
  const second = await press(w, MY_SECOND, B, theirs, minutes(6));
  assert.equal(second.status, 200);
  await mac(w, {do: 'told', attempt: B, ended: 'no_word', urlKey: URL_KEY, claim: second.claim}, minutes(7), MY_SECOND);
  await mac(w, {do: 'answer', sent: false, attempt: B, urlKey: URL_KEY}, minutes(12), MY_SECOND);
  assert.equal((await press(w, MY_SECOND, D, theirs, minutes(13))).status, 200);
}));
