// A made-up site for the form-server tests: every migration of a real one, a Queue that only remembers, installs with credit and a yes. Nothing here leaves the test.
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const DIR = new URL('../../../../db/migrations/', import.meta.url);
const NEEDS = /^(0015_ai_calls|0021_ai_cost|0043_ai_cost_provider|0079_pro|0082_pro_trial|0083_hosted|0133_notify|0162_notify_text|\d+_ready_[a-z_]+|0089_ready)\.sql$/;

export function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter(name => NEEDS.test(name)).sort()) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  db.exec('CREATE TABLE anomalies (day TEXT, kind TEXT, who TEXT, n INTEGER, detail TEXT, PRIMARY KEY (day, kind, who))');
  db.exec('CREATE TABLE IF NOT EXISTS revoked (who TEXT PRIMARY KEY, reason TEXT, at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS install_credit (install TEXT PRIMARY KEY, credit_micro INTEGER NOT NULL DEFAULT 0, credit_added_micro INTEGER NOT NULL DEFAULT 0, updated_at TEXT)');
  const statement = (text, args = []) => ({bind: (...v) => statement(text, v), run: async () => ({meta: {changes: Number(db.prepare(text).run(...args).changes)}}),
    all: async () => ({results: db.prepare(text).all(...args).map(row => ({...row}))}), first: async () => { const row = db.prepare(text).get(...args); return row ? {...row} : null; }});
  return {db, prepare: text => statement(text), batch: async list => { for (const item of list) await item.run(); }};
}

/** An env with these installs on Pro's credit, each with its yes, and the servers on. */
export async function world(installs) {
  const files = new Map(), kv = new Map(), queue = [];
  const e = {STATS: d1(), STATS_SALT: 'salt', READY_KEK: 'kek-for-tests', READY_TO_SEND: 'on', READY_UNNAMED: 'on', READY_CLOUD: 'on', READY_OWNER: 'owner-install-1', READY_OWNER_SECRET: 'owner-secret', READY_AUTO: 'on', PRO_PLAN: 'promo', HOSTED_ALWAYS_ON: 'on', queue,
    HOSTED_STATE: {put: async (key, value) => { files.set(key, new Uint8Array(value)); }, get: async key => (files.has(key) ? {arrayBuffer: async () => files.get(key).slice().buffer} : null), delete: async key => { for (const one of [key].flat()) files.delete(one); }, list: async () => ({objects: []})},
    WAITLIST: {get: async key => kv.get(key) ?? null, put: async (key, value) => { kv.set(key, value); }, delete: async key => { kv.delete(key); }},
    READY_QUEUE: {send: async message => { queue.push(message); }}, READY_RUNNER: {fetch: async () => new Response('{}')}};
  for (const install of installs) {
    e.STATS.db.prepare('INSERT INTO install_credit VALUES (?, 5000000, 5000000, ?)').run(install, 'x');
    e.STATS.db.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, 1, ?)').run(install, '2026-12-13T09:00:00Z');
  }
  return e;
}
