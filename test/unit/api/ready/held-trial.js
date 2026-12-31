// The held-form tests' site (ready-hold.test.js, ready-held-press.test.js): the real database, both installs Pro and agreed, and a runner that notes the calls it gets. `form`: what its report says. Everyone here is made up.
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tokenFor} from '../../../../shared/guard.js';
import {formTag} from '../../../../shared/ready-test.js';
import {ready, readyToken} from '../../../../api/ready.js';
import {tick} from '../../../../api/ready-tick.js';

const root = new URL('../../../../', import.meta.url);
export const ME = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555', SITE = 'https://www.jobadabra.top';
export const now = new Date('2026-12-14T06:00:00Z'), RUN = '2026-12-14T08:00';
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0015_ai_calls.sql', '0021_ai_cost.sql', '0043_ai_cost_provider.sql', '0079_pro.sql', '0082_pro_trial.sql', '0083_hosted.sql', '0089_ready.sql', '0198_ready_gaps.sql', '0090_ready_fill_at.sql', '0091_ready_ai_stopped.sql', '0097_ready_line.sql', '0098_ready_turn.sql', '0142_ready_mailed.sql',
    '0143_ready_task.sql', '0144_ready_read_day.sql', '0145_ready_read_lanes.sql', '0146_ready_auto.sql', '0171_ready_scheduled.sql', '0182_ready_held.sql', '0184_ready_held_press.sql', '0186_ready_locks.sql', '0189_ready_copies.sql', '0190_ready_stop.sql', '0193_ready_employer.sql']) db.exec(readFileSync(new URL(`db/migrations/${file}`, root), 'utf8'));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who)); CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS install_credit (install TEXT PRIMARY KEY, credit_micro INTEGER NOT NULL DEFAULT 0, credit_added_micro INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args).map(r => ({...r}))}), first: async () => { const r = db.prepare(text).get(...args); return r ? {...r} : null; }});
  return {db, prepare: text => statement(text), batch: async list => { db.exec('BEGIN'); try { for (const item of list) await item.run(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; } }};
}
const r2 = () => { const m = new Map(); return {m, put: async (k, v) => { m.set(k, new Uint8Array(v)); }, get: async k => (m.has(k) ? {arrayBuffer: async () => new Uint8Array(m.get(k)).buffer} : null),
  delete: async k => { for (const one of [k].flat()) m.delete(one); }, list: async ({prefix}) => ({objects: [...m.keys()].filter(k => k.startsWith(prefix)).map(key => ({key, uploaded: now}))})}; };
export const keyOf = async install => ({'x-api-key': `JPF1.${install}.${await tokenFor(install, {STATS_SALT: 'salt'}, 'ai')}`});
export const call = async (e, method, path, body, {install = ME, headers} = {}) => {
  const response = await ready(new Request(`${SITE}/api/ready/${path}`, {method, headers: headers || await keyOf(install), body: body === undefined ? undefined : JSON.stringify(body)}), e, now);
  return {status: response.status, ...(await response.json().catch(() => ({})))};
};
/** Both installs are Pro with credit and said yes; both switches are off, as after the merge. */
export function site(list, extra = {}) {
  const queue = [], kv = new Map();
  const e = {STATS: d1(), HOSTED_STATE: r2(), STATS_SALT: 'salt', READY_KEK: 'kek-for-tests', READY_TO_SEND: 'on', READY_UNNAMED: 'on', READY_OWNER: 'owner-install-1', READY_CLOUD: 'off', PRO_PLAN: 'promo', HOSTED_ALWAYS_ON: 'on', READY_TEST_INSTALLS: list, queue,
    WAITLIST: {get: async key => kv.get(key) ?? null, put: async (key, value) => { kv.set(key, value); }, delete: async key => { kv.delete(key); }}, READY_QUEUE: {send: async message => { queue.push(message); }}, READY_RUNNER: {fetch: async () => new Response('{}')}, ...extra};
  for (const install of [ME, OTHER]) {
    e.STATS.db.prepare('INSERT INTO install_credit VALUES (?, 5000000, 5000000, ?)').run(install, 'x');
    e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, '2026-12-13T09:00:00Z');
  }
  return e;
}
export const TAG = await formTag(ME);
export const job = (id = 'j1', url = `${SITE}/api/ready/form/${id}-${TAG}`) => ({id, url, title: 'Office Assistant', company: 'Practice Co', kit: {eligible: true}, letter: '', cv: 'JVBERi0='});
export const fill = (jobs = [job()], run = RUN) => ({night: run.slice(0, 10), run, contact: {name: 'Alex Example'}, jobs});
export const item = one => ({...one, stage: 'Kit ready', item: {job: one.id, url: one.url, session: 's1', state: 'cloud', manualOverride: false, mode: 'auto', chosenAt: '2026-12-01T10:00:00.000Z', autoConfirmedAt: '2026-12-13T20:00:00.000Z', queuedAt: Date.parse('2026-12-13T20:01:00Z'), waitMin: 0}});
export const auto = (jobs = [job()], run = RUN) => { const body = {...fill(jobs.map(item), run || RUN), task: 'auto'}; if (!run) delete body.run; return body; };
export const ON = {READY_HOLD: 'on', READY_CLOUD: 'on'}, later = minutes => new Date(now.getTime() + minutes * 60_000);
/** A site whose runner notes the closes it gets and answers `reply()`. */
export function trial(list, extra = {}) {
  const closed = [], e = site(list, {...ON, ...extra}), w = {e, closed, named: [], calls: [], form: null, reply: () => Response.json({ok: true})};
  e.READY_RUNNER = {fetch: async request => { const url = new URL(request.url); if (url.pathname === '/report') return Response.json({ok: true, form: w.form}); w.calls.push(url); closed.push(url.pathname); w.named.push(url.searchParams.has('hold')); return w.reply(); }};
  w.held = () => e.STATS.db.prepare('SELECT COALESCE(SUM(held = 1), 0) AS n FROM ready_batches').get().n;
  w.finish = async id => call(e, 'POST', 'result', {job: 'j1', state: 'prepared', filled: 5, left: 0, ms: 1000, costMicro: 12}, {headers: {authorization: `Bearer ${await readyToken(e, id)}`}});
  return w;
}
export async function begun(list = ME, extra = {}) {
  const w = trial(list, extra), made = await call(w.e, 'POST', 'batch', fill());
  await tick(w.e, now);
  await w.finish(made.batch);
  return w;
}
