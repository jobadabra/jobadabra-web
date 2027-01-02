// A file of the account (CV, letter, proof of a sent application): its sealed object (files.js) and its record in the `files` table, kept together.
// Invariants: only here is a `files` record written (a sync op on that table is refused), so no record points at another's object and no delete leaves one behind;
// the new object is written before the record names it, and the old one goes after; a delete drops the object first, so a failure can be run again.
// A file is kept as given: it is not screened for sensitive details. Guard: test/unit/api/store-file.test.js.
import {BadRecord} from './account-store.js';
import {dropFile, getFile, putFile} from './files.js';
import {LIMITS} from './limits.js';

const NAME_MAX = 200;

// The sizes already read out of the sealed records, for as long as the account's object stays in memory; nothing of it is stored.
// Why (2 Jan 2027): every upload opened every file's record to count the files and their bytes. A size is kept under the store's id and the record's rev, so one
// written again, deleted, or of a store begun anew is never counted from here.
const seen = new WeakMap();

/** {id, rev, size} of every live file, opening only the records not opened before. */
async function sizes(store) {
  const storeId = store.storeId(), before = seen.get(store.storage), now = new Map();
  const rows = store.rows('SELECT * FROM files WHERE deleted = 0');
  const found = await Promise.all(rows.map(async row => {
    const key = `${storeId}/${row.id}@${row.rev}`, size = before?.get(key) ?? (await store.unseal('files', row)).size;
    now.set(key, size);
    return {id: row.id, size};
  }));
  seen.set(store.storage, now);
  return found;
}

/**
 * Keeps a file under (application, name); the same pair replaces it. `base`: the rev the writer last saw (0 = there was none); when the file there is another, nothing is written.
 * -> {id, rev, size} | {moved: rev} (0: it is gone) | {full: true} over the account's limit (limits.js). Throws BadRecord on a bad name.
 */
export async function keepFile(env, account, codec, store, {app = '', name, bytes, base}, {writer}) {
  if (typeof name !== 'string' || !name || name.length > NAME_MAX || typeof app !== 'string') throw new BadRecord('a file needs a name');
  // sha256 of the bytes as given: it arrives in the changes, so a move can compare every file without fetching it.
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  const data = {app_id: app, name, size: bytes.byteLength, sha256};
  const {id} = await store.place('files', {data});
  const held = await store.get('files', id), before = held?.data.blob;
  if (base !== undefined && base !== (held?.rev ?? 0)) return {moved: held?.rev ?? 0};
  const others = (await sizes(store)).filter(one => one.id !== id);
  if (others.length >= LIMITS.files || others.reduce((sum, one) => sum + one.size, bytes.byteLength) > LIMITS.fileBytes) return {full: true};
  const blob = await putFile(env, account, codec, bytes);
  let done;
  try { done = await store.put('files', {data: {...data, blob}}, {writer}); } catch (error) { await dropFile(env, account, blob); throw error; }
  if (before) await dropFile(env, account, before).catch(error => console.error(`an old file object stayed: ${error.message}`));   // erasing the account takes it
  return {id: done.id, rev: done.rev, size: data.size};
}

/** The file's bytes, or null when there is none. */
export async function readFile(env, account, codec, store, id) {
  const held = await store.get('files', String(id));
  return held ? getFile(env, account, codec, held.data.blob) : null;
}

/** Removes a file. -> {rev} | {moved: rev} when `base` is not the rev there | null when there is none. */
export async function removeFile(env, account, store, id, {writer, base}) {
  const held = await store.get('files', String(id));
  if (!held) return null;
  if (base !== undefined && base !== held.rev) return {moved: held.rev};
  await dropFile(env, account, held.data.blob);
  return {rev: (await store.remove('files', held.id, {writer})).rev};
}
