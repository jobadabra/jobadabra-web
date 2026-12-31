// Guard: privacy — without it the two promises of the consent screen can stop being true: "turn Always on off, all of the above is deleted at once" and "24 hours at most" (owner, 13 Dec 2026, relayed by the coordinator: a test each).
// Both look at the stored FILES, not at what the rows say (api/ready-erase.js). Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {open} from '../../../../shared/hosted-storage.js';
import {createAccount} from '../../../../shared/pro.js';
import {own} from '../../../../api/hosted-state.js';
import {ready, readyToken, start, sweep} from '../../../../api/ready.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
const HOUR = 3600000, now = new Date('2026-12-14T06:00:00Z'), later = hours => new Date(now.getTime() + hours * HOUR);
let clock = now;
function env() {
  const db = new DatabaseSync(':memory:'), m = new Map(), at = new Map();
  for (const file of ['0015_ai_calls.sql', '0021_ai_cost.sql', '0043_ai_cost_provider.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0090_ready_fill_at.sql', '0091_ready_ai_stopped.sql', '0097_ready_line.sql', '0098_ready_turn.sql', '0142_ready_mailed.sql',
    '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0186_ready_locks.sql', '0193_ready_employer.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT); CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who)); CREATE TABLE install_credit (install TEXT PRIMARY KEY, credit_micro INTEGER, credit_added_micro INTEGER, updated_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  const kv = new Map(), closed = [];
  clock = now;
  return {STATS: {db, prepare: text => statement(text), batch: async list => { for (const item of list) await item.run(); }}, STATS_SALT: 'salt', READY_KEK: 'kek', HOSTED_KEK: 'kek2', HOSTED_ALWAYS_ON: 'on', READY_TO_SEND: 'on', READY_UNNAMED: 'on', READY_CLOUD: 'on', READY_AUTO: 'on', PRO_PLAN: 'promo', READY_OWNER: 'owner-1', closed,
    READY_RUNNER: {fetch: async request => { closed.push(new URL(request.url).pathname); return new Response('{}'); }}, WAITLIST: {get: async key => kv.get(key) ?? null, put: async (key, value) => { kv.set(key, value); }, delete: async key => { kv.delete(key); }},
    // pages of 2, like R2's pages of 1000: a deletion that reads only the first page is caught
    HOSTED_STATE: {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); at.set(k, clock); }, head: async k => (m.has(k) ? {} : null), get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k).slice().buffer} : null), delete: async k => { for (const one of [k].flat()) m.delete(one); },
      list: async ({prefix, cursor}) => { const all = [...m.keys()].filter(k => k.startsWith(prefix)).sort().filter(k => !cursor || k > cursor), page = all.slice(0, 2); return {objects: page.map(key => ({key, uploaded: at.get(key)})), truncated: all.length > 2, cursor: page.at(-1)}; }}};
}
const app = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
const call = async (e, method, path, body, headers) => ready(new Request(`https://x/api/ready/${path}`, {method, headers, body}), e, clock);
// One scheduled run with everything the server can hold of it: the batch (CV, letter, answers), a video and the site's cookies.
async function filled(e, install, task = 'fill') {
  e.STATS.db.prepare('INSERT OR IGNORE INTO install_credit VALUES (?, 5000000, 5000000, ?)').run(install, 'x');
  e.STATS.db.prepare('INSERT OR IGNORE INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, 'x');
  const url = `https://boards.example.com/${install}/jobs/1`, item = {job: 'j1', url, session: 's1', state: 'cloud', mode: 'auto', chosenAt: '2026-12-01T10:00:00Z', autoConfirmedAt: '2026-12-13T10:00:00Z', queuedAt: 1, waitMin: 0};
  const made = await (await call(e, 'POST', 'batch', JSON.stringify({task, night: '2026-12-14', run: '2026-12-14T08:00', contact: {name: 'Alex Example'}, jobs: [{id: 'j1', url, kit: {answers: {a: 'secretanswer'}}, letter: 'secretletter', cv: 'c2VjcmV0Y3Y=', item}]}), await app(install))).json();
  assert.ok(made.batch, JSON.stringify(made));
  await start(e, made.batch, clock);
  const bearer = {authorization: `Bearer ${await readyToken(e, made.batch)}`};
  assert.equal((await call(e, 'PUT', 'video?job=j1&secs=3', 'video', {...bearer, 'content-type': 'video/webm'})).status, 200);
  assert.equal((await call(e, 'PUT', 'handoff?job=j1', JSON.stringify({url, storage: {cookies: [{name: 'sid', value: 'secretcookie'}]}}), {...bearer, 'content-type': 'application/json'})).status, 200);
  return {batch: made.batch, bearer};
}
const files = e => [...e.HOSTED_STATE.m.keys()].filter(key => key.startsWith('ready/'));
async function press(e, bearer) {
  const {attempt} = await (await call(e, 'POST', 'reserve', '{"job":"j1"}', bearer)).json();
  return call(e, 'POST', 'result', JSON.stringify({job: 'j1', state: 'submitted', attempt, ms: 1000, filledValues: 'secretanswer', proof: {signature: 'sig', submitControl: 'Send', requiredComplete: true, letter: 'secretletter'}}), bearer);
}

test('turning Always on off deletes every file at once, on every computer of the account: CV, letters, answers, videos, site cookies and proofs; another account\'s stay', async () => {
  const e = env(), account = await createAccount(e, 'alex@example.com', now);
  for (const install of ['mac-alpha-1', 'mac-bravo-1']) e.STATS.db.prepare('INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, ?, ?)').run(install, account, 'x', 'x');
  await filled(e, 'mac-alpha-1'); const sent = await filled(e, 'mac-bravo-1', 'auto'); await press(e, sent.bearer); await filled(e, 'other-mac-1');
  assert.equal(files(e).filter(key => !key.includes('other-mac-1')).length, 7, 'two batches, two videos, two hand-offs, one proof');
  const gone = await (await own(new Request('https://x/api/hosted/data', {method: 'DELETE', headers: await app('mac-alpha-1')}), e)).json();
  assert.deepEqual([gone.ok, gone.receipt.applications], [true, {objects: 7, jobs: 2}]);
  assert.equal(files(e).filter(key => !key.includes('other-mac-1')).length, 0);
  assert.equal(files(e).length, 3, 'the other person\'s are untouched');
  assert.equal((await call(e, 'PUT', 'video?job=j1&secs=3', 'late', {...sent.bearer, 'content-type': 'video/webm'})).status, 401, 'a container still running can put nothing new');
  const told = await (await call(e, 'GET', 'runs', undefined, await app('mac-bravo-1'))).json();
  assert.deepEqual(told.attempts.map(each => [each.job, each.state]), [['j1', 'submitted']], 'and the app can still learn that this job was applied to');
});

test('a deletion that fails says so, and the next press finishes it', async () => {
  const e = env(), account = await createAccount(e, 'alex@example.com', now), real = e.HOSTED_STATE.delete;
  e.STATS.db.prepare('INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, ?, ?, ?)').run('mac-alpha-1', account, 'x', 'x');
  await filled(e, 'mac-alpha-1');
  const off = async () => own(new Request('https://x/api/hosted/data', {method: 'DELETE', headers: await app('mac-alpha-1')}), e);
  e.HOSTED_STATE.delete = async () => { throw new Error('storage down'); };
  await assert.rejects(off(), /storage down/);
  e.HOSTED_STATE.delete = real;
  assert.equal((await (await off()).json()).ok, true);
  assert.equal(files(e).length, 0);
});

test('24 hours at most on every path: a sent application nobody collected keeps only its proof, with no CV, letter or answer, and that for 30 days', async () => {
  const e = env(), {bearer} = await filled(e, 'mac-alpha-1', 'auto');
  assert.equal((await press(e, bearer)).status, 200);
  await sweep(e, later(25));
  assert.equal(files(e).length, 1);
  assert.match(files(e)[0], /\/submit\//);
  const proof = new TextDecoder().decode(await open(e, 'ready:mac-alpha-1', [...e.HOSTED_STATE.m.values()][0], 'READY_KEK'));
  assert.doesNotMatch(proof, /secret|Alex/);
  await sweep(e, later(31 * 24));
  assert.equal(files(e).length, 0, 'also when the app never comes back');
});

test('24 hours at most also when the batch cannot be read, when a file came after its row was cleared, and while the feature is switched off', async () => {
  const e = env();
  await filled(e, 'mac-alpha-1');
  e.READY_KEK = 'another';   // the batch can no longer be opened
  await e.HOSTED_STATE.put('ready/mac-alpha-1/handoff/gone-batch/j9.json', new Uint8Array([1]));   // no row knows it
  e.READY_TO_SEND = 'off';
  await sweep(e, later(23));
  assert.equal(files(e).length, 4);
  await sweep(e, later(25));
  assert.deepEqual(files(e), []);
});

test('an install with no account: turning off still deletes its application data, never a 401 the app reads as "nothing held"', async () => {
  const e = env();
  await filled(e, 'mac-alpha-1');
  const gone = await (await own(new Request('https://x/api/hosted/data', {method: 'DELETE', headers: await app('mac-alpha-1')}), e)).json();
  assert.equal(gone.receipt.applications.objects, 3);
  assert.equal(files(e).length, 0);
  assert.equal((await own(new Request('https://x/api/hosted/data', {method: 'DELETE', headers: await app('nobody-1234')}), e)).status, 401);
});
