// Guard: money, safety — without it two of our servers fill forms of one employer at the same moment, one install or everyone runs up a bill nobody sees, and a fill is recorded at a sixth of its price.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ready, readyToken} from '../../../../api/ready.js';
import {employerOf} from '../../../../api/ready-employer.js';
import {MICRO_PER_SECOND, REAL_MICRO_PER_SECOND, chargeContainer} from '../../../../api/ready-read-access.js';
import {allForms, takeForms} from '../../../../api/ready-scheduled.js';
import {tick} from '../../../../api/ready-tick.js';
import {tokenFor} from '../../../../shared/guard.js';
import {world} from './ready-world.js';

const now = new Date('2026-12-14T06:00:00Z'), later = minutes => new Date(now.getTime() + minutes * 60000);
const keyOf = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
const send = async (e, install, run, urls) => { const said = await (await ready(new Request('https://x/api/ready/batch', {method: 'POST', headers: await keyOf(install), body: JSON.stringify({night: '2026-12-14', run, contact: {name: 'Alex Example'},
  jobs: urls.map((url, i) => ({id: `j${i}`, url, title: 'Nurse', company: 'Acme', kit: {}, letter: '', cv: 'JVBERi0='}))})}), e, now)).json(); assert.equal(said.ok, true, JSON.stringify(said)); return said; };
const states = e => e.STATS.db.prepare('SELECT state FROM ready_batches ORDER BY rowid').all().map(row => row.state).join(' ');

test('an employer is its host and the first part of the path, kept only as a fingerprint', async () => {
  const [a, b, other, plain] = await Promise.all(['https://jobs.example.com/acme/1', 'https://JOBS.example.com/Acme/2?x=1', 'https://jobs.example.com/bolt/1', 'no address'].map(employerOf));
  assert.equal(a, b);
  assert.notEqual(a, other);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(plain, '');
});

test('two runs of one employer: the later waits its turn, a third for another employer starts; the wait ends with the fill, or after 20 minutes', async () => {
  const e = await world(['member-a', 'member-b', 'member-c']);
  await send(e, 'member-a', '2026-12-14T08:00', ['https://jobs.example.com/acme/1']);
  await send(e, 'member-b', '2026-12-14T08:00', ['https://jobs.example.com/acme/2']);
  await send(e, 'member-c', '2026-12-14T08:00', ['https://jobs.example.com/bolt/1']);
  await tick(e, now);
  assert.equal(states(e), 'running queued running');
  await tick(e, later(5));
  assert.equal(states(e), 'running queued running');
  await tick(e, later(21));
  assert.equal(states(e), 'running running running', 'a server that died does not block an employer for hours');
  const f = await world(['member-a', 'member-b']);
  await send(f, 'member-a', '2026-12-14T08:00', ['https://jobs.example.com/acme/1']);
  await send(f, 'member-b', '2026-12-14T08:00', ['https://jobs.example.com/acme/2']);
  await tick(f, now);
  f.STATS.db.exec("UPDATE ready_jobs SET state = 'prepared' WHERE batch = (SELECT id FROM ready_batches WHERE state = 'running')");
  await tick(f, later(5));
  assert.equal(states(f), 'running running');
});

test('runs that wait do not use up the starts of a tick', async () => {
  const names = ['member-a', 'member-b', 'member-c', 'member-d', 'member-e'], e = await world(names);
  for (const [i, name] of names.entries()) await send(e, name, '2026-12-14T08:00', [`https://jobs.example.com/${i < 4 ? 'acme' : 'bolt'}/${i}`]);
  await tick(e, now);
  assert.equal(states(e), 'running queued queued queued running');
});

test('a fill is recorded at what its server really costs; the person\'s credit pays what it paid before', async () => {
  const e = await world(['member-a']);
  const {batch} = await send(e, 'member-a', '2026-12-14T08:00', ['https://jobs.example.com/acme/1']);
  await tick(e, now);
  const before = e.STATS.db.prepare('SELECT credit_micro AS n FROM install_credit').get().n;
  await ready(new Request('https://x/api/ready/result', {method: 'POST', headers: {authorization: `Bearer ${await readyToken(e, batch)}`}, body: JSON.stringify({job: 'j0', state: 'prepared', filled: 5, left: 0, ms: 100000, costMicro: 1200 + 3000})}), e, later(3));
  assert.equal(e.STATS.db.prepare('SELECT cost_micro AS n FROM ready_batches').get().n, 100 * REAL_MICRO_PER_SECOND + 3000);
  const paid = before - e.STATS.db.prepare('SELECT credit_micro AS n FROM install_credit').get().n, alone = await world(['member-a']);
  await chargeContainer(alone, 'member-a', 100 * MICRO_PER_SECOND, now);
  assert.equal(paid, before - alone.STATS.db.prepare('SELECT credit_micro AS n FROM install_credit').get().n);
  assert.ok(paid > 0);
});

test('everyone\'s total grows with the active Pro accounts and never falls below 300; a set number wins', async () => {
  const e = await world(['member-a']);
  assert.equal(await allForms(e, now), 300);
  for (let i = 0; i < 40; i++) {
    e.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES (?, ?, 'x', 'x', ?)").run(`p${i}`, `h${i}`, i < 35 ? 'pro' : 'trial');
    e.STATS.db.prepare('INSERT INTO pro_devices VALUES (?, ?, ?, ?)').run(`i${i}`, `p${i}`, 'x', i < 32 ? '2026-12-13T00:00:00Z' : i < 35 ? '2026-11-01T00:00:00Z' : '2026-12-13T00:00:00Z');
  }
  assert.equal(await allForms(e, now), 320, '32 Pro accounts seen this week');
  assert.equal(await allForms({...e, READY_FILL_ALL_DAY_MAX: '10'}, now), 10);
});

test('an install with 100 forms in a day is told to the owner once, and nothing is refused', async () => {
  const e = await world(['member-a']);
  for (let i = 0; i < 40; i++) assert.equal(await takeForms(e, 'member-a', 3, now), null);
  const told = e.STATS.db.prepare("SELECT fills, fills_alerted FROM ready_read_days WHERE install = 'member-a'").get();
  assert.deepEqual([told.fills, told.fills_alerted], [120, 1]);
});
