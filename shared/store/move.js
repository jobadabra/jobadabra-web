// Where an account's data lives, and moving it (agreed with the app's side, 1 Jan 2027: ONE-DATABASE contract "Moving an account").
// One state per account, kept in the account's own database: 'mac' (not moved), 'moving', 'moved'. `to` says which way a move goes: 'server' fills the database, 'mac' reads it back.
// Invariants: begin to 'server' empties and marks in one turn of the object, and a repeat with the same id empties nothing; commit changes nothing unless the caller counted what the database holds;
// commit and drop are the beginning device's, except a drop `lost` once it is signed out or after LOST_MS without a word from it; a move to 'mac' is never taken over by time. Guard: test/unit/api/store-move.test.js.
import {dropFiles} from './files.js';
import {jobLimit} from './limits.js';
import {migrate} from './schema.js';

export const LOST_MS = 7 * 86400000;
/** The tables a commit counts, live rows each. */
export const COUNTED = ['applications', 'sections', 'matches', 'events', 'interviews', 'insights', 'employers', 'agent_runs', 'cron_runs', 'texts', 'files'];
const json = (status, body) => Response.json(body, {status});
const MOVE_ID = /^[\w-]{8,64}$/;

const rows = (storage, sql, ...args) => storage.sql.exec(sql, ...args).toArray();
/** -> {state, moveId?, to?, by?, since?, seen?, done?} */
export function moveOf(storage) {
  if (!rows(storage, "SELECT 1 AS x FROM sqlite_master WHERE name = 'meta'").length) return {state: 'mac'};
  const held = rows(storage, "SELECT value FROM meta WHERE name = 'move'")[0];
  return held ? JSON.parse(held.value) : {state: 'mac'};
}
const keep = (storage, move) => storage.sql.exec("INSERT INTO meta (name, value) VALUES ('move', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value", JSON.stringify(move));

/**
 * What a sync or file call may do now. `device`: the signed-in device, or undefined for a computer without a token (the older copy). `given`: the move id the call carries.
 * -> null (go on), or a refusal: 503 moving · 409 'not here' (a device, and the data is not here) · 409 'moved' (the older copy, once the account has moved) · 409 'move over' (a device still carrying a finished move's id).
 */
export function gate(storage, {device, given}, now) {
  const move = moveOf(storage);
  if (move.state === 'moving') {
    if (!device || device !== move.by || given !== move.moveId) return json(503, {ok: false, error: 'moving'});
    keep(storage, {...move, seen: now.getTime()});
    return null;
  }
  // Why (2 Jan 2027): an engine its app left running still carries its move's id after the move is done, and sent the person's texts as empty. Nothing else carries an id then.
  if (device) return move.state !== 'moved' ? json(409, {ok: false, error: 'not here'}) : given ? json(409, {ok: false, error: 'move over'}) : null;
  return move.state === 'moved' ? json(409, {ok: false, error: 'moved'}) : null;
}

const counts = (storage, tables) => Object.fromEntries(tables.map(table => [table, rows(storage, `SELECT COUNT(*) AS n FROM ${table} WHERE deleted = 0`)[0].n]));

// Everything goes but what must outlive a move: which jobs were sent or are being sent (`sends`: never send twice), the phones a computer allowed, and the store's own counters and move (`meta`).
// Why (#955 review): those tables are never touched and the rows go in one transaction, so no failure can lose them (the files go before it; `emptying` covers that). A new store id, so an old cache is told "store changed"; revs only go on.
const KEPT = ['sends', 'phones', 'meta', 'schema_migrations'];
async function empty(env, storage, account) {
  migrate(storage);
  await dropFiles(env, account);
  const tables = rows(storage, "SELECT name FROM sqlite_master WHERE type = 'table'").map(row => row.name).filter(name => !KEPT.includes(name) && !/^(sqlite|_cf)_/.test(name));
  storage.transactionSync(() => {
    for (const table of tables) storage.sql.exec(`DELETE FROM ${table}`);
    storage.sql.exec("DELETE FROM meta WHERE name = 'store'");
  });
}

