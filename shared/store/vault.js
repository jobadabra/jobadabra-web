// The vault: the Gmail connection, the Notion token and the person's own AI key, sealed with a key of their own (wrapped by VAULT_KEK) in the account's database.
// Invariants: only this file reads VAULT_KEK; a secret goes to server code that uses it and never into an answer, a log, the change log or a download; anyone else learns
// only which are connected and since when. It runs in the same Worker as every route, so this is a rule kept by code, not a wall (spec "The vault").
// Guard: test/guards/store-vault.test.js (nothing outside imports this yet; add a caller to that list only when it cannot answer a secret), test/unit/shared/store/vault.test.js.
import {codecFrom, createKey, destroyKey, loadKey} from './keys.js';

export const SECRETS = ['gmail', 'notion', 'ai'];
const known = name => { if (!SECRETS.includes(name)) throw new Error(`no such secret: ${SECRETS.join(', ')}`); return name; };
const context = (account, name) => `${account}|vault/${name}`;

/** Keeps one secret (a plain object), replacing the one before. `store` is the account's AccountStore. */
export async function keepSecret(env, account, store, name, value) {
  // No key means whatever is left in the table was sealed with a destroyed one (a start-over that stopped half way): it goes, or it would read as connected.
  // Accepted: two first-time calls at once (gmail and ai) can drop each other's row; the person connects the lost one again. createKey itself is race-safe.
  if (!(await loadKey(env, account, 'vault', env.VAULT_KEK))) await store.vaultDrop();
  const codec = await codecFrom(await createKey(env, account, 'vault', env.VAULT_KEK));
  await store.vaultPut(known(name), await codec.seal(new TextEncoder().encode(JSON.stringify(value)), context(account, name)));
}

/** FOR SERVER CODE THAT USES IT, never for an answer. -> the secret, or null when not connected. */
export async function secretFor(env, account, store, name) {
  const sealed = await store.vaultSealed(known(name));
  if (!sealed) return null;
  const key = await loadKey(env, account, 'vault', env.VAULT_KEK);
  if (!key) return null;   // the key was destroyed: what is left cannot be opened
  return JSON.parse(new TextDecoder().decode(await (await codecFrom(key)).open(sealed, context(account, name))));
}

/** What a route may say: [{name, since}]. */
export const connections = store => store.vaultNames();

export async function forgetSecret(store, name) { await store.vaultDrop(known(name)); }

/** No recovery code and no phone: every secret is destroyed (the key first) and the person connects again. */
export async function startOver(env, account, store) {
  await destroyKey(env, account, 'vault');
  await store.vaultDrop();
}
