// The made-up account with the real store behind it, shared by the route tests (prepare-job.test.js, fill-job.test.js).
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {consent} from '../../../api/store-consent.js';
import {file} from '../../../api/store-file.js';
import {prepareJobRoute} from '../../../api/prepare-job.js';
import {prepareRoute, startRun} from '../../../api/store-prepare.js';
import {sync} from '../../../api/store-sync.js';
import {tokenFor} from '../../../shared/guard.js';
import {register} from '../../../shared/install-proof.js';
import {agree} from '../../../shared/store/consent.js';
import {AccountStoreObject} from '../../../shared/store/object.js';

const ROOT = new URL('../../../', import.meta.url), root = fileURLToPath(ROOT);
if (!existsSync(path.join(root, 'desktop/shared/app-core'))) spawnSync(process.execPath, ['scripts/stage.mjs'], {cwd: path.join(root, 'desktop')});
export const load = name => import(pathToFileURL(path.join(root, name)).href);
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
export const ONE = '11111111-2222-4333-8444-555555555555', SECRET = 'a'.repeat(64);
export const words = {store: 1, sending: 0, prepare: 1};
export const PDF = new TextEncoder().encode('%PDF made-up');
export const HASH = createHash('sha256').update(PDF).digest('hex').slice(0, 16);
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
  return {headers, env, screen, id, call, start, names, put, push, posting, turnOff, answersDrafted, made, consentCall, stores};
}
export const AI = {action: 'ai', step: 'kit', params: {max_tokens: 100, messages: [{role: 'user', content: 'Invented.'}]}};
export const READY = {state: 'ready', reason: '', inputsVersion: 1};
export const MADE = {action: 'keep', prepared: READY, cv: {record: {cv: 1}, pdf: b64('tailored')}, letter: {record: {text: 'Dear'}, pdf: b64('letter')}};
export const CODE = createHash('sha1').update('https://jobs.example/1').digest('hex').slice(0, 8);

export async function pressed(more) {
  const w = await world(more);
  const started = [], sites = [];
  Object.assign(w.env, {PREPARE_JOBS: 'owner', PREPARE_RUNNER: {fetch: async (url, init) => { const sent = JSON.parse(init.body); started.push(sent.token); sites.push(sent.site); return Response.json({ok: true}, {status: 202}); }}});
  const fill = async (method = 'POST', headers = null) => {
    const answer = await prepareJobRoute(new Request(`https://x/api/store/prepare/fill${method === 'GET' ? `?job=${CODE}` : ''}`, {method, headers: headers ?? await w.headers(), body: method === 'POST' ? JSON.stringify({job: CODE}) : undefined}), w.env, new Date(), words);   // clock: relative to this run, whose records are made now
    return {status: answer.status, ...await answer.json()};
  };
  const documents = async (headers = null) => {
    const answer = await prepareJobRoute(new Request(`https://x/api/store/prepare/documents?job=${CODE}`, {headers: headers ?? await w.headers()}), w.env, new Date(), words);   // clock: relative to this run, whose records are made now
    return {status: answer.status, ...await answer.json()};
  };
  const route = async (method, code = CODE, headers = null, now = new Date()) => {   // clock: relative to this run, whose records are made now
    const answer = await prepareJobRoute(new Request(`https://x/api/store/prepare/job${method === 'GET' ? `?job=${code}` : ''}`, {method, headers: headers ?? await w.headers(), body: method === 'POST' ? JSON.stringify({job: code}) : undefined}), w.env, now, words);
    const {ok, state, error} = await answer.json();
    return [answer.status, ok ? state : error];
  };
  const answer = async (answers, headers = null) => {
    const got = await prepareJobRoute(new Request('https://x/api/store/prepare/answers', {method: 'POST', headers: headers ?? await w.headers(), body: JSON.stringify({job: CODE, answers})}), w.env, new Date(), words);   // clock: relative to this run, whose records are made now
    return {status: got.status, ...await got.json()};
  };
  const application = set => w.push([{opId: `op-app-${Math.random().toString(36).slice(2, 10)}`, table: 'applications', id: 'app-1', urlKey: 'jobs.example/1', base: 0, set: {url: 'https://jobs.example/1', title: 'Nurse', ...set}}]);
  return {...w, sites, started, route, documents, fill, answer, application, takeBack: w.turnOff};
}
