// The account's files (CV, letters, proof of a sent application) in the STORE_FILES bucket, each sealed with the account's data key.
// Invariants: the object's name says nothing (folder hash and a random id), the file's own name stays in the database; a file opens only for the account and name it was sealed for.
// Guard: test/unit/shared/store/keys.test.js.
import {folderOf} from './keys.js';

export const FILE_MAX = 10 * 1024 * 1024;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const nameOf = async (account, id) => {
  if (!ID.test(String(id))) throw new Error('no such file id');
  return `${await folderOf(account)}/${id}`;
};

/** Seals and keeps one file. -> its id. `id` is given only to replace a file that has one fixed name (the engine's state). */
export async function putFile(env, account, codec, bytes, id = crypto.randomUUID()) {
  if (bytes.byteLength > FILE_MAX) throw new Error(`a file is at most ${FILE_MAX} bytes`);
  const name = await nameOf(account, id);
  await env.STORE_FILES.put(name, await codec.seal(bytes, `${account}|${name}`));
  return id;
}

/** The file's bytes, or null when there is none. */
export async function getFile(env, account, codec, id) {
  const name = await nameOf(account, id), object = await env.STORE_FILES.get(name);
  return object ? codec.open(new Uint8Array(await object.arrayBuffer()), `${account}|${name}`) : null;
}

export async function dropFile(env, account, id) { await env.STORE_FILES.delete(await nameOf(account, id)); }

/** Deletes every file of the account, page by page; needs no key. -> how many. */
export async function dropFiles(env, account) {
  const prefix = `${await folderOf(account)}/`;
  let gone = 0;
  for (;;) {
    // Always from the start: deleting shifts a cursor's place, and a page missed would leave files behind.
    const page = await env.STORE_FILES.list({prefix});
    if (!page.objects.length) return gone;
    for (const object of page.objects) { await env.STORE_FILES.delete(object.key); gone++; }
  }
}
