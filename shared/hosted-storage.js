// Shared encrypted storage for the hosted config, state routes and digest.
/** The existing per-account R2 object key. */
export const keyOf = (account, name) => `hosted/${account}/${name}`;

// secret: the Worker secret the key derives from (Hosted Always on: HOSTED_KEK; Ready to send has its own, READY_KEK, so the two never share a key).
async function aesKey(env, account, secret = 'HOSTED_KEK') {
  if (!env[secret]) throw new Error(`${secret} is not set`);
  const mac = await crypto.subtle.importKey('raw', new TextEncoder().encode(env[secret]), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const raw = await crypto.subtle.sign('HMAC', mac, new TextEncoder().encode(`hosted-state:${account}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** Encrypt bytes with the account-specific key and a fresh IV; Ready uses its own secret. */
export async function seal(env, account, bytes, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await aesKey(env, account, secret), bytes));
  const joined = new Uint8Array(12 + out.length); joined.set(iv); joined.set(out, 12);
  return joined;
}
/** Decrypt an account object; reject wrong accounts, secrets or corrupted data. */
export async function open(env, account, bytes, secret) {
  return new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes.subarray(0, 12)}, await aesKey(env, account, secret), bytes.subarray(12)));   // views, not copies: a saved search may be 50 MB
}
/** Read and decrypt an account object, or return null when it has not been stored. */
export async function read(env, account, name) {
  const object = await env.HOSTED_STATE.get(keyOf(account, name));
  return object ? open(env, account, new Uint8Array(await object.arrayBuffer())) : null;
}
/** The person's Telegram bot for the link to a kept-open form (shared/phone-telegram.js); named here because every way out deletes it: Always on off (shared/hosted.js) and "Delete everything" (api/hosted-state.js, api/ready-erase.js). */
export const PHONE_TELEGRAM = 'phone-telegram.json';
/** Delete one account object, there or not. -> 1 when there was one. Throws when the store refused, so nobody is told "deleted" too early. */
export async function drop(env, account, name) {
  const key = keyOf(account, name), there = await env.HOSTED_STATE?.head?.(key);
  await env.HOSTED_STATE?.delete?.(key);
  return there ? 1 : 0;
}
/** Encrypt and store account bytes using the existing hosted key format. `meta`: notes beside the object, never personal data. */
export const write = async (env, account, name, bytes, meta) => env.HOSTED_STATE.put(keyOf(account, name), await seal(env, account, bytes), ...(meta ? [{customMetadata: meta}] : []));
