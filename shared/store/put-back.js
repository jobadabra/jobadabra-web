// Puts one account's database back to an earlier moment (Cloudflare keeps 30 days of it: getBookmarkForTime). For the owner, when something destroyed a person's data.
// What must not go back is noted first and written over the restored database: which jobs were sent or are being sent (never send twice), the phones allowed now (a removed
// one stays removed), the computers allowed to write (the same), the saved keys, where the data lives, and the change number (it only goes on). The store gets a new id, so computers drop what they cached and read again.
// Not brought back: files deleted since (the bucket keeps no versions), so a restored record can name a file that is gone.
// Invariants: the note is written before the restore is asked for and is taken back if asking fails; it is applied before the object answers anything else (object.js).
// Guard: test/unit/api/store-put-back.test.js.
import {folderOf} from './keys.js';
import {moveOf} from './move.js';
import {migrate} from './schema.js';

const DAYS = 30;
const CARRIED = ['sends', 'phones', 'trusted', 'vault'];
const noteOf = async account => `${await folderOf(account)}/put-back`;   // under the account's files, so erasing the account removes it
const rows = (storage, sql, ...values) => storage.sql.exec(sql, ...values).toArray();
const packed = (key, value) => (value instanceof ArrayBuffer || value instanceof Uint8Array ? {bytes: btoa(String.fromCharCode(...new Uint8Array(value)))} : value);
const unpacked = (key, value) => (value && typeof value.bytes === 'string' ? Uint8Array.from(atob(value.bytes), c => c.charCodeAt(0)) : value);

/** `to`: {at: ISO time} or {undo: the bookmark an earlier put-back answered with}. Takes effect at the object's next start. -> {ok: true, undo} | {ok: false, why}. */
export async function putBack(env, storage, account, {at, undo}, now) {
  migrate(storage);
  const move = moveOf(storage);
  if (move.state === 'moving') return {ok: false, why: 'moving'};
  let bookmark = undo;
  if (!bookmark) {
    const time = Date.parse(at);
    if (!(time < now.getTime() && time > now.getTime() - DAYS * 86400000)) return {ok: false, why: 'time'};
    // Before the move's end the database was empty or half filled.
    if (move.state === 'moved' && time < Date.parse(move.since)) return {ok: false, why: 'before the move'};
    bookmark = await storage.getBookmarkForTime(time);
  }
  const note = {move, rev: rows(storage, "SELECT value FROM meta WHERE name = 'rev'")[0].value, tables: Object.fromEntries(CARRIED.map(table => [table, rows(storage, `SELECT * FROM ${table}`)]))};
  const name = await noteOf(account);
  await env.STORE_FILES.put(name, new TextEncoder().encode(JSON.stringify(note, packed)));
  try {
    return {ok: true, undo: await storage.onNextSessionRestoreBookmark(bookmark)};
  } catch (error) {
    await env.STORE_FILES.delete(name);
    throw error;
  }
}

/** Writes the noted part over a database that was just restored; nothing to do without a note. */
export async function finishPutBack(env, storage, account) {
  const name = await noteOf(account), held = await env.STORE_FILES.get(name);
  if (!held) return;
  const note = JSON.parse(new TextDecoder().decode(await held.arrayBuffer()), unpacked);
  migrate(storage);   // the restored database can be older than this code
  storage.transactionSync(() => {
    for (const table of CARRIED) {
      storage.sql.exec(`DELETE FROM ${table}`);
      for (const row of note.tables[table]) {
        const columns = Object.keys(row);
        storage.sql.exec(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...columns.map(column => row[column]));
      }
    }
    storage.sql.exec("UPDATE meta SET value = MAX(value, ?) WHERE name = 'rev'", note.rev);
    storage.sql.exec("INSERT INTO meta (name, value) VALUES ('move', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value", JSON.stringify(note.move));
    storage.sql.exec("DELETE FROM meta WHERE name = 'store'");
  });
  await env.STORE_FILES.delete(name);
}
