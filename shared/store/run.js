// What a run on our server does in one account's database (contract "The server's own work"): read changes, write what it found as one save, and keep its own memory.
// Invariants: rows are read and written only once the account's data has moved here (move.js), and every answer says which it is; a save is applied on its commit only, in one turn of the object,
// and one never committed is dropped; staged ops and memory rows are sealed; memory is in no table a device receives. Guard: test/unit/api/store-run.test.js.
import {PAGE_MAX} from './account-store.js';
import {moveOf} from './move.js';
import {databaseFull} from './limits.js';
import {push} from './sync.js';

export const MEMORY = ['seen_jobs', 'search_memory'];
const SAVE = /^[\w-]{8,64}$/;
const STALE_MS = 86400000;
const json = (status, body) => Response.json(body, {status});
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const decode = async (codec, data, context) => JSON.parse(new TextDecoder().decode(await codec.open(new Uint8Array(data), context)));

const rowOk = op => MEMORY.includes(op?.table) && typeof op.kind === 'string' && typeof op.key === 'string' && op.key && (op.delete === true || op.data !== undefined);
const idOf = (codec, op) => codec.hash(`${op.kind}\n${op.key}`);

// Takes one part of a save in; on the commit hands back every op of it, oldest first. The parts stay until `done` is called, so a run cut off while applying can commit again.
async function stage(store, codec, {save, ops, commit}, now) {
  const rows = (sql, ...args) => store.storage.sql.exec(sql, ...args).toArray();
  rows('DELETE FROM staged WHERE save != ? OR at < ?', save, new Date(now.getTime() - STALE_MS).toISOString());   // one run at a time: another save was never committed
  const part = rows('SELECT COALESCE(MAX(part), 0) + 1 AS n FROM staged WHERE save = ?', save)[0].n;
  if (ops.length) rows('INSERT INTO staged (save, part, data, at) VALUES (?, ?, ?, ?)', save, part, await codec.seal(encode(ops), `staged/${save}/${part}`), now.toISOString());
  if (!commit) return {done: null};
  const all = [];
  for (const row of rows('SELECT part, data FROM staged WHERE save = ? ORDER BY part', save)) all.push(...await decode(codec, row.data, `staged/${save}/${row.part}`));
  return {all, done: () => rows('DELETE FROM staged WHERE save = ?', save)};
}

// The search leaves the person's status alone and never counts as the person.
async function asServer(store, op) {
  if (!op || typeof op !== 'object') return op;
  const {age, ...rest} = op;
  if (op.table !== 'matches' || op.delete || !op.set || !(await store.get('matches', String(op.id)))) return rest;
  const {status, ...set} = op.set;
  return {...rest, set};
}
async function apply(store, env, storage, ops) {
  const results = [];
  for (const op of ops) results.push(...await push(store, [await asServer(store, op)], {writer: 'server', run: true, full: databaseFull(storage)}));
  return results;
}

async function memory(store, codec, storage, {after, save, ops, commit}, now) {
  const rows = (sql, ...args) => storage.sql.exec(sql, ...args).toArray();
  if (save === undefined) {
    const from = Math.max(0, Math.floor(after) || 0), held = rows('SELECT rowid AS n, tbl, id, data FROM memory WHERE rowid > ? ORDER BY rowid LIMIT ?', from, PAGE_MAX + 1), page = held.slice(0, PAGE_MAX);
    const out = await Promise.all(page.map(async row => ({table: row.tbl, ...await decode(codec, row.data, `${row.tbl}/${row.id}`)})));
    return json(200, {ok: true, moved: true, rows: out, ...(held.length > page.length ? {next: page.at(-1).n} : {})});
  }
  if (!ops.every(rowOk)) return json(400, {ok: false, error: 'bad body'});
  if (databaseFull(storage) && ops.some(op => !op.delete)) return json(507, {ok: false, error: 'full'});
  const {all, done} = await stage(store, codec, {save, ops, commit}, now);
  if (!done) return json(200, {ok: true, moved: true});
  const ready = await Promise.all(all.map(async op => { const id = await idOf(codec, op); return {op, id, sealed: op.delete ? null : await codec.seal(encode({kind: op.kind, key: op.key, data: op.data}), `${op.table}/${id}`)}; }));
  storage.transactionSync(() => {
    for (const {op, id, sealed} of ready) {
      if (op.delete) rows('DELETE FROM memory WHERE tbl = ? AND id = ?', op.table, id);
      else rows('INSERT INTO memory (tbl, id, data) VALUES (?, ?, ?) ON CONFLICT (tbl, id) DO UPDATE SET data = excluded.data', op.table, id, sealed);
    }
    done();
  });
  return json(200, {ok: true, moved: true});
}

/** One request of a run. `open()` -> {store, codec} (makes the account's key). `asked`: {memory?, after?, save?, ops, commit?, since}. */
export async function running(env, storage, open, asked, now) {
  const where = moveOf(storage).state, writes = asked.save !== undefined || asked.ops.length > 0;
  if (where !== 'moved') {
    if (writes) return where === 'moving' ? json(503, {ok: false, error: 'moving'}) : json(409, {ok: false, error: 'not here'});
    return json(200, {ok: true, ...(where === 'moving' ? {moving: true} : {}), ...(asked.memory ? {rows: []} : {results: [], changes: [], rev: 0, more: false})});
  }
  if (asked.save !== undefined && !SAVE.test(asked.save)) return json(400, {ok: false, error: 'bad body'});
  const {store, codec} = await open();
  if (asked.memory) return memory(store, codec, storage, asked, now);
  const head = {ok: true, moved: true, store: store.storeId()};
  if (asked.save === undefined) return json(200, {...head, results: await apply(store, env, storage, asked.ops), ...await store.changes(asked.since, 100)});
  const {all, done} = await stage(store, codec, asked, now);
  if (!done) return json(200, head);
  const results = await apply(store, env, storage, all);
  done();
  return json(200, {...head, results});
}
