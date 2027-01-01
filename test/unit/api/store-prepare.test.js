// Our runner's way into one account's copy (api/store-prepare.js, shared/store/prepare-run.js) with the real object behind it. Guard: privacy — without it the CV and facts could be read without the person's
// own yes, for another job or account, after the run, or something of the person's could be written over.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {consent} from '../../../api/store-consent.js';
import {file} from '../../../api/store-file.js';
import {prepareJob, prepareRoute, startRun} from '../../../api/store-prepare.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree, withdraw} from '../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../shared/store/object.js';

const ROOT = new URL('../../../', import.meta.url), root = fileURLToPath(ROOT);
if (!existsSync(path.join(root, 'desktop/shared/app-core'))) spawnSync(process.execPath, ['scripts/stage.mjs'], {cwd: path.join(root, 'desktop')});
const load = name => import(pathToFileURL(path.join(root, name)).href);
const {DAY_CALLS, DAY_JOBS, RUN_CALLS} = await load('shared/store/prepare-run.js');
const {codecOf} = await load('shared/store/keys.js');
const {runPrepare} = await load('hosted/prepare/run.mjs');
const {inputsFor} = await load('hosted/prepare/sample.mjs');

function d1(folder) {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL(`${folder}/`, ROOT)).filter(each => each.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`${folder}/${name}`, ROOT), 'utf8'));
  const statement = (sql, args = []) => ({bind: (...values) => statement(sql, values), run: async () => ({meta: {changes: Number(db.prepare(sql).run(...args).changes)}}),
    all: async () => ({results: db.prepare(sql).all(...args)}), first: async () => db.prepare(sql).get(...args) ?? null});
  return {db, prepare: sql => statement(sql)};
}
function bucket() {
  const held = new Map();
  return {held, get: async n => (held.has(n) ? {arrayBuffer: async () => held.get(n).slice().buffer} : null),
    put: async (n, bytes, {onlyIf} = {}) => { if (onlyIf && held.has(n)) return null; held.set(n, new Uint8Array(bytes)); return {}; },
    head: async n => (held.has(n) ? {} : null), delete: async n => { held.delete(n); }, list: async ({prefix} = {}) => ({objects: [...held.keys()].filter(key => key.startsWith(prefix)).map(key => ({key}))})};
}
function storage() {
  const db = new DatabaseSync(':memory:');
  return {sql: {exec: (q, ...v) => { const s = db.prepare(q); const rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return {toArray: () => rows.map(r => ({...r}))}; }},
    transactionSync: work => work(), deleteAll: async () => { for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DROP TABLE ${name}`); }};
}
const kv = () => { const m = new Map(); return {get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); }}; };
const ONE = '11111111-2222-4333-8444-555555555555', SECRET = 'a'.repeat(64), words = {store: 1, sending: 0, prepare: 1};
const PDF = new TextEncoder().encode('%PDF made-up'), HASH = createHash('sha256').update(PDF).digest('hex').slice(0, 16);
const b64 = text => Buffer.from(text).toString('base64');

async function world({prepareYes = true} = {}) {
  const env = {STORE: 'owner', STORE_OWNER_ACCOUNT: 'acc_a', STORE_SECRETS_SAVED: 'yes', STORE_KEK: 'k'.repeat(32), STATS_SALT: 'salt', WAITLIST: kv(),
    STATS: d1('db/migrations'), RECORDS: d1('db/record-migrations'), STORE_KEYS: bucket(), STORE_FILES: bucket()};
  const objects = new Map(), stores = new Map();
  env.ACCOUNT_STORE = {jurisdiction: () => ({idFromName: name => name, get: id => {
    if (!objects.has(id)) { stores.set(id, storage()); objects.set(id, new AccountStoreObject({storage: stores.get(id)}, env)); }
    return {fetch: (url, init) => objects.get(id).fetch(new Request(url, init))};
  }})};
  env.STATS.db.prepare("INSERT INTO pro_accounts (id, email_hash, email, created_at, plan) VALUES ('acc_a', 'h', 'a@example.com', 'x', 'pro')").run();
  env.STATS.db.prepare("INSERT INTO pro_devices (install, account, added_at, last_seen) VALUES (?, 'acc_a', 'x', 'x')").run(ONE);
  const headers = async () => ({'x-api-key': `JPF1.${ONE}.${(await tokenFor(ONE, env, 'ai')).split('.').at(-1)}`, 'x-device-secret': SECRET, 'x-store-writer': 'b'.repeat(32), 'x-store-writer-secret': 'c'.repeat(64)});
  const request = async (url, body, more = {}) => new Request(`https://x${url}`, {method: 'POST', headers: {...await headers(), ...more}, body});
  assert.equal((await register(await request('/api/install-proof'), env)).status, 200);
  assert.deepEqual(await agree(env, {account: 'acc_a', install: ONE, kind: 'store', version: 1}, new Date(), words), {ok: true});   // clock: relative to this run, whose records are made now
  if (prepareYes) await agree(env, {account: 'acc_a', install: ONE, kind: 'prepare', version: 1}, new Date(), words);   // clock: relative to this run, whose records are made now
  const push = async ops => (await sync(await request('/api/store/sync', JSON.stringify({ops, since: 0})), env, words)).json();
  const put = async (name, bytes) => {
    const form = new FormData();
    form.set('app', ''); form.set('name', name); form.set('file', new Blob([bytes]), name);
    return (await file(await request('/api/store/file', form), env, words)).json();
  };
  const screen = {v: 1, at: '2026-12-31', flagged: 0, stored: false};
  const job = {url: 'https://jobs.example/1', title: 'Nurse', company: 'Contoso', location: 'Zurich', fit: 80};
  const pushed = await push([{opId: 'op-000001', table: 'settings', id: 'prepare_inputs', base: 0, set: inputsFor(HASH)}, {opId: 'op-000002', table: 'matches', id: 'job-1', urlKey: 'jobs.example/1', base: 0, set: job}]);
  if (prepareYes) await put('cv.pdf', PDF);
  const id = pushed.changes.find(each => each.table === 'matches').id;
  const call = async (token, body, versions = words) => {
    const answer = await prepareRoute(new Request('https://x/api/store/prepare', {method: 'POST', headers: {'x-run-token': token}, body: JSON.stringify(body)}), env, versions);
    return {status: answer.status, ...await answer.json()};
  };
  const start = (more = {}) => startRun(env, 'acc_a', {table: 'matches', id, ...more}, words);
  const names = async () => (await push([])).changes.filter(each => each.table === 'files' && !each.deleted).map(each => `${each.writer} ${each.data.name}`).sort();
  const posting = (text = 'Wards and nights.', opId = 'op-posting-1') => push([{opId, table: 'sections', base: 0, set: {app_id: '', name: `posting:${job.url}`, text}}]);
  const answersDrafted = async token => { await call(token, {action: 'read'}); return call(token, {action: 'keep', kit: {cover_letter: 'I work on wards.', answers: []}}); };
  const made = async token => { await answersDrafted(token); return call(token, MADE); };
  const consentCall = async body => (await consent(new Request('https://x/api/store/consent', {method: 'DELETE', headers: await headers(), body: JSON.stringify(body)}), env, new Date(), words)).json();   // clock: relative to this run, whose records are made now
  const turnOff = () => consentCall({kind: 'prepare'});
  return {env, screen, id, call, start, names, put, push, posting, turnOff, answersDrafted, made, consentCall, stores};
}
const READY = {state: 'ready', reason: '', inputsVersion: 1};
const AI = {action: 'ai', step: 'kit', params: {max_tokens: 100, messages: [{role: 'user', content: 'Invented.'}]}};
const MADE = {action: 'keep', prepared: READY, cv: {record: {cv: 1}, pdf: b64('tailored')}, letter: {record: {text: 'Dear'}, pdf: b64('letter')}};

test('without the person\'s own yes to preparing there is no run, and today nobody can give it', async () => {
  const no = await world({prepareYes: false});
  assert.deepEqual(await no.start(), {ok: false, error: 'no consent'});
  const yes = await world();
  const {token} = await yes.start();
  assert.equal((await yes.call(token, {action: 'read'}, {...words, prepare: 0})).status, 403, 'the shipped words: version 0');
  assert.equal((await startRun(yes.env, 'acc_a', {table: 'matches', id: yes.id})).ok, false, 'with the shipped versions');
  assert.equal((await yes.call(token, {action: 'read'})).status, 200);
  await withdraw(yes.env, 'acc_a', 'prepare');
  for (const body of [{action: 'read'}, AI, MADE]) assert.equal((await yes.call(token, body)).status, 403, body.action);
  assert.deepEqual(await yes.names(), ['mac cv.pdf'], 'nothing made is kept');
});

test('without the yes to preparing the copy keeps the CV, the facts and a posting, and the prepare route reads none of them', async () => {
  const yes = await world();
  await yes.posting();
  const {token} = await yes.start();
  assert.equal((await yes.call(token, {action: 'read'})).ok, true, 'with the yes it reads');
  await withdraw(yes.env, 'acc_a', 'prepare');
  assert.deepEqual(await yes.names(), ['mac cv.pdf'], 'kept under the yes to the copy');
  assert.equal((await yes.push([{opId: 'op-answers-2', table: 'settings', id: 'preferences', base: 0, set: {time_zone: 'UTC'}}])).results[0].status, 'ok');
  const answer = await yes.call(token, {action: 'read'});
  assert.deepEqual([answer.status, Object.keys(answer).sort()], [403, ['error', 'ok', 'status']], 'no file, profile or answer comes back');
});

test('a run reads the facts, the CV and its one job, and ends with the run', async () => {
  const w = await world();
  const {token} = await w.start();
  const read = await w.call(token, {action: 'read'});
  assert.deepEqual([read.inputs.cvHash, read.job.title, Buffer.from(read.cvPdf, 'base64').toString()], [HASH, 'Nurse', '%PDF made-up']);
  assert.deepEqual(Object.keys(read).sort(), ['answers', 'cvPdf', 'inputs', 'job', 'kitDone', 'ok', 'profile', 'status']);
  assert.equal((await w.made(token)).status, 200);
  for (const body of [{action: 'read'}, MADE]) assert.equal((await w.call(token, body)).status, 401, 'over once kept');
  assert.deepEqual(await w.start(), {ok: true, state: 'ready', reason: ''});
  await w.posting();
  const again = await w.start();
  assert.equal((await w.call(again.token, {action: 'end'})).status, 200);
  assert.equal((await w.call(again.token, {action: 'read'})).status, 401);
});

test('a token made up, changed or of another account reaches nothing', async () => {
  const w = await world();
  const {token} = await w.start();
  const [account, run, signed] = token.split('~');
  for (const bad of ['', 'x', `${account}~other~${signed}`, `${account}~${run}~${'0'.repeat(32)}`, `acc_b~${run}~${signed}`]) assert.ok([401, 404].includes((await w.call(bad, {action: 'read'})).status), bad);
  assert.equal((await w.call(token, {action: 'read'})).status, 200);
  assert.deepEqual(await startRun(w.env, 'acc_b', {table: 'matches', id: w.id}, words), {ok: false, error: 'off'});
  assert.equal((await w.start({table: 'texts', id: 'profile'})).error, 'no such job');
  assert.equal((await w.call(token, {action: 'read'}, words)).status, 200);
  assert.equal((await prepareRoute(new Request('https://x/api/store/prepare', {method: 'POST', headers: {'x-run-token': token}, body: '{}'}), {...w.env, STORE: 'off'}, words)).status, 404);
});

test('a run writes only what it made, under its own job\'s names, and never over the computer\'s file', async () => {
  const w = await world();
  const {token} = await w.start();
  const more = {...MADE, name: 'cv.pdf', table: 'settings', cv: {...MADE.cv, name: 'cv.pdf'}};
  await w.answersDrafted(token);
  assert.equal((await w.call(token, more)).status, 200);
  const names = await w.names(), code = createHash('sha1').update('https://jobs.example/1').digest('hex');
  assert.deepEqual(names, [`mac cv.pdf`, `server cover-letter/jobs/${code}.json`, `server cover-letter/jobs/${code}.pdf`, `server cv/tailored/${code}.json`, `server cv/tailored/${code}.pdf`, `server prepared/${code}.json`, `server prepared/${code}.kit.json`].sort());
  await w.posting();
  const again = await w.start();
  assert.equal((await w.made(again.token)).status, 200, 'its own files are replaced');
  await w.put(`cv/tailored/${code}.pdf`, new TextEncoder().encode('made on the Mac'));
  await w.push([{opId: 'op-answers-9', table: 'texts', id: 'answers', base: 0, set: {markdown: 'New', screen: w.screen}}]);
  const third = await w.start();
  assert.deepEqual([(await w.made(third.token)).error], ['made on your computer']);
});

test('the runner: a yes taken back mid-run stops it before the next AI call, and nothing made is kept', async () => {
  const w = await world();
  await w.posting();
  const {token} = await w.start();
  class Window { webContents = {executeJavaScript: async () => true, printToPDF: async () => Buffer.from('')}; async loadFile() {} destroy() {} }
  let asked = 0;
  const send = async body => { if (body.action === 'ai') { asked++; await withdraw(w.env, 'acc_a', 'prepare'); } return w.call(token, body); };
  const draft = async () => { await w.answersDrafted(token); return {ok: true}; };
  assert.deepEqual(await runPrepare(send, {draft, BrowserWindow: Window}), {ok: false, error: 'no consent'});
  assert.equal(asked, 1);
  assert.equal((await w.names()).filter(name => /tailored|cover-letter/.test(name)).length, 0, 'no document is kept');
});

test('the posting is a record of its own: of a bounded size, and handed to the run with its job', async () => {
  const w = await world();
  const {token} = await w.start();
  assert.equal((await w.call(token, {action: 'read'})).job.description, '', 'none yet: the job will be left');
  assert.equal((await w.posting('x'.repeat(20001), 'op-posting-2')).results[0].why, 'not kept');
  assert.equal((await w.posting()).results[0].status, 'ok');
  assert.equal((await w.call(token, {action: 'read'})).job.description, 'Wards and nights.');
});

test('the drafted answers are kept for their job, and the next run reads their letter and verdict with the texts', async () => {
  const w = await world();
  await w.push([{opId: 'op-answers-1', table: 'texts', id: 'answers', base: 0, set: {markdown: 'Notice: 1 month', screen: w.screen}}]);
  const first = await w.start();
  assert.equal((await w.call(first.token, {action: 'read'})).answers, 'Notice: 1 month');
  assert.deepEqual(await w.call(first.token, {action: 'keep', kit: {cover_letter: 'I work on wards.', eligible: false, answers: []}}), {ok: true, status: 200});
  await w.call(first.token, {action: 'end'});
  const next = await w.start();
  const read = await w.call(next.token, {action: 'read'});
  assert.deepEqual([read.job.kitLetter, read.job.eligible], ['I work on wards.', false]);
  assert.equal((await w.names()).filter(name => name.endsWith('.kit.json')).length, 1);
  await w.turnOff();
  assert.equal((await w.call(next.token, {action: 'read'})).status, 403, 'nothing is read any more');
  assert.equal((await w.names()).length, 2, 'what was made stays in the copy, under the yes to the copy');
});

test('a job counts as prepared only with both halves: documents without the answers made from the same things are refused', async () => {
  const w = await world();
  const {token} = await w.start();
  await w.call(token, {action: 'read'});
  assert.equal((await w.call(token, MADE)).error, 'answers missing');
  assert.deepEqual(await w.names(), ['mac cv.pdf']);
  await w.answersDrafted(token);
  assert.equal((await w.call(token, {action: 'read'})).kitDone, true, 'a run that starts again does not draft them again');
  assert.equal((await w.posting()).results[0].status, 'ok');
  assert.equal((await w.call(token, {action: 'read'})).kitDone, false, 'from another posting they are not these answers');
});

test('the AI is asked through the site, under a step the app has, and a day has a limit of jobs and of calls', async () => {
  const w = await world();
  const asked = [];
  w.env.AI = {run: async (model, input) => { asked.push(model); return {response: 'ok', usage: {prompt_tokens: 1, completion_tokens: 1}}; }};
  const first = await w.start();
  assert.equal((await w.call(first.token, {...AI, step: 'anything'})).status, 400);
  const got = await w.call(first.token, AI);
  assert.deepEqual([got.ok, got.message?.content?.[0]?.type, asked.length], [true, 'text', 1]);
  for (let n = 1; n < RUN_CALLS; n++) assert.equal((await w.call(first.token, AI)).ok, true);
  assert.equal((await w.call(first.token, AI)).error, 'daily limit', 'one run');
  let spent = RUN_CALLS;
  await w.call(first.token, {action: 'end'});
  while (spent < DAY_CALLS) { const {token} = await w.start(); for (let n = 0; n < RUN_CALLS && spent < DAY_CALLS; n++, spent++) assert.equal((await w.call(token, AI)).ok, true); await w.call(token, {action: 'end'}); }
  assert.equal((await w.call((await w.start()).token, AI)).error, 'daily limit', 'the day');
  assert.equal(asked.length, DAY_CALLS);
  const more = await w.push(Array.from({length: DAY_JOBS}, (_, n) => ({opId: `op-job-${n}00`, table: 'matches', id: `job-x${n}`, urlKey: `jobs.example/x${n}`, base: 0, set: {url: `https://jobs.example/x${n}`, title: 'Nurse', fit: 80}})));
  const ids = more.changes.filter(each => each.table === 'matches' && each.data?.url.includes('/x')).map(each => each.id);
  const answers = [];
  for (const id of ids) answers.push((await startRun(w.env, 'acc_a', {table: 'matches', id}, words)).error || 'started');
  assert.deepEqual(answers, [...Array(DAY_JOBS - 1).fill('started'), 'daily limit']);
});

test('the runner is given the token and nothing else, and without one bound nothing starts', async () => {
  const w = await world();
  assert.deepEqual(await prepareJob(w.env, 'acc_a', {table: 'matches', id: w.id}, words), {ok: false, error: 'off'});
  const sent = [];
  w.env.PREPARE_RUNNER = {fetch: async (url, init) => { sent.push(JSON.parse(init.body)); return Response.json({}); }};
  assert.deepEqual(await prepareJob(w.env, 'acc_a', {table: 'matches', id: w.id}, words), {ok: true, state: 'started', reason: ''});
  assert.deepEqual(Object.keys(sent[0]).sort(), ['site', 'token']);
});

test('the container takes one run over HTTP, answers at once, gives it a browser of its own and closes it, also when the run fails', async t => {
  const {server} = await load('hosted/prepare/main.mjs');
  const did = [], results = [];
  let release;
  const held = server({allowed: /^https:/, open: async () => ({BrowserWindow: 'a window class', close: async () => did.push('closed')}), finished: got => results.push(got),
    run: async (send, {BrowserWindow}) => { did.push(BrowserWindow); await new Promise(resolve => { release = resolve; }); if (did.length > 2) throw new Error('with a fact in it'); return {ok: true}; }});
  await new Promise(resolve => held.listen(0, '127.0.0.1', resolve));
  t.after(() => held.close());
  const post = body => fetch(`http://127.0.0.1:${held.address().port}/run`, {method: 'POST', body: JSON.stringify(body)}).then(async each => [each.status, await each.json()]);
  const until = async check => { while (!check()) await new Promise(resolve => setImmediate(resolve)); };
  const given = {token: 'a~b~c', site: 'https://jobs.invalid'};
  assert.deepEqual(await post(given), [202, {ok: true}]);
  assert.deepEqual(await post(given), [409, {ok: false, error: 'busy'}]);
  assert.deepEqual(await post({...given, site: 'http://jobs.invalid'}), [400, {ok: false}]);
  await until(() => release); release(); release = null;
  await until(() => did.length === 2);
  assert.deepEqual(await post(given), [202, {ok: true}]);
  await until(() => release); release();
  await until(() => results.length === 2);
  assert.deepEqual(results, [{ok: true}, {ok: false, error: 'failed'}]);
});
