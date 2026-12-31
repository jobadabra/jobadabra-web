// Guard: privacy, money — without it a person's CV could reach our servers with no yes of theirs, a second run could delete the first one's forms, a job could be sent twice, or one install (or everyone) could fill without end.
// Scheduled apply 9/10 (api/ready-scheduled.js, api/ready-consent.js; plan jobadabra docs/superpowers/plans/2026-12-13-scheduled-apply.md). Everyone here is made up.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {tokenFor} from '../../../../shared/guard.js';
import {ready, readyToken} from '../../../../api/ready.js';
import {isLinkedIn, runOf} from '../../../../api/ready-scheduled.js';
import {tick} from '../../../../api/ready-tick.js';

const sql = file => readFileSync(new URL(`../../../../db/migrations/${file}`, import.meta.url), 'utf8');
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0021_ai_cost.sql', '0043_ai_cost_provider.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0090_ready_fill_at.sql', '0091_ready_ai_stopped.sql', '0097_ready_line.sql', '0098_ready_turn.sql', '0142_ready_mailed.sql',
    '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0186_ready_locks.sql', '0193_ready_employer.sql', '0133_notify.sql', '0162_notify_text.sql']) db.exec(sql(file));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS install_credit (install TEXT PRIMARY KEY, credit_micro INTEGER NOT NULL DEFAULT 0, credit_added_micro INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => { const r = db.prepare(text).run(...args); return {meta: {changes: Number(r.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text), batch: async list => { for (const item of list) await item.run(); }};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => m.get(k).buffer.slice(m.get(k).byteOffset, m.get(k).byteOffset + m.get(k).byteLength)} : null),
  delete: async k => { for (const one of [k].flat()) m.delete(one); }, list: async ({prefix}) => ({objects: [...m.keys()].filter(k => k.startsWith(prefix)).map(key => ({key, uploaded: now}))})}; };
const kv = () => { const m = new Map(); return {get: async key => m.get(key) ?? null, put: async (key, value) => { m.set(key, value); }, delete: async key => { m.delete(key); }}; };
const now = new Date('2026-12-14T06:00:00Z');
const keyOf = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
const call = async (e, method, path, body, headers, at = now) => ready(new Request(`https://x/api/ready/${path}`, {method, headers: headers || await keyOf('member-1'), body: body === undefined ? undefined : JSON.stringify(body)}), e, at);
const answer = async (...args) => { const response = await call(...args); return {status: response.status, ...(await response.json())}; };

// A Pro install with credit, the switch on; `yes`: it agreed.
async function pro(extra = {}, {yes = true, installs = ['member-1']} = {}) {
  const queue = [], closed = [];
  const e = {STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', READY_KEK: 'kek-for-tests', READY_TO_SEND: 'on', READY_UNNAMED: 'on', READY_OWNER: 'owner-install-1', READY_OWNER_SECRET: 'owner-secret', READY_CLOUD: 'on', READY_AUTO: 'on', PRO_PLAN: 'promo', HOSTED_ALWAYS_ON: 'on', WAITLIST: kv(),
    READY_QUEUE: {send: async message => { queue.push(message); }}, READY_RUNNER: {fetch: async request => { closed.push(new URL(request.url).pathname); return new Response('{}'); }}, queue, closed, ...extra};
  for (const install of installs) {
    e.STATS.db.prepare('INSERT INTO install_credit VALUES (?, 5000000, 5000000, ?)').run(install, 'x');
    if (yes) e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, '2026-12-13T09:00:00Z');
  }
  return e;
}
const formOf = n => ({id: `j${n}`, url: `https://boards.example.com/acme/jobs/${n}`, title: 'Nurse', company: 'Acme', kit: {answers: {notice: 'secretanswer'}}, letter: 'secretletter', cv: 'JVBERi0='});
const fill = (run, from = 0, n = 1) => ({night: run.slice(0, 10), run, contact: {name: 'Alex Example'}, jobs: Array.from({length: n}, (_, i) => formOf(from + i))});
const auto = (run, n, session) => ({...fill(run, n), task: 'auto', jobs: [{...formOf(n), stage: 'Kit ready', kit: {eligible: true}, item: {job: `j${n}`, url: formOf(n).url, session, state: 'cloud', manualOverride: false, mode: 'auto', chosenAt: '2026-12-01T10:00:00.000Z', autoConfirmedAt: '2026-12-13T20:00:00.000Z', queuedAt: Date.parse('2026-12-13T20:01:00Z'), waitMin: 0}}]});
const bearerOf = async (e, batch) => ({authorization: `Bearer ${await readyToken(e, batch)}`});
const MORNING = '2026-12-14T08:00', NOON = '2026-12-14T12:00';

