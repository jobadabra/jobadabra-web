// Deleting what the cloud browser holds of a person: at once for one install (`erase`), and by age for everyone (`sweepKept`), so "24 hours at most" holds on every path.
// Why (13 Dec 2026): the 24-hour clean-up went batch by batch and trusted each step: a batch it could not decrypt, a file put just after its row was cleared, or an install that never came back kept its file for good.
// `sweepKept` looks at the stored files themselves, whatever their rows say. Guard: test/unit/api/ready/ready-erase.test.js.
import {PHONE_TELEGRAM, drop as dropOf} from '../shared/hosted-storage.js';
import {readAccount} from '../shared/pro.js';
import {closeNight} from './ready-morning.js';
import {KINDS, listed} from './ready-kept.js';

const DAY = 86400000, MANY = 1000;   // R2 deletes at most 1000 keys a call
async function drop(env, keys) { for (let i = 0; i < keys.length; i += MANY) await env.HOSTED_STATE.delete(keys.slice(i, i + MANY)); return keys.length; }

/**
 * Everything the cloud browser holds for this install, gone now: the rows first (a running container's token stops working, so it can put nothing new), then every file (batches with CV, letters and answers; videos; site cookies;
 * proofs), then its containers. Counts without content stay 30 days (the texts of empty questions go now); ready_attempts stays (job id and time only: a job is never applied to twice). Throws when a file could not be deleted; a second call finishes it. -> {objects, jobs}
 */
export async function erase(env, install, now = new Date(), {keepTelegram = false} = {}) {
  const at = now.toISOString();
  const {results} = await env.STATS.prepare('SELECT id, state FROM ready_batches WHERE install = ? AND deleted_at IS NULL').bind(install).all();
  let jobs = 0;
  for (const row of results) {
    jobs += (await env.STATS.prepare('UPDATE ready_jobs SET cleared_at = ? WHERE batch = ? AND cleared_at IS NULL').bind(at, row.id).run()).meta?.changes || 0;
    await env.STATS.prepare("UPDATE ready_batches SET state = 'deleted', deleted_at = ? WHERE id = ?").bind(at, row.id).run();
  }
  for (const table of ['ready_held_press', 'ready_phone', 'ready_locks', 'ready_copies', 'ready_copy_consents', 'ready_left']) await env.STATS.prepare(`DELETE FROM ${table} WHERE install = ?`).bind(install).run().catch(error => { if (!/no such table/i.test(error.message)) throw error; });
  const account = await readAccount(env, install);
  if (account) await env.STATS.prepare('DELETE FROM ready_locks WHERE install = ? AND (SELECT COUNT(*) FROM pro_devices WHERE account = ?) <= 1').bind(`@${account.id}`, account.id).run();   // our server's holds, with the account's last computer: others share them
  const objects = await drop(env, (await listed(env, `ready/${install}/`)).map(object => object.key)) + (account && !keepTelegram ? await dropOf(env, account.id, PHONE_TELEGRAM) : 0);   // no kept form, so no Telegram key for its link either
  for (const row of results) if (row.state !== 'queued') await closeNight(env, row.id);   // a night not started has no container: closing would wake one
  return {objects, jobs};
}

const kindOf = key => { const [, , kind, ...rest] = key.split('/'); return rest.length ? kind : ''; };   // ready/<install>/<kind>/<batch>/<job>; a batch itself is ready/<install>/<batch>.json
/** Every stored file past its age, whoever's it is: 24 hours, and 30 days only for the proof of a sent application. -> how many went. */
export async function sweepKept(env, now = new Date()) {
  const old = (await listed(env, 'ready/')).filter(object => now.getTime() - new Date(object.uploaded).getTime() > (KINDS[kindOf(object.key)]?.keepMs || DAY));
  return drop(env, old.map(object => object.key));
}
