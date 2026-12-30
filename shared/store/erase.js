// Deletes one account's store, in the one order that is safe (spec "Keys"): the keys first, so from then on no older copy of the database or of a file can be read; then the database; then the files.
// Invariants: a step that fails throws, and nobody is told "deleted"; running it again finishes it. The record of jobs already applied to (D1, not this store) is not touched.
// Guard: test/unit/shared/store/keys.test.js.
import {destroyKeys} from './keys.js';
import {dropFiles} from './files.js';

/** `destroy` empties the account's database (AccountStore.destroy, which needs no key). -> {files}. */
export async function eraseStore(env, account, destroy) {
  await destroyKeys(env, account);
  await destroy();
  return {files: await dropFiles(env, account)};
}