test('a run names its time; LinkedIn is told by its host only', () => {
  assert.deepEqual([undefined, '', MORNING, '2026-12-14', '2026-12-14T25:00', 5].map(runOf), ['', '', MORNING, null, null, null]);
  assert.deepEqual(['https://www.linkedin.com/jobs/1', 'https://lnkd.in/x', 'https://linkedin.com./x', 'https://notlinkedin.com/x', 'https://example.com/?u=linkedin.com'].map(isLinkedIn), [true, true, true, false, false]);
});

test('no yes, no data: each task is refused and nothing is stored or counted; the yes is kept with its date and version; taking it back closes the door', async () => {
  const e = await pro({}, {yes: false});
  for (const body of [fill(MORNING), auto(MORNING, 1, 's1')]) {
    const refused = await answer(e, 'POST', 'batch', body);
    assert.deepEqual([refused.status, refused.code], [403, 'consent']);
  }
  const unasked = {...auto(MORNING, 1, 's1')}; delete unasked.run;
  assert.equal((await answer(e, 'POST', 'batch', unasked)).code, 'consent', 'a Full automation night with no run needs it too');
  assert.equal(e.HOSTED_STATE.m.size, 0);
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_read_days').get().n, 0);
  assert.equal((await answer(e, 'PUT', 'consent', {version: 99})).status, 409, 'a yes to other words is no yes');
  assert.deepEqual(await answer(e, 'PUT', 'consent', {version: 1}), {status: 200, ok: true, open: true, version: 1, agreed: true, agreedAt: now.toISOString(), only: false, one: false, auto: true, copy: {open: false, version: 1, answer: ''}});
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING))).status, 200);
  assert.equal((await answer(e, 'DELETE', 'consent')).receipt.jobs, 1);
  assert.equal(e.HOSTED_STATE.m.size, 0, 'taking it back deletes at once');
  assert.equal((await answer(e, 'GET', 'consent')).agreed, false);
  assert.equal((await answer(e, 'POST', 'batch', fill(NOON))).code, 'consent');
});

// Seen in the app (13 Dec 2026): the schedule said "Our servers, your Mac can be off" to a person on the Free plan; the run was refused only when they quit.
// 23 Dec 2026: at a quit the app may say that open applications go on on our servers only when they are taken; the switch for sending (READY_AUTO) is not the one for the runs (READY_CLOUD).
test('GET consent says whether Full automation from the cloud is on for this install: only told, a missing or mistyped switch is off', async () => {
  const told = async more => { const {open, auto} = await answer(await pro(more), 'GET', 'consent'); return [open, auto]; };
  assert.deepEqual(await told({READY_AUTO: 'on'}), [true, true]);
  for (const value of ['off', undefined, 'true']) assert.deepEqual(await told({READY_AUTO: value}), [true, false], String(value));
});

