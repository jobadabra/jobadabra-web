// Guard: safety, money, privacy — without it the person's computer and our server could both send one application, an old Stop could end a newer run, or a Send could go out after the person said "it was sent".
// Plays api/ready-lock.js through the real routes and the real database; only the server's container is stood in. Everyone here is made up. Owner, 23 Dec 2026: "Yes, both rules".
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {ready, readyToken, sweep} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';
import {heldFor} from '../../../../api/ready-held-press.js';
import {endHolds} from '../../../../api/ready-hold.js';
import {seal} from '../../../../shared/notify-vault.js';
import {ME, OTHER, SITE, auto, begun, fill, job, keyOf, later, now, trial} from './held-trial.js';

const A = '11111111-aaaa-4bbb-8ccc-000000000001', B = '11111111-aaaa-4bbb-8ccc-000000000002', C = '11111111-aaaa-4bbb-8ccc-000000000003';
const post = async (w, path, body, headers, at = now) => {
  const response = await ready(new Request(`${SITE}/api/ready/${path}`, {method: 'POST', headers, body: JSON.stringify(body)}), w.e, at);
  return {status: response.status, ...(await response.json())};
};
const lock = async (w, body, at = now, install = ME) => post(w, 'lock', {job: 'j1', ...body}, await keyOf(install), at);
const app = async (w, path, body, at = now) => post(w, path, body, await keyOf(ME), at);
const server = async (w, id, path, body, at = now) => post(w, path, body, {authorization: `Bearer ${await readyToken(w.e, id)}`}, at);
const runs = async (w, at = now) => (await ready(new Request(`${SITE}/api/ready/runs`, {headers: await keyOf(ME)}), w.e, at)).json();
const row = w => w.e.STATS.db.prepare("SELECT * FROM ready_locks WHERE job = 'j1'").get();
const attempts = w => w.e.STATS.db.prepare('SELECT job, attempt, state, ended FROM ready_attempts').all().map(each => ({...each}));
const counted = w => Object.fromEntries(w.e.STATS.db.prepare('SELECT what, n FROM ready_lock_days').all().map(each => [each.what, each.n]));
const jobState = (w, id = 'j1') => { const got = w.e.STATS.db.prepare('SELECT state, wall FROM ready_jobs WHERE job = ? ORDER BY rowid DESC').get(id); return [got.state, got.wall || '']; };
const site = () => trial('', {READY_AUTO: 'on'});
/** Runs `work` with Telegram standing in. -> the texts it was sent. */
async function telegram(w, work) {
  const real = globalThis.fetch, sent = [];
  for (const file of ['0133_notify.sql', '0162_notify_text.sql']) w.e.STATS.db.exec(readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8'));
  w.e.NOTIFY_SECRET = 'notify-secret-for-tests';
  w.e.STATS.db.prepare("INSERT INTO notify_channels (channel, token_enc, chat_id, bot_name, chat_title, at) VALUES ('engineering', ?, '1', 'b', 'c', 'x') ON CONFLICT DO NOTHING").run(await seal(w.e, '1:made-up'));
  globalThis.fetch = async (_url, options) => { sent.push(String(options?.body)); return Response.json({ok: true, result: {message_id: 1}}); };
  try { await work(); } finally { globalThis.fetch = real; }
  return sent;
}
/** A run our server has started (task fill, or auto with `make`). -> {w, id} */
async function started(make = fill, w = site(), jobs = [job()]) {
  const made = await app(w, 'batch', make(jobs));
  assert.equal(made.status, 200, JSON.stringify(made));
  await tick(w.e, now);
  return {w, id: made.batch};
}

test('one owner: while the server fills a job the computer cannot take it; once the server gave it back it can, and the server\'s next step is told to stop', async () => {
  const {w, id} = await started();
  assert.equal((await server(w, id, 'progress', {job: 'j1', step: 'form'})).stop, false);
  assert.equal(row(w).owner, 'server');
  const no = await lock(w, {do: 'take'});
  assert.deepEqual([no.status, no.error], [409, 'server']);
  await server(w, id, 'result', {job: 'j1', state: 'partial', filled: 3, left: 1});
  const got = await lock(w, {do: 'take'});
  assert.deepEqual([got.status, got.sent, row(w).owner], [200, null, 'computer']);
});

test('a form still waiting in line is the computer\'s to take: the server\'s row ends, its place of the day comes back, and a late start fills nothing', async () => {
  const w = site(), made = await app(w, 'batch', fill()), used = () => w.e.STATS.db.prepare('SELECT fills FROM ready_read_days WHERE install = ?').get(ME).fills;
  assert.equal(used(), 1);
  assert.equal((await lock(w, {do: 'take'})).status, 200);
  assert.deepEqual([jobState(w), used()], [['stopped', 'elsewhere'], 0]);
  assert.notEqual((await server(w, made.batch, 'progress', {job: 'j1', step: 'opening'})).stop, false);
  assert.equal(row(w).owner, 'computer');
});

test('the server never starts a job the computer holds; a computer that went silent for 3 minutes loses it to the next run, and its Send is then refused', async () => {
  const w = site(), mine = await lock(w, {do: 'take'}), {id} = await started(fill, w);
  assert.equal((await server(w, id, 'progress', {job: 'j1', step: 'opening'}, later(2))).stop, true);
  assert.deepEqual(jobState(w), ['stopped', 'elsewhere']);
  const two = site(), first = await lock(two, {do: 'take'}), run = await started(fill, two);
  assert.equal((await server(two, run.id, 'progress', {job: 'j1', step: 'opening'}, later(4))).stop, false);
  assert.ok(row(two).turn > first.turn);
  for (const body of [{do: 'renew'}, {do: 'give'}, {do: 'send', attempt: A}, {do: 'send', attempt: A, person: true}]) assert.equal((await lock(two, {turn: first.turn, ...body}, later(4))).error, 'old_turn', body.do);
  assert.deepEqual([attempts(two), counted(two)], [[], {ran_out: 1, old_turn: 4}]);
  assert.equal(mine.status, 200);
});

test('a server that went silent loses the job: the computer takes it, and the old run can neither go on nor press', async () => {
  const {w, id} = await started(auto);
  await server(w, id, 'progress', {job: 'j1', step: 'form'});
  assert.equal((await lock(w, {do: 'take'}, later(2))).error, 'server');
  assert.equal((await lock(w, {do: 'take'}, later(4))).status, 200);
  assert.notEqual((await server(w, id, 'reserve', {job: 'j1'}, later(4))).status, 200);
  assert.deepEqual(attempts(w), []);
});

test('one Send: the server pressed, so the computer cannot take the job until it said how it ended, and then learns it was sent', async () => {
  const {w, id} = await started(auto);
  await server(w, id, 'progress', {job: 'j1', step: 'submitting'});
  const permit = await server(w, id, 'reserve', {job: 'j1'});
  assert.equal(permit.status, 200, JSON.stringify(permit));
  assert.equal((await lock(w, {do: 'take'}, later(10))).error, 'sending', 'also when its lock ran out');
  await server(w, id, 'result', {job: 'j1', state: 'submitted', attempt: permit.attempt, proof: {}}, later(10));
  const got = await lock(w, {do: 'take'}, later(11));
  assert.deepEqual([got.status, got.sent], [200, {state: 'submitted', ended: 'confirmed'}]);
  for (const person of [false, true]) assert.equal((await lock(w, {do: 'send', turn: got.turn, attempt: B, person}, later(11))).error, 'already');
});

test('one Send: the computer sent, so no run of ours may; asking again after a lost answer finds the same permit', async () => {
  const w = site(), {turn} = await lock(w, {do: 'take'});
  assert.equal((await lock(w, {do: 'send', turn, attempt: A})).status, 200);
  assert.equal((await lock(w, {do: 'send', turn, attempt: A})).status, 200);
  assert.equal((await lock(w, {do: 'send', turn, attempt: B})).error, 'already');
  await lock(w, {do: 'told', attempt: A, ended: 'no_word'});
  assert.equal((await lock(w, {do: 'send', turn, attempt: A})).error, 'already', 'it may have gone');
  await lock(w, {do: 'give', turn});
  const {id} = await started(auto, w);
  await server(w, id, 'progress', {job: 'j1', step: 'submitting'});
  assert.deepEqual([(await server(w, id, 'reserve', {job: 'j1'})).error, attempts(w).length], ['already', 1]);
});

test('"Was it sent?": No lets only the person\'s own Send go again; Yes and a confirmation let nobody', async () => {
  const sent = async () => { const w = site(), {turn} = await lock(w, {do: 'take'}); await lock(w, {do: 'send', turn, attempt: A}); await lock(w, {do: 'told', attempt: A, ended: 'moved_on'}); return {w, turn}; };
  const no = await sent();
  assert.equal((await lock(no.w, {do: 'send', turn: no.turn, attempt: B, person: true})).error, 'already', 'not before the person answered');
  assert.equal((await lock(no.w, {do: 'answer', sent: false})).status, 200);
  assert.equal((await lock(no.w, {do: 'send', turn: no.turn, attempt: B})).error, 'already', 'nothing sends it again by itself');
  assert.equal((await lock(no.w, {do: 'send', turn: no.turn, attempt: B, person: true})).status, 200);
  assert.equal((await lock(no.w, {do: 'send', turn: no.turn, attempt: C, person: true})).error, 'already', 'once');
  const yes = await sent();
  await lock(yes.w, {do: 'answer', sent: true});
  assert.equal((await lock(yes.w, {do: 'send', turn: yes.turn, attempt: B, person: true})).error, 'already');
  const late = await sent();
  await lock(late.w, {do: 'answer', sent: false});
  await lock(late.w, {do: 'told', attempt: A, ended: 'confirmed'}, later(60));
  assert.deepEqual([attempts(late.w)[0].ended, (await lock(late.w, {do: 'send', turn: late.turn, attempt: B, person: true}, later(60))).status], ['confirmed', 409], 'a late "it was sent" settles it');
  assert.equal((await lock(late.w, {do: 'answer', sent: false}, later(61))).error, 'settled');
  assert.equal((await lock(site(), {do: 'answer', sent: false})).error, 'no send');
});

test('a page that named what is missing took nothing: the same attempt may press again, and is counted as one Send', async () => {
  const w = site(), {turn} = await lock(w, {do: 'take'});
  await lock(w, {do: 'send', turn, attempt: A});
  await lock(w, {do: 'told', attempt: A, ended: 'not_taken'});
  assert.equal((await lock(w, {do: 'send', turn, attempt: B})).error, 'already');
  assert.equal((await lock(w, {do: 'send', turn, attempt: A})).status, 200);
  assert.equal(attempts(w).length, 1);
});

test('sent in their own Chrome: kept without a turn, and nobody else sends', async () => {
  const w = site();
  assert.equal((await lock(w, {do: 'told', chrome: true})).status, 200);
  const {turn, sent} = await lock(w, {do: 'take'});
  assert.deepEqual([sent, (await lock(w, {do: 'send', turn, attempt: A, person: true})).error], [{state: 'submitted', ended: 'confirmed'}, 'already']);
});

test('sent again in their own Chrome after "not sent": the new Send counts, and nobody else sends', async () => {
  for (const [first, end] of [[{do: 'told', attempt: A, ended: 'no_word'}, {do: 'answer', sent: false}], [{do: 'told', attempt: A, ended: 'not_taken'}, null]]) {
    const w = site();
    await lock(w, first);
    if (end) await lock(w, end);
    assert.equal((await lock(w, {do: 'told', attempt: B, ended: 'no_word'})).status, 200);
    assert.deepEqual([attempts(w).length, attempts(w)[0].attempt, attempts(w)[0].ended], [1, B, 'no_word']);
    const {turn} = await lock(w, {do: 'take'});
    assert.equal((await lock(w, {do: 'send', turn, attempt: C, person: true})).error, 'already');
  }
  const open = site();   // an earlier Send nobody has answered for stays the one that is asked about
  await lock(open, {do: 'told', attempt: A, ended: 'no_word'});
  await lock(open, {do: 'told', attempt: B, ended: 'not_taken'});
  assert.deepEqual([attempts(open)[0].attempt, attempts(open)[0].ended], [A, 'no_word']);
});

test('two real Sends reach the owner at once, whichever way they went; the same one told twice does not', async () => {
  const mine = async w => { const {turn} = await lock(w, {do: 'take'}); await lock(w, {do: 'send', turn, attempt: A}); return turn; }, sure = (w, attempt) => lock(w, {do: 'told', attempt, ended: 'confirmed'}), chrome = w => lock(w, {do: 'told', chrome: true});
  const once = site();
  assert.equal((await telegram(once, async () => { await mine(once); await sure(once, A); await sure(once, A); })).length, 0);
  const both = site();
  const sent = await telegram(both, async () => { await mine(both); await sure(both, A); await chrome(both); await chrome(both); });
  assert.deepEqual([sent.length, /sent twice/.test(sent[0]), sent[0].includes('j1'), attempts(both).length], [1, true, false, 1]);
  const late = site();
  assert.equal((await telegram(late, async () => { const turn = await mine(late); await lock(late, {do: 'answer', sent: false}); await lock(late, {do: 'send', turn, attempt: B, person: true}); await sure(late, A); await sure(late, B); })).length, 1, 'the "No" was wrong, and both went');
  const {w, id} = await started(auto);
  assert.equal((await telegram(w, async () => {
    await server(w, id, 'progress', {job: 'j1', step: 'submitting'});
    const {attempt} = await server(w, id, 'reserve', {job: 'j1'});
    await chrome(w); await server(w, id, 'result', {job: 'j1', state: 'submitted', attempt, proof: {}});
  })).length, 1, 'their own Chrome and our server at the same moment');
});

test('a form held open for the person is the server\'s for its day; a computer that took it makes its Send refuse, and the app is told it is not held', async () => {
  const w = await begun(), id = w.e.STATS.db.prepare('SELECT id FROM ready_batches').get().id, form = async at => (await (await ready(new Request(`${SITE}/api/ready/form?job=j1`, {headers: await keyOf(ME)}), w.e, at)).json()).form.held;
  await server(w, id, 'progress', {job: 'j1', step: 'form'});
  assert.equal(await form(later(60)), true, 'a form held before the lock existed is still held');
  assert.equal((await heldFor(w.e, ME, 'j1', later(60)))?.id, id);
  assert.equal((await lock(w, {do: 'take'}, later(60))).status, 200);
  assert.deepEqual([await form(later(60)), (await server(w, id, 'reserve', {job: 'j1', attempt: A}, later(60))).status, attempts(w)], [false, 409, []]);
  assert.equal(await heldFor(w.e, ME, 'j1', later(60)), null, 'nor opens live, on the computer or the phone');
  const held = trial(ME), made = await app(held, 'batch', fill());
  await tick(held.e, now);
  await server(held, made.batch, 'progress', {job: 'j1', step: 'form'});
  await held.finish(made.batch);
  assert.equal((await lock(held, {do: 'take'}, later(20 * 60))).error, 'server');
  held.e.READY_HOLD = 'off';
  await endHolds(held.e, later(20 * 60));
  assert.equal((await lock(held, {do: 'take'}, later(20 * 60))).status, 200, 'its server closed: given back');
});

test('a held form\'s Send told as made opens no second one, also with its own attempt; one the page refused does', async () => {
  const w = await begun(), id = w.e.STATS.db.prepare('SELECT id FROM ready_batches').get().id, ask = () => server(w, id, 'reserve', {job: 'j1', attempt: A}), tell = body => server(w, id, 'press', {job: 'j1', ...body});
  assert.equal((await ask()).status, 200);
  await tell({state: 'idle', reason: 'not_taken'});
  assert.equal((await ask()).status, 200);
  await tell({state: 'sent', reason: 'moved_on'});
  assert.equal((await ask()).error, 'already');
  await tell({state: 'sent', confirmed: true});
  assert.deepEqual(attempts(w).map(each => each.ended), ['confirmed']);
});

test('"No" to a Send pressed on our server\'s held form: that form sends nothing more, and the person\'s next Send goes from their computer', async () => {
  const w = trial(ME), made = await app(w, 'batch', fill()), at = later(20 * 60);
  await tick(w.e, now);
  await server(w, made.batch, 'progress', {job: 'j1', step: 'form'});
  await w.finish(made.batch);
  const press = (what, body) => server(w, made.batch, what, {job: 'j1', ...body}, at);
  assert.equal((await press('reserve', {attempt: A})).status, 200);
  await press('press', {attempt: A, state: 'sent'});
  assert.equal((await lock(w, {do: 'answer', sent: false}, at)).status, 200, 'their "No" is taken while the form is still open there');
  assert.deepEqual([(await press('reserve', {attempt: A})).status, (await press('reserve', {attempt: B})).status], [409, 409]);
  assert.equal((await lock(w, {do: 'take'}, at)).error, 'server');
  await app(w, 'form', {job: 'j1', done: 'kept'}, at);   // the app closes that copy first (desktop/lib/send-owner.js letGo)
  const {turn} = await lock(w, {do: 'take'}, at);
  assert.equal((await lock(w, {do: 'send', turn, attempt: C, person: true}, at)).status, 200);
  assert.deepEqual([attempts(w).length, attempts(w)[0].attempt], [1, C]);
});

test('a Stop belongs to one run and one turn: an old one ends nothing; an app that names none stops as before', async () => {
  const {w, id} = await started();
  await server(w, id, 'progress', {job: 'j1', step: 'form'});
  const told = (await runs(w)).runs[0], turn = told.jobs[0].turn;
  assert.deepEqual([told.jobs[0].owner, turn], ['server', row(w).turn]);
  assert.equal((await app(w, 'stop', {job: 'j1', task: 'fill', run: '2026-12-13T08:00'})).status, 404, 'yesterday\'s run');
  assert.equal((await app(w, 'stop', {job: 'j1', turn: turn - 1})).error, 'old_turn');
  for (const wrong of [{run: 'x', task: 'fill'}, {run: told.run}, {turn: 0}]) assert.equal((await app(w, 'stop', {job: 'j1', ...wrong})).status, 400);
  assert.equal(jobState(w)[0], 'filling');
  assert.equal((await app(w, 'stop', {job: 'j1', task: 'fill', run: told.run, turn})).stopped, 1);
  assert.equal((await lock(w, {do: 'take'})).status, 200, 'stopped: given back at once');
  const old = await started();
  assert.equal((await app(old.w, 'stop', {job: 'j1'})).stopped, 1);
});

test('nothing without the install\'s own key, no odd input, and nobody else\'s job', async () => {
  const w = site(), {turn} = await lock(w, {do: 'take'});
  assert.equal((await post(w, 'lock', {do: 'take', job: 'j1'}, {})).status, 401);
  assert.equal((await lock(w, {do: 'renew', turn}, now, OTHER)).error, 'old_turn');
  assert.equal((await lock(w, {do: 'take'}, now, OTHER)).status, 200, 'the same job code of another person is another application');
  for (const wrong of [{do: 'take', job: 'a b'}, {do: 'renew'}, {do: 'renew', turn: '1'}, {do: 'send', turn, attempt: 'x'}, {do: 'told', attempt: A, ended: 'maybe'}, {do: 'answer', sent: 'no'}, {do: 'x'}]) assert.equal((await lock(w, wrong)).status, 400, JSON.stringify(wrong));
});

test('a turn never comes back, also after Delete everything; old locks go after 30 days, the Sends stay', async () => {
  const w = site(), first = await lock(w, {do: 'take'});
  await lock(w, {do: 'send', turn: first.turn, attempt: A});
  await lock(w, {do: 'take'}, now, OTHER);
  assert.equal((await ready(new Request(`${SITE}/api/ready/data`, {method: 'DELETE', headers: await keyOf(ME)}), w.e, later(1))).status, 200);
  assert.deepEqual(w.e.STATS.db.prepare('SELECT install FROM ready_locks').all().map(each => each.install), [OTHER], 'theirs is gone, nobody else\'s');
  const next = await lock(w, {do: 'take'}, later(1));
  assert.ok(next.turn > first.turn);
  assert.equal(next.sent.state, 'unknown', 'a job once sent is still known');
  await sweep(w.e, later(31 * 24 * 60));
  assert.deepEqual([w.e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_locks').get().n, attempts(w).length], [0, 1]);
});
