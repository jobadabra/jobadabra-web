// What a run on our server does in one account's database (contract "The server's own work"): read changes, write what it found as one save, and keep its own memory.
// Invariants: rows are read and written only once the account's data has moved here (move.js), and every answer says which it is; a save is applied on its commit only, row by row: one cut off is finished by committing again,
// and one given up for a new save keeps what it had written. One never committed is dropped; staged ops and memory rows are sealed; memory is in no table a device receives. Guard: test/unit/api/store-run.test.js.
import {PAGE_MAX} from './account-store.js';
import {moveOf} from './move.js';
import {databaseFull, jobLimit, jobRoom} from './limits.js';
import {dropFills} from './fill-drop.js';
import {push} from './sync.js';

export const MEMORY = ['seen_jobs', 'search_memory'];
const SAVE = /^[\w-]{8,64}$/;
const KEPT_MS = 86400000;   // how long an applied save's answer is remembered: far over a run's own life
const json = (status, body) => Response.json(body, {status});
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const decode = async (codec, data, context) => JSON.parse(new TextDecoder().decode(await codec.open(new Uint8Array(data), context)));

const rowOk = op => MEMORY.includes(op?.table) && typeof op.kind === 'string' && typeof op.key === 'string' && op.key && (op.delete === true || op.data !== undefined);
const idOf = (codec, op) => codec.hash(`${op.kind}\n${op.key}`);

// Takes one part of a save in, by its number; on the commit hands back every op of it in order. The commit names how many parts there are, so a lost one is never taken for a whole save.
// The parts stay until `done`, so a run cut off while applying commits again; `done` keeps the answer, so a commit whose answer was lost hears the same one. Records and memory never share parts.
async function stage(store, codec, kind, {save, part, parts, ops, commit}, now) {
  const rows = (sql, ...args) => store.storage.sql.exec(sql, ...args).toArray();
  const applied = rows('SELECT data FROM applied WHERE kind = ? AND save = ?', kind, save)[0];
  if (applied) return {applied: await decode(codec, applied.data, `applied/${kind}/${save}`)};
  rows('DELETE FROM staged WHERE kind = ? AND save != ?', kind, save);   // one run at a time: another save was never committed
  if (ops.length) rows('INSERT OR REPLACE INTO staged (kind, save, part, data, at) VALUES (?, ?, ?, ?, ?)', kind, save, part, await codec.seal(encode(ops), `staged/${kind}/${save}/${part}`), now.toISOString());
  if (!commit) return {};
  const held = rows('SELECT part, data FROM staged WHERE kind = ? AND save = ? ORDER BY part', kind, save);
  if (held.length !== parts || held.some((row, i) => row.part !== i + 1)) return {missing: true};
  const all = [];
  for (const row of held) all.push(...await decode(codec, row.data, `staged/${kind}/${save}/${row.part}`));
  return {all, done: async (answer, write = () => {}) => {
    const sealed = await codec.seal(encode(answer), `applied/${kind}/${save}`);
    store.storage.transactionSync(() => {
      write();
      rows('DELETE FROM staged WHERE kind = ? AND save = ?', kind, save);
      rows('DELETE FROM applied WHERE at < ?', new Date(now.getTime() - KEPT_MS).toISOString());
      rows('INSERT OR REPLACE INTO applied (kind, save, data, at) VALUES (?, ?, ?, ?)', kind, save, sealed, now.toISOString());
    });
  }};
}

// The search leaves the person's status alone and never counts as the person. The row is found the way the write will find it, also for an op without an id.
async function asServer(store, op) {
  if (!op || typeof op !== 'object') return op;
  const {age, ...rest} = op;
  if (op.table !== 'matches' || op.delete || !op.set) return rest;
  const id = await store.place(op.table, {id: op.id, urlKey: op.urlKey, data: op.set}).then(placed => placed.id, () => null);   // unplaceable: push answers 'invalid'
  if (!id || !(await store.get('matches', id))) return rest;
  const {status, ...set} = op.set;
  return {...rest, set};
}
async function apply(store, env, storage, account, ops) {
  const results = [], room = jobRoom(env, storage, account);
  for (const op of ops) results.push(...await push(store, [await asServer(store, op)], {writer: 'server', run: true, full: databaseFull(storage), room}));
  if (ops.some(op => op?.delete)) await dropFills(env, account, store, {gone: true});
  return results;
}