test('GET consent says beforehand whether a run would be taken now, by the same rules as the run itself, and takes nothing', async () => {
  const refused = async e => (await answer(e, 'GET', 'consent')).refused;
  const e = await pro();
  assert.equal(await refused(e), '');
  assert.equal(e.STATS.db.prepare('SELECT COUNT(*) AS n FROM ready_read_days').get().n, 0, 'asking counts no form');
  const free = await pro({}, {installs: []});
  free.STATS.db.prepare("INSERT INTO ready_consents (install, version, agreed_at) VALUES ('member-1', 1, 'x')").run();
  const run = await answer(free, 'POST', 'batch', fill(MORNING));
  assert.deepEqual([await refused(free), run.code], ['pro', 'pro']);
  e.READY_FILL_DAY_MAX = '6';
  e.STATS.db.prepare("INSERT INTO ready_read_days (install, day, fills) VALUES ('member-1', '2026-12-14', 6)").run();
  assert.equal(await refused(e), 'day');
  // Why (13 Dec 2026, Gitar on #728): a run is taken whole, up to 3 forms, so with 4 of 6 used the app must not promise one.
  e.STATS.db.prepare("UPDATE ready_read_days SET fills = 4 WHERE install = 'member-1'").run();
  assert.equal(await refused(e), 'day', 'a whole run does not fit any more');
  e.STATS.db.prepare("UPDATE ready_read_days SET fills = 3 WHERE install = 'member-1'").run();
  assert.equal(await refused(e), '', 'a whole run still fits');
  e.STATS.db.prepare("INSERT INTO ready_read_days (install, day, fills) VALUES ('all', '2026-12-14', 298)").run();
  assert.equal(await refused(e), 'all');
  const unasked = await answer(await pro({}, {yes: false}), 'GET', 'consent');
  assert.equal('refused' in unasked, false, 'no yes yet: nothing to say');
});

test('the switch off (as merged): the app is told to ask nobody, a fill is refused as before, and a run already queued does not start', async () => {
  const e = await pro();
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING))).status, 200);
  e.READY_CLOUD = 'off';
  assert.equal((await tick(e, now)).started, 0);
  assert.equal((await answer(e, 'GET', 'consent')).open, false);
  assert.equal((await answer(e, 'PUT', 'consent', {version: 1})).status, 404);
  assert.equal((await answer(e, 'POST', 'batch', fill(NOON))).status, 401);
  assert.equal((await answer(e, 'POST', 'batch', auto(NOON, 4, 's4'))).code, 'off');
  e.READY_CLOUD = 'on';
  assert.equal((await tick(e, now)).started, 1);
});

test('a second run of the same day keeps the first one\'s forms; the same run sent twice is the first one, counted once', async () => {
  const e = await pro();
  const first = await answer(e, 'POST', 'batch', fill(MORNING, 1, 2)), second = await answer(e, 'POST', 'batch', fill(NOON, 3, 2));
  assert.notEqual(first.batch, second.batch);
  assert.equal(e.HOSTED_STATE.m.size, 2, 'both batches are there');
  const again = await answer(e, 'POST', 'batch', fill(MORNING, 8, 3));
  assert.deepEqual([again.batch, again.already], [first.batch, true], 'an answer the app never heard: the first run stands');
  assert.equal(e.STATS.db.prepare("SELECT fills FROM ready_read_days WHERE install = 'member-1'").get().fills, 4);
  const told = await answer(e, 'GET', 'runs');
  assert.deepEqual(told.runs.map(each => [each.run, each.task, each.jobs.map(job => job.job)]), [[MORNING, 'fill', ['j1', 'j2']], [NOON, 'fill', ['j3', 'j4']]], 'what the app asks on wake');
  assert.deepEqual((await answer(e, 'GET', 'runs', undefined, await keyOf('member-2'))).runs, [], 'its own runs only');
  assert.equal((await answer(e, 'POST', 'stop', {})).stopped, 4, 'Stop reaches every run still waiting');
});