const answer = (storage, store, jobs, extra = {}) => {
  const move = moveOf(storage);
  return json(200, {ok: true, state: move.state, store: store(), ...(jobs === null ? {} : {jobLimit: jobs}), since: move.since ?? null, ...(move.state === 'moving' ? {moveId: move.moveId, to: move.to} : move.done ? {moveId: move.done} : {}), ...extra});
};
const no = (why, extra = {}) => json(409, {ok: false, error: 'refused', why, ...extra});

/** POST /api/store/move {do: 'state'|'begin'|'commit'|'drop', moveId, to?, counts?, lost?, expect?, signedIn?}; `signedIn` (the account's device ids, for a drop) is set by the API from the database, never by the caller. `store()` -> the database's id now.
 *  Every answer says the account's `jobLimit`; a begin that says it brings more jobs (`expect.matches`) is refused before anything is touched (owner, 1 Jan 2027: never stop half way). */
export async function moving(env, storage, account, {do: what, moveId, to = 'server', counts: told, lost, expect, signedIn}, device, store, now) {
  migrate(storage);
  const jobs = await jobLimit(env, account);
  if (what === 'state') return answer(storage, store, jobs);
  if (!['begin', 'commit', 'drop'].includes(what) || !MOVE_ID.test(moveId ?? '') || !['server', 'mac'].includes(to)) return json(400, {ok: false, error: 'bad body'});
  const move = moveOf(storage), at = now.getTime(), mine = move.state === 'moving' && move.moveId === moveId && move.by === device;

  if (what === 'begin') {
    if (to === 'server' && move.state !== 'moving' && jobs === null) return json(503, {ok: false, error: 'later'});
    if (to === 'server' && move.state !== 'moving' && expect?.matches > jobs) return no('job limit', {jobLimit: jobs, have: expect.matches});
    if (move.state === 'moving') {
      if (mine && move.to === to) {
        if (move.emptying) await empty(env, storage, account);   // the wipe of the first try did not finish
        keep(storage, {...move, emptying: undefined, seen: at});
        return answer(storage, store, jobs);
      }
      // Only the half that fills the database is taken over: it is a copy, its source whole. A move back may already have switched on the computer.
      if (!(move.to === 'server' && to === 'server' && move.moveId !== moveId && at - move.seen >= LOST_MS)) return no('other');
    } else {
      if (move.done === moveId) return no('done');
      if (to === 'server' && move.state === 'moved') return no('moved');
      if (to === 'mac' && move.state !== 'moved') return no('not moved');
    }
    const begun = {state: 'moving', moveId, to, by: device, since: now.toISOString(), seen: at, done: move.done};
    if (to === 'server') {
      // Why (#955 review): marked before the wipe, so one that fails halfway leaves a move to finish or drop, never an account that looks whole.
      keep(storage, {...begun, emptying: true});
      await empty(env, storage, account);
    }
    keep(storage, begun);   // written again after the wipe: the mark was set before it (emptying) and is kept through it (KEPT)
    return answer(storage, store, jobs);
  }

  if (move.state !== 'moving') {
    if (what === 'commit') return move.done === moveId ? answer(storage, store, jobs) : no('other');   // said again, its answer having been lost
    return move.done === moveId ? no('done') : answer(storage, store, jobs);
  }
  if (what === 'commit') {
    if (!mine) return no('other');
    if (!told || COUNTED.some(table => !Number.isInteger(told[table]))) return json(400, {ok: false, error: 'bad body'});
    // `answers` is counted when the caller says a number or the database holds some: a computer from before the table sends none and says none, and must still finish its move.
    const asked = Number.isInteger(told.answers) || counts(storage, ['answers']).answers ? [...COUNTED, 'answers'] : COUNTED, have = counts(storage, asked);
    if (asked.some(table => have[table] !== told[table])) return no('counts', {have});
    keep(storage, {state: move.to === 'server' ? 'moved' : 'mac', since: now.toISOString(), done: moveId});
    return answer(storage, store, jobs);
  }
  const gone = Array.isArray(signedIn) && !signedIn.includes(move.by);
  if (move.moveId !== moveId || (!mine && !(lost === true && (gone || at - move.seen >= LOST_MS)))) return no('other');
  if (move.to === 'server') await empty(env, storage, account);
  keep(storage, {state: move.to === 'server' ? 'mac' : 'moved', since: now.toISOString(), done: move.done});
  return answer(storage, store, jobs);
}