// The run ends well also at the cap, and is told why its finds are not there.
async function said(env, account, results) {
  const refused = results.filter(result => result.why === 'job limit').length;
  return {results, ...(refused ? {jobLimit: {limit: await jobLimit(env, account), refused}} : {})};
}

// `after` pages through ONE read: a row written again keeps its place, so a run reads from the start each time.
async function memory(store, codec, storage, asked, now) {
  const {after, save, ops} = asked;
  const rows = (sql, ...args) => storage.sql.exec(sql, ...args).toArray();
  if (save === undefined) {
    const from = Math.max(0, Math.floor(after) || 0), held = rows('SELECT rowid AS n, tbl, id, data FROM memory WHERE rowid > ? ORDER BY rowid LIMIT ?', from, PAGE_MAX + 1), page = held.slice(0, PAGE_MAX);
    const out = await Promise.all(page.map(async row => ({table: row.tbl, ...await decode(codec, row.data, `${row.tbl}/${row.id}`)})));
    return json(200, {ok: true, moved: true, rows: out, ...(held.length > page.length ? {next: page.at(-1).n} : {})});
  }
  if (!ops.every(rowOk)) return json(400, {ok: false, error: 'bad body'});
  const full = list => databaseFull(storage) && list.some(op => !op.delete);
  if (full(ops)) return json(507, {ok: false, error: 'full'});
  const staged = await stage(store, codec, 'memory', asked, now);
  if (staged.missing) return json(409, {ok: false, error: 'parts missing'});
  if (staged.applied) return json(200, {ok: true, moved: true, applied: 'already'});
  if (!staged.done) return json(200, {ok: true, moved: true});
  if (full(staged.all)) return json(507, {ok: false, error: 'full'});
  const ready = await Promise.all(staged.all.map(async op => { const id = await idOf(codec, op); return {op, id, sealed: op.delete ? null : await codec.seal(encode({kind: op.kind, key: op.key, data: op.data}), `${op.table}/${id}`)}; }));
  await staged.done({}, () => {
    for (const {op, id, sealed} of ready) {
      if (op.delete) rows('DELETE FROM memory WHERE tbl = ? AND id = ?', op.table, id);
      else rows('INSERT INTO memory (tbl, id, data) VALUES (?, ?, ?) ON CONFLICT (tbl, id) DO UPDATE SET data = excluded.data', op.table, id, sealed);
    }
  });
  return json(200, {ok: true, moved: true});
}

/** One request of a run. `open()` -> {store, codec} (makes the account's key). `asked`: {memory?, after?, save?, ops, commit?, since}. */
export async function running(env, storage, account, open, asked, now) {
  const where = moveOf(storage).state, writes = asked.save !== undefined || asked.ops.length > 0;
  if (where !== 'moved') {
    if (writes) return where === 'moving' ? json(503, {ok: false, error: 'moving'}) : json(409, {ok: false, error: 'not here'});
    return json(200, {ok: true, ...(where === 'moving' ? {moving: true} : {}), ...(asked.memory ? {rows: []} : {results: [], changes: [], rev: 0, more: false})});
  }
  if (asked.save !== undefined && !SAVE.test(asked.save)) return json(400, {ok: false, error: 'bad body'});
  const {store, codec} = await open();
  if (asked.memory) return memory(store, codec, storage, asked, now);
  const head = {ok: true, moved: true, store: store.storeId()};
  if (asked.save === undefined) return json(200, {...head, ...await said(env, account, await apply(store, env, storage, account, asked.ops)), ...await store.changes(asked.since, 100)});
  const staged = await stage(store, codec, 'records', asked, now);
  if (staged.missing) return json(409, {ok: false, error: 'parts missing'});
  if (staged.applied) return json(200, {...head, applied: 'already', ...staged.applied});
  if (!staged.done) return json(200, head);
  const results = await apply(store, env, storage, account, staged.all);
  // 'busy' is a write that did not happen: the parts stay and the run commits again (an op already applied is known by its opId).
  if (results.some(result => result.status === 'busy')) return json(503, {ok: false, error: 'later'});
  const answer = await said(env, account, results);
  await staged.done(answer);
  return json(200, {...head, ...answer});
}