test('limits: 3 forms a run, LinkedIn never, Pro with credit, a number a day only when one is set, and a total for everyone that tells the owner near and at the end', async () => {
  const e = await pro({READY_FILL_DAY_MAX: '6', READY_FILL_ALL_DAY_MAX: '10'}, {installs: ['member-1', 'member-2']});
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING, 0, 4))).code, 'too-many');
  for (const body of [fill(MORNING), auto(MORNING, 1, 's1')]) { const linked = {...body, jobs: body.jobs.map(job => ({...job, url: 'https://www.linkedin.com/jobs/view/1', ...(job.item ? {item: {...job.item, url: 'https://www.linkedin.com/jobs/view/1'}} : {})}))}; assert.equal((await answer(e, 'POST', 'batch', linked)).code, 'linkedin'); }
  const free = await pro(); free.STATS.db.exec('DELETE FROM install_credit');
  assert.equal((await answer(free, 'POST', 'batch', fill(MORNING))).status, 402);
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING, 0, 3))).status, 200);
  assert.equal((await answer(e, 'POST', 'batch', fill(NOON, 3, 3))).status, 200);
  const full = await answer(e, 'POST', 'batch', fill('2026-12-14T18:00', 6, 1));
  assert.deepEqual([full.status, full.code, full.limit], [429, 'day', 6]);
  const other = await keyOf('member-2');
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING, 0, 3), other)).status, 200);   // 9 of 10
  const alerted = () => e.STATS.db.prepare("SELECT fills, fills_alerted FROM ready_read_days WHERE install = 'all'").get();
  assert.deepEqual({...alerted()}, {fills: 9, fills_alerted: 1});
  assert.equal((await answer(e, 'POST', 'batch', fill(NOON, 3, 2), other)).code, 'all');
  assert.deepEqual({...alerted()}, {fills: 9, fills_alerted: 2});
  assert.equal(e.STATS.db.prepare("SELECT fills FROM ready_read_days WHERE install = 'member-2'").get().fills, 3, 'a run the total refused does not eat the person\'s own day');
});

test('Pro has no daily limit: run after run is taken, each form is counted, and the total for everyone still holds', async () => {
  const e = await pro(), at = n => `2026-12-14T${String(n).padStart(2, '0')}:00`;
  for (let n = 0; n < 5; n++) assert.equal((await answer(e, 'POST', 'batch', fill(at(n), n * 3, 3))).status, 200, `run ${n + 1}`);
  assert.equal(e.STATS.db.prepare("SELECT fills FROM ready_read_days WHERE install = 'member-1'").get().fills, 15);
  assert.equal((await answer(e, 'GET', 'consent')).refused, '');
  e.STATS.db.prepare("UPDATE ready_read_days SET fills = 299 WHERE install = 'all'").run();
  assert.equal((await answer(e, 'POST', 'batch', fill(at(9), 40, 3))).code, 'all');
});

test('a run that could not be stored leaves no file and gives its forms back', async () => {
  const e = await pro(), real = e.STATS.batch;
  e.STATS.batch = async () => { throw new Error('store down'); };
  await assert.rejects(call(e, 'POST', 'batch', fill(MORNING, 0, 2)), /store down/);
  assert.equal(e.HOSTED_STATE.m.size, 0);
  assert.equal(e.STATS.db.prepare("SELECT fills FROM ready_read_days WHERE install = 'member-1'").get().fills, 0);
  e.STATS.batch = real;
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING, 0, 2))).status, 200);
});

test('the server closes right after the last form, its time is charged to the person\'s credit, and the filled form stays theirs to open', async () => {
  const e = await pro(), made = await answer(e, 'POST', 'batch', fill(MORNING, 0, 1));
  await tick(e, now);
  const bearer = await bearerOf(e, made.batch);
  const put = await ready(new Request('https://x/api/ready/handoff?job=j0', {method: 'PUT', headers: {...bearer, 'content-type': 'application/json'}, body: JSON.stringify({url: 'https://boards.example.com/acme/apply', storage: {cookies: [{name: 'sid', value: 'secretcookie'}]}})}), e, now);
  assert.equal(put.status, 200);
  await answer(e, 'POST', 'result', {job: 'j0', state: 'prepared', filled: 5, left: 0, ms: 60000, costMicro: 720}, bearer);
  assert.deepEqual(e.closed, ['/close']);
  assert.ok(e.STATS.db.prepare("SELECT credit_micro FROM install_credit WHERE install = 'member-1'").get().credit_micro <= 5000000 - 720, 'a minute of server time (12 micro-USD a second) came out of the credit, at the rate every AI call is charged');
  assert.equal((await answer(e, 'GET', 'handoff?job=j0')).url, 'https://boards.example.com/acme/apply');
  assert.equal((await call(e, 'GET', 'handoff?job=j0', undefined, await keyOf('member-2'))).status, 401);
  assert.equal((await answer(e, 'POST', 'done', {job: 'j0'})).cleared, 1);
  assert.equal(e.HOSTED_STATE.m.size, 0, 'Done works for everyone, not only the owner');
});

