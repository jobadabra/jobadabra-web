// The keys of one account: a random key per purpose, kept only wrapped by a Worker secret, as one small object in the STORE_KEYS bucket.
// Why R2 (spec docs/superpowers/specs/2026-12-30-server-store-design.md, "Keys"): a Durable Object and D1 can be rewound 30 days, so a key deleted there could come back; R2 has no versions.
// Invariants: a key never leaves this process unwrapped; one account and purpose has one key (the first write wins); once destroyed, everything sealed with it stays closed for good.
// Guard: test/unit/shared/store/keys.test.js.
export const PURPOSES = ['data', 'vault'];
const KEK_VERSION = 1;
const utf8 = text => new TextEncoder().encode(text);
export const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

/** The folder an account's objects stand under, in both buckets; it needs no key, so deletion can find them after the key is gone. */
export const folderOf = async account => hex(await crypto.subtle.digest('SHA-256', utf8(`account:${account}`)));

const derive = async (secret, info, algorithm, uses) => crypto.subtle.deriveKey({name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(info)},
  await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']), algorithm, false, uses);
const AES = {name: 'AES-GCM', length: 256};

/** AES-GCM with a fresh IV: [version][12 byte IV][sealed]. `context` is bound in, so sealed bytes moved elsewhere do not open. */
export async function sealWith(key, bytes, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: utf8(context)}, key, bytes));
  const out = new Uint8Array(13 + sealed.length);
  out[0] = KEK_VERSION; out.set(iv, 1); out.set(sealed, 13);
  return out;
}
/** The reverse of sealWith. Throws on another key, another context, another version or changed bytes. */
export async function openWith(key, sealed, context) {
  if (sealed[0] !== KEK_VERSION) throw new Error('sealed in a format this code does not know');
  return new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: sealed.slice(1, 13), additionalData: utf8(context)}, key, sealed.slice(13)));
}

async function wrapper(kek) {
  if (typeof kek !== 'string' || kek.length < 32) throw new Error('the wrapping secret is not set (32 characters or more)');
  return derive(utf8(kek), 'store-wrap', AES, ['encrypt', 'decrypt']);
}
const nameOf = async (account, purpose) => {
  if (!account || !PURPOSES.includes(purpose)) throw new Error('whose key, and for what?');
  return `${await folderOf(account)}/${purpose}`;
};

/** The account's key for a purpose as bytes, or null when there is none. Throws when the store cannot answer or the secret is not the one that wrapped it. */
export async function loadKey(env, account, purpose, kek) {
  const object = await env.STORE_KEYS.get(await nameOf(account, purpose));
  return object ? openWith(await wrapper(kek), new Uint8Array(await object.arrayBuffer()), `${account}|${purpose}`) : null;
}

/** The account's key for a purpose, made if there is none. Two at once get the same one. None is made (so nothing is written) until the owner has confirmed the KEKs are saved. */
export async function createKey(env, account, purpose, kek) {
  const held = await loadKey(env, account, purpose, kek);
  if (held) return held;
  // A KEK that lives only in the Worker cannot be read back: losing it would make everything under it unreadable for good.
  if (env.STORE_SECRETS_SAVED !== 'yes') throw new Error('the owner has not confirmed that the store secrets are saved');
  const key = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await sealWith(await wrapper(kek), key, `${account}|${purpose}`);
  // Written only if nothing is there: a second writer's put answers null and takes the first one's key.
  const written = await env.STORE_KEYS.put(await nameOf(account, purpose), wrapped, {onlyIf: new Headers({'If-None-Match': '*'})});
  return written ? key : loadKey(env, account, purpose, kek);
}

/** Destroys one key; no secret is needed. Throws when it is still there. */
export async function destroyKey(env, account, purpose) {
  const name = await nameOf(account, purpose);
  await env.STORE_KEYS.delete(name);
  if (await env.STORE_KEYS.head(name)) throw new Error('a key could not be deleted');
}

/** Destroys every key of an account. Throws when one is still there, so nobody is told "deleted" too early. */
export async function destroyKeys(env, account) {
  for (const purpose of PURPOSES) await destroyKey(env, account, purpose);
}

/** What AccountStore and the files need, from an account's data key: seal, open and a keyed hash for lookups. */
export async function codecFrom(key) {
  if (key?.byteLength !== 32) throw new Error('no data key for this account');
  const seal = await derive(key, 'store-seal', AES, ['encrypt', 'decrypt']);
  const mac = await derive(key, 'store-lookup', {name: 'HMAC', hash: 'SHA-256', length: 256}, ['sign']);
  return {
    seal: (bytes, context) => sealWith(seal, bytes, context),
    open: (sealed, context) => openWith(seal, sealed, context),
    hash: async value => hex(await crypto.subtle.sign('HMAC', mac, utf8(value))),
  };
}

/** The codec of one account's copy, or null when it has no data key. `create`: make the data key. */
export async function codecOf(env, account, {create = false} = {}) {
  const key = await (create ? createKey : loadKey)(env, account, 'data', env.STORE_KEK);
  return key ? codecFrom(key) : null;
}
