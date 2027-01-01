// Which computer the stored profile belongs to, and that a person deleted it. Installed apps send their profile at start without asking what we hold, so the site has to know both.
// Invariants:
// - The copy belongs to the computer that last turned Always on on (a PUT schedule with the e-mail), or took it with a restore. Another computer takes it without asking only when the owner was not
//   heard from for OWNER_SILENT_DAYS, so a lost computer never freezes it. An app that sends `replace` takes it from a heard-from computer only with `replace: true`.
// - After "delete", nothing is stored again until a real turn-on. The marker holds the account and the date, nothing of the profile, and stays until then.
// Both are notes beside empty objects in HOSTED_STATE. Guard: test/unit/api/hosted-owner.test.js.
import {keyOf} from './hosted-storage.js';

export const OWNER_SILENT_DAYS = 14;
const SINCE = 'hosted-owner-since';
const DAY = 86400000;
const ownerKey = account => `hosted-owner/${account}`, deletedKey = account => `hosted-deleted/${account}`;
const note = async (env, key) => (await env.HOSTED_STATE?.head?.(key))?.customMetadata || null;
const keep = (env, key, said) => env.HOSTED_STATE?.put?.(key, new Uint8Array(0), {customMetadata: said});

export const markDeleted = (env, account, now = new Date()) => keep(env, deletedKey(account), {at: now.toISOString()});
export const wasDeleted = async (env, account) => Boolean(await env.HOSTED_STATE?.head?.(deletedKey(account)));
export const liftDeleted = (env, account) => env.HOSTED_STATE?.delete?.(deletedKey(account));
export const forgetOwner = (env, account) => env.HOSTED_STATE?.delete?.(ownerKey(account));

// This computer spoke to us. Written at most hourly.
export async function seen(env, install, now = new Date()) {
  await env.STATS.prepare('UPDATE pro_devices SET last_seen = ? WHERE install = ? AND (last_seen IS NULL OR last_seen < ?)')
    .bind(now.toISOString(), install, new Date(now.getTime() - DAY / 24).toISOString()).run();
}

/** The computer the copy belongs to -> {install, since}, or null when nobody can say. Stored before this note existed: the schedule's computer, else the one that wrote the profile. */
export async function ownerOf(env, account) {
  const noted = await note(env, ownerKey(account));
  if (noted?.install) return {install: noted.install, since: noted.since || ''};
  const row = await env.STATS.prepare('SELECT install FROM hosted_schedules WHERE account = ?').bind(account).first();
  const install = row?.install || (await note(env, keyOf(account, 'config.json')))?.by;
  return install ? {install, since: ''} : null;
}

// Why (1 Jan 2027): until this shipped `last_seen` was written only when a computer joined, so silence counts from the first time it is asked about here at the earliest.
async function countedFrom(env, now) {
  const noted = await note(env, SINCE);
  if (noted?.at) return Date.parse(noted.at);
  await keep(env, SINCE, {at: now.toISOString()});
  return now.getTime();
}

// An owner from before the note has no turn-on time: only a restore from about when this rule began counts, never an old one. An hour back: the restore's first push is what may begin it.
const sinceRule = async (env, now) => new Date(await countedFrom(env, now) - DAY / 24).toISOString();

async function heardFrom(env, account, install, now) {
  const row = await env.STATS.prepare('SELECT last_seen FROM pro_devices WHERE install = ? AND account = ?').bind(install, account).first();
  if (!row) return false;   // taken off the account
  return now.getTime() - Math.max(Date.parse(row.last_seen) || 0, await countedFrom(env, now)) < OWNER_SILENT_DAYS * DAY;
}

// A restore's hand-over (api/hosted-restore.js) after the owner's turn-on: that computer is the one now, and its first word is an hours push without the e-mail.
async function restored(env, account, install, since) {
  const row = await env.STATS.prepare('SELECT 1 AS yes FROM hosted_restores WHERE account = ? AND install = ? AND taken_at > ?').bind(account, install, since).first()
    .catch(error => { if (/no such table/i.test(error.message)) return null; throw error; });
  return Boolean(row);
}

/** Computer `install` writes. `turnOn`: a person switched Always on on there. `aware`: its app sends `replace`. -> true when the copy is its own from now, false when another computer keeps it. */
export async function claim(env, account, install, {turnOn = false, aware = false, replace = false} = {}, now = new Date()) {
  if (!env.HOSTED_STATE) return true;   // nowhere to hold a copy, so nothing to belong to
  const owner = await ownerOf(env, account), mine = !owner || owner.install === install;
  const takes = mine || replace || (turnOn && !aware) 
    || await restored(env, account, install, owner.since || await sinceRule(env, now)) || !(await heardFrom(env, account, owner.install, now));
  if (takes && (turnOn || !mine || !owner)) await keep(env, ownerKey(account), {install, since: now.toISOString()});
  return takes;
}