test('one attempt per install and job: queued again under a new session, in another run, it is never pressed twice; the yes taken back stops the next press', async () => {
  const e = await pro();
  const start = async body => { const made = await answer(e, 'POST', 'batch', body); await tick(e, now); return bearerOf(e, made.batch); };
  const one = await start(auto(MORNING, 1, 's1')), got = await answer(e, 'POST', 'reserve', {job: 'j1'}, one);
  assert.equal(got.ok, true);
  await answer(e, 'POST', 'result', {job: 'j1', state: 'submitted', attempt: got.attempt, ms: 1000, proof: {signature: 'sig', submitControl: 'Send application', requiredComplete: true}}, one);
  const two = await start(auto(NOON, 1, 's2'));
  assert.deepEqual(await answer(e, 'POST', 'reserve', {job: 'j1'}, two), {status: 409, ok: false, error: 'already'});
  assert.deepEqual((await answer(e, 'GET', 'runs')).attempts.map(each => [each.job, each.state]), [['j1', 'submitted']]);
  const three = await start(auto('2026-12-14T18:00', 2, 's3'));
  e.STATS.db.exec("UPDATE ready_consents SET withdrawn_at = 'x'");
  assert.equal((await answer(e, 'POST', 'reserve', {job: 'j2'}, three)).status, 403);
});

test('taking a run back: one answer decides who does it. Not there yet: a late arrival is refused; still waiting: gone, uncounted; started: the server keeps it, also after its data went', async () => {
  const e = await pro(), back = (run, task = 'fill') => answer(e, 'POST', 'takeback', {run, task});
  assert.equal((await back(MORNING)).held, false);
  const late = await answer(e, 'POST', 'batch', fill(MORNING));
  assert.deepEqual([late.already, late.state], [true, 'deleted'], 'the hand-over that arrived after the answer');
  assert.deepEqual([e.HOSTED_STATE.m.size, (await tick(e, now)).started], [0, 0]);
  await answer(e, 'POST', 'batch', fill(NOON, 0, 2));
  assert.equal((await back(NOON)).held, false);
  assert.deepEqual([e.HOSTED_STATE.m.size, e.STATS.db.prepare("SELECT fills FROM ready_read_days WHERE install = 'member-1'").get().fills, (await tick(e, now)).started], [0, 0, 0]);
  assert.equal((await back(NOON)).held, false, 'asked twice: the same answer');
  const made = await answer(e, 'POST', 'batch', auto('2026-12-14T18:00', 1, 's1'));
  await tick(e, now);
  assert.equal((await back('2026-12-14T18:00', 'auto')).held, true);
  const bearer = await bearerOf(e, made.batch), got = await answer(e, 'POST', 'reserve', {job: 'j1'}, bearer);
  await answer(e, 'POST', 'result', {job: 'j1', state: 'submitted', attempt: got.attempt, ms: 1}, bearer);
  await answer(e, 'DELETE', 'consent');
  assert.equal((await back('2026-12-14T18:00', 'auto')).held, true, 'never "run it yourself" for a run that may have sent');
  assert.equal((await answer(e, 'POST', 'takeback', {run: 'tomorrow', task: 'fill'})).status, 400);
});

