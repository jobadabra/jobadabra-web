// Restore from Always on: a new computer gets back the profile, search settings and added job boards our servers hold, with a code mailed to the account's address.
// Owner, 30 Dec 2026 ("I approve", design "Restore and live phone"): an e-mailed code is enough for this data only. "Download my hosted data" stays paused: this route is narrower.
// Design: start mails a code of its own kind (api/pro-signin.js, held by the asking install), verify links the install to the account and writes a permit, take hands the data over once. The found jobs come by the usual
//   GET /api/hosted/inbox, which any computer of the account reads. HOSTED_RESTORE = the switch, off by default; the privacy page's words follow it (shared/cloud-words.js).
// Invariants: start answers the same for a known and an unknown address; a join or sign-in code restores nothing; one permit, one hand-over, within PERMIT_MINUTES; every hand-over is mailed and listed to the account's other
//   computers; "Delete everything" (api/hosted-state.js wipe) takes these rows too, the mail stays; nothing here writes to the stored data. Guard: test/unit/api/hosted-restore.test.js.
import {hostedOn, installOf} from '../shared/hosted.js';
import {keyOf, read} from '../shared/hosted-storage.js';
import {computerOf, dropInstall} from '../shared/install-names.js';
import {writerOf} from './store-sync.js';
import {send} from '../shared/mail.js';
import {accountOf} from '../shared/pro.js';
import {restoreStart, restoreVerify} from './pro-signin.js';

export const PERMIT_MINUTES = 15, LIST_DAYS = 30;
const DAY = 86400000;
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const on = env => env.HOSTED_RESTORE === 'on' && hostedOn(env) && !!env.HOSTED_STATE && !!env.STATS;
const ago = (now, ms) => new Date(now.getTime() - ms).toISOString();

/** POST /api/hosted/restore/start {email, language?} -> {ok: true, minutes}, whether or not the address is known; {ok: false, error: 'wait'} when this install asked for too many addresses today. */
export const start = async (request, env, now = new Date()) => (on(env) ? restoreStart(request, env, now) : json(404, {ok: false}));

/** POST /api/hosted/restore/verify {email, code, stop?, remove?, profile?, computer?} -> {ok: true, minutes}: this install is on the account and may take the data once. Errors as api/pro-signin.js joinVerify. */
export async function verify(request, env, now = new Date()) {
  if (!on(env)) return json(404, {ok: false});
  const writer = await writerOf(request);   // the store's writer this permit may make (api/store-takeover.js); read before the body is
  return restoreVerify(request, env, now, async (account, install) => {
    await env.STATS.prepare('DELETE FROM hosted_restores WHERE at <= ?').bind(ago(now, LIST_DAYS * DAY)).run();
    await env.STATS.prepare('DELETE FROM hosted_restores WHERE install = ? AND taken_at IS NULL').bind(install).run();   // a second code replaces the first permit, never adds one
    await env.STATS.prepare('INSERT INTO hosted_restores (id, account, install, at, until, writer) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), account.id, install, now.toISOString(), new Date(now.getTime() + PERMIT_MINUTES * 60000).toISOString(), writer ? `${writer.id}:${writer.secret}` : null).run();
    return {minutes: PERMIT_MINUTES};
  });
}

/** POST /api/hosted/restore/take -> {ok: true, found: false}, or {ok: true, found: true, copiedAt, config: {search, profile, boards?}, jobs}. 409 without a live permit. */
export async function take(request, env, now = new Date()) {
  if (!on(env)) return json(404, {ok: false});
  if (request.method !== 'POST') return json(405, {ok: false});
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return json(401, {ok: false, error: 'unauthorized'});
  // Taken in one statement, before anything is read: two calls at once cannot both have it.
  const permit = await env.STATS.prepare('UPDATE hosted_restores SET taken_at = ?1 WHERE install = ?2 AND account = ?3 AND taken_at IS NULL AND until > ?1 RETURNING id').bind(now.toISOString(), install, account.id).first();
  if (!permit) return json(409, {ok: false, error: 'expired'});
  let config, copiedAt, jobs;
  try {
    const bytes = await read(env, account.id, 'config.json');
    config = bytes && JSON.parse(new TextDecoder().decode(bytes));
    copiedAt = (bytes && (await env.HOSTED_STATE.head(keyOf(account.id, 'config.json')))?.uploaded) || null;
    jobs = (await env.STATS.prepare('SELECT COUNT(*) AS n FROM hosted_inbox WHERE account = ?').bind(account.id).first()).n;
  } catch (error) {
    console.error(`restore not read: ${error.message}`);
    await env.STATS.prepare('UPDATE hosted_restores SET taken_at = NULL WHERE id = ?').bind(permit.id).run();   // nothing was handed over, so the same code may try again
    return json(503, {ok: false, error: 'later'});
  }
  if (!config && !jobs) {
    await env.STATS.prepare('DELETE FROM hosted_restores WHERE id = ?').bind(permit.id).run();   // nothing left our servers: nothing to tell
    return json(200, {ok: true, found: false});
  }
  const told = await send(env, 'data-restored', account.email, {computer: await computerOf(env, install)}, {now});
  if (!told.ok) console.error(`restore notice not sent: ${told.reason}`);
  return json(200, {ok: true, found: true, copiedAt: copiedAt && new Date(copiedAt).toISOString(), config: config || null, jobs});
}

/**
 * /api/hosted/restore, for the account's other computers. GET -> {ok, restores: [{id, computer, at}]} of the last 30 days, this install's own left out.
 * DELETE {id} -> takes that computer off the account: it gets no more jobs or mail of it. What it already took stays there.
 */
export async function notices(request, env, now = new Date()) {
  if (!on(env)) return json(404, {ok: false});
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return json(401, {ok: false, error: 'unauthorized'});
  const {results} = await env.STATS.prepare(`SELECT r.id AS id, r.install AS install, r.taken_at AS at FROM hosted_restores r JOIN pro_devices d ON d.install = r.install AND d.account = r.account
    WHERE r.account = ? AND r.install != ? AND r.taken_at > ? ORDER BY r.taken_at DESC`).bind(account.id, install, ago(now, LIST_DAYS * DAY)).all();
  if (request.method === 'GET') return json(200, {ok: true, restores: await Promise.all(results.map(async row => ({id: row.id, computer: await computerOf(env, row.install), at: row.at})))});
  if (request.method !== 'DELETE') return json(405, {ok: false});
  const {id} = await request.json().catch(() => ({})) || {}, found = results.find(row => row.id === id);
  if (!found) return json(404, {ok: false, error: 'unknown'});
  await dropInstall(env, account.id, found.install);
  return json(200, {ok: true});
}
