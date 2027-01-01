// The kept filled forms (fill/<code>.jpg, .json with its suggestions, .answers.json) and when they go: with their job, with the yes to preparing, with a move back (owner, 2 Jan 2027). Deleting all the
// account's data takes them too (move.js, erase.js). Guard: test/unit/api/fill-job.test.js.
import {removeFile} from './account-files.js';
import {byCode} from './job-source.js';

const CODE = /^fill\/([0-9a-f]+)\./;

/** Removes every kept form, or with `gone` only those whose job no record names any more. */
export async function dropFills(env, account, store, {gone = false} = {}) {
  const named = new Map();   // code -> whether the job is still there
  for (const row of await store.list('files')) {
    const code = CODE.exec(row.data.name)?.[1];
    if (!code) continue;
    if (gone && !named.has(code)) named.set(code, (await byCode(env, account, store, code)).error !== 'no such job');   // two jobs sharing it: kept
    if (!gone || !named.get(code)) await removeFile(env, account, store, row.id, {writer: 'server'});
  }
}