test('a large batch from an install that may not send application data is refused from its headers: the body is never read', async () => {
  const send = async (e, body, headers = {}) => {
    const request = new Request('https://x/api/ready/batch', {method: 'POST', headers: {...(await keyOf('member-1')), 'content-length': String(body.length), ...headers}, body});
    const response = await ready(request, e, now);
    return {status: response.status, code: (await response.json()).code, read: request.bodyUsed};
  };
  const big = JSON.stringify({...auto(MORNING, 1, 's1'), facts: {profile: 'x'.repeat(70 * 1024)}});
  assert.deepEqual(await send(await pro({}, {yes: false}), big), {status: 403, code: 'consent', read: false});
  assert.deepEqual(await send(await pro({READY_AUTO: '', READY_CLOUD: 'off'}), big), {status: 404, code: 'off', read: false}, 'both switches off, as after the merge');
  // Why (QA #19, 18 Dec 2026): the refusal named "Full automation from the cloud" for a plain night with CVs; it says what was refused, and only the refusal, no gate changes.
  const words = async e => (await (await ready(new Request('https://x/api/ready/batch', {method: 'POST', headers: {...(await keyOf('member-1')), 'content-length': String(big.length)}, body: big}), e, now)).json()).error;
  assert.equal(await words(await pro({READY_AUTO: '', READY_CLOUD: 'off'})), 'Our servers do not take application data from this install: nothing was sent or kept.');
  assert.equal((await send(await pro(), big)).status, 200, 'with the yes it is taken');
  const list = JSON.stringify({task: 'readiness', night: '2026-12-14', jobs: [{id: 'j1', url: formOf(1).url, title: 'Nurse', company: 'Acme'}]});
  assert.equal((await send(await pro({READY_AUTO: '', READY_CLOUD: 'off'}, {yes: false}), list)).read, true, 'a job list for a form check carries no CV: read as before');
});

test('the owner\'s plain night needs the yes too once the switch is on; before that it runs as it always did', async () => {
  const night = {...fill(MORNING)}; delete night.run;
  const own = async e => answer(e, 'POST', 'batch', night, {...(await keyOf('owner-install-1')), 'x-ready-owner': 'owner-secret'});
  const e = await pro({}, {yes: false, installs: ['owner-install-1']});
  const refused = await own(e);
  assert.deepEqual([refused.status, refused.code, e.HOSTED_STATE.m.size], [403, 'consent', 0]);
  assert.equal((await own(await pro({}, {installs: ['owner-install-1']}))).status, 200);
  assert.equal((await own(await pro({READY_CLOUD: 'off'}, {yes: false, installs: ['owner-install-1']}))).status, 200);
});

test('taking back a run the server gave up on: never started = the computer does it; started, or stopped by the person = it does not', async () => {
  const e = await pro(), db = e.STATS.db, back = async run => (await answer(e, 'POST', 'takeback', {run, task: 'fill'})).held;
  const made = await answer(e, 'POST', 'batch', fill(MORNING));
  await tick(e, now);
  assert.equal(await back(MORNING), true, 'running: its form may start at any moment');
  await tick(e, new Date(now.getTime() + 5 * 3600000));   // its container never came: the clean-up ends it
  assert.deepEqual([{...db.prepare('SELECT state FROM ready_batches WHERE id = ?').get(made.batch)}, {...db.prepare('SELECT state, started_at FROM ready_jobs WHERE batch = ?').get(made.batch)}], [{state: 'finished'}, {state: 'failed', started_at: null}]);
  assert.equal(await back(MORNING), false);
  db.prepare("UPDATE ready_jobs SET started_at = '2026-12-14T06:01:00Z' WHERE batch = ?").run(made.batch);
  assert.equal(await back(MORNING), true, 'a form was opened');
  db.prepare("UPDATE ready_jobs SET started_at = NULL, state = 'stopped' WHERE batch = ?").run(made.batch);
  assert.equal(await back(MORNING), true, 'the person stopped it: not done again behind their back');
});

