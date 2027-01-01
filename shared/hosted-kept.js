// The profile another computer replaced (api/hosted-state.js config): installed apps send theirs without asking what is stored, so our side keeps the earlier one for a while.
// Invariants: kept as the very bytes stored (same key, never opened or logged here); one per account, and never pushed out while it lasts, so a second replace cannot bury the real one with an empty one;
// past `until` it is handed to nobody and the sweep deletes it; wipe() deletes it with everything else. Its own prefix, so no other sweep of hosted/ sees it. Guard: test/unit/api/hosted-kept.test.js.
import {keyOf, open} from './hosted-storage.js';

export const KEPT_DAYS = 14;
const PREFIX = 'hosted-kept/';
const keptKey = account => `${PREFIX}${account}/config.json`;
const lasts = (object, now) => Date.parse(object?.customMetadata?.until) > now.getTime();

/** Before computer `install` writes its profile: the stored one is set aside when another computer wrote it, or nobody noted which. Throws when it could not be, and then nothing must be written. */
export async function keepPrevious(env, account, install, now = new Date()) {
  const stored = await env.HOSTED_STATE.get(keyOf(account, 'config.json'));
  if (!stored || stored.customMetadata?.by === install) return;
  // Looked for after the stored one was read: a replace sets aside before it writes, so a copy that is already the newer one is never put here over the older.
  if (lasts(await env.HOSTED_STATE.head(keptKey(account)), now)) return;
  await env.HOSTED_STATE.put(keptKey(account), await stored.arrayBuffer(), {customMetadata: {until: new Date(now.getTime() + KEPT_DAYS * 86400000).toISOString()}});
}

/** The kept profile, read and decrypted, with when it goes: {config, until}, or null when there is none or its time is over. */
export async function readKept(env, account, now = new Date()) {
  const object = await env.HOSTED_STATE.get(keptKey(account));
  if (!object || !lasts(object, now)) return null;
  return {until: object.customMetadata.until, config: JSON.parse(new TextDecoder().decode(await open(env, account, new Uint8Array(await object.arrayBuffer()))))};
}

/** -> 1 when there was one. Throws when the bucket refused, so nobody is told "deleted" too early. */
export async function dropKept(env, account) {
  const key = keptKey(account), there = await env.HOSTED_STATE?.head?.(key);
  await env.HOSTED_STATE?.delete?.(key);
  return there ? 1 : 0;
}

/** Every 5 minutes (workers/www): kept profiles whose time is over are deleted. -> how many. */
export async function sweepKept(env, now = new Date()) {
  if (!env.HOSTED_STATE?.list) return 0;
  let cursor, removed = 0;
  do {
    const page = await env.HOSTED_STATE.list({prefix: PREFIX, include: ['customMetadata'], ...(cursor ? {cursor} : {})});
    for (const object of page.objects) if (!lasts(object, now)) { await env.HOSTED_STATE.delete(object.key); removed += 1; }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return removed;
}