test('the app hears how each form ended: when, how many required fields are empty, and whether a robot check is on it', async () => {
  const e = await pro(), {batch} = await answer(e, 'POST', 'batch', fill(MORNING, 0, 2)), id = batch || e.STATS.db.prepare('SELECT id FROM ready_batches').get().id;
  const bearer = await bearerOf(e, id), ended = new Date('2026-12-14T08:20:00Z');
  e.STATS.db.prepare("UPDATE ready_batches SET state = 'running', expires_at = '2026-12-14T11:00:00Z' WHERE id = ?").run(id);
  await answer(e, 'POST', 'result', {job: 'j0', state: 'prepared', filled: 9, left: 0, humanCheck: true}, bearer, ended);
  await answer(e, 'POST', 'result', {job: 'j1', state: 'partial', filled: 7, left: 2}, bearer, ended);
  const [run] = (await answer(e, 'GET', 'runs')).runs;
  assert.deepEqual(run.jobs.map(job => [job.job, job.state, job.at, job.left, job.human]), [['j0', 'prepared', ended.toISOString(), 0, true], ['j1', 'partial', ended.toISOString(), 2, false]]);
  e.STATS.db.prepare("UPDATE ready_jobs SET human_check = NULL WHERE job = 'j1'").run();
  assert.equal((await answer(e, 'GET', 'runs')).runs[0].jobs[1].human, null, 'a check the server could not judge is not told as none');

  const other = await pro(), made = await answer(other, 'POST', 'batch', auto(MORNING, 1, 's1'));
  await tick(other, now);
  await answer(other, 'POST', 'result', {job: 'j1', state: 'not_submitted', wall: 'bot_check', ms: 1000}, await bearerOf(other, made.batch), ended);
  const [sent] = (await answer(other, 'GET', 'runs')).runs[0].jobs;
  assert.deepEqual([sent.at, sent.left, sent.human], [ended.toISOString(), null, null], 'an Apply for me run measures neither: null, not zero');
});

test('the switches off: the owner\'s own install is offered runs on our servers and still needs its yes; its plain night is as before; another install is offered nothing', async () => {
  const owner = 'abcdef01-2222-3333-4444-555555555555', e = await pro({READY_CLOUD: 'off', READY_AUTO: 'off', READY_OWNER: owner}, {yes: false, installs: [owner, 'member-1']});
  const mine = {...await keyOf(owner), 'x-ready-owner': 'owner-secret'};
  assert.equal((await answer(e, 'GET', 'consent', undefined, mine)).open, true);
  assert.equal((await answer(e, 'GET', 'consent')).open, false);
  for (const body of [fill(MORNING), auto(MORNING, 1, 's1')]) {
    const refused = await answer(e, 'POST', 'batch', body, mine);
    assert.deepEqual([refused.status, refused.code], [403, 'consent']);
    assert.notEqual((await answer(e, 'POST', 'batch', body)).status, 200, 'another install');
  }
  const night = fill(MORNING); delete night.run;
  assert.equal((await answer(e, 'POST', 'batch', night, mine)).status, 200);
});

test('a fill that reports nothing filled tells the owner once a night, through the result route; one that filled fields tells nothing', async () => {
  const e = await pro(), told = () => e.STATS.db.prepare("SELECT COUNT(*) AS n FROM notify_log WHERE event = 'ready-fill-empty'").get().n;
  assert.equal((await answer(e, 'POST', 'batch', fill(MORNING, 0, 3))).status, 200);
  await tick(e, now);
  const night = await bearerOf(e, e.STATS.db.prepare('SELECT id FROM ready_batches').get().id);
  const say = async (job, state, filled) => assert.equal((await answer(e, 'POST', 'result', {job, state, filled, left: 0, wall: 'no-record', ms: 1000}, night)).status, 200);
  await say('j0', 'failed', 4);
  assert.equal(told(), 0, 'fields were filled');
  await say('j1', 'failed', 0);
  await say('j2', 'no-form', 0);
  assert.equal(told(), 1);
});
