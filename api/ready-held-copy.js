// The app says that our copy of a filled form can go (part 4, 5/6): POST /api/ready/form {job, done: 'kept' | 'sent' | 'cancelled'}. The form our server may still hold open closes, everything kept of it is deleted and the job is the computer's to take.
// Design: the row is ended in one statement that also looks at the form's press, so a Send asked for at the same moment is either seen here or refused there (api/ready-held-press.js HELD reads the same mark).
// Invariants: 'kept' never closes a form whose press nobody has accounted for: the app asks "did it go?" first; only this run's own lock is given back, never one the computer took since; the job's one attempt is never touched; said twice, the
//   answer is the same. Guard: test/unit/api/ready/ready-held-copy.test.js.
import {dropKept} from './ready-kept.js';

export const DONE = ['kept', 'sent', 'cancelled'];
const ON_ITS_WAY_MS = 2 * 60_000;   // a press this young may still get the page's answer: the person's "cancel" waits for it, the app asks again
/** SQL (install, job, batch, at): was this form pressed after `at`, with no word yet on how it ended? A press the page or the server refused took nothing. */
const OPEN_PRESS = `EXISTS (SELECT 1 FROM ready_attempts a WHERE a.install = ? AND a.job = ? AND a.batch = ? AND a.at > ? AND a.ended IS NULL AND COALESCE(a.state, '') NOT IN ('submitted', 'not_submitted')
  AND NOT EXISTS (SELECT 1 FROM ready_held_press p WHERE p.install = a.install AND p.job = a.job AND p.batch = a.batch AND (p.state = 'refused' OR (p.state = 'idle' AND p.reason = 'not_taken'))))`;

/** `clear(env, install, batch, jobs, now)`: api/ready.js, which deletes a job's data, gives its lock back and closes a run with nothing left. -> {status, body}: 409 `asking` while a press has no answer. Throws when something kept could not be deleted. */
export async function doneWith(env, install, given, clear, now = new Date()) {
  const job = String(given?.job || ''), done = given?.done;
  if (!/^[\w.:-]{1,64}$/.test(job) || !DONE.includes(done)) return {status: 400, body: {ok: false, error: 'bad job'}};
  const since = done === 'kept' ? '' : new Date(now.getTime() - ON_ITS_WAY_MS).toISOString();
  const {results} = await env.STATS.prepare("SELECT b.id, b.deleted_at, j.cleared_at FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND b.held IN (1, 2) AND j.job = ? AND j.state IN ('prepared', 'partial')").bind(install, job).all();
  let asking = false;
  for (const row of results) {
    if (!row.cleared_at) {
      const ended = await env.STATS.prepare(`UPDATE ready_jobs SET cleared_at = ? WHERE batch = ? AND job = ? AND cleared_at IS NULL AND NOT ${OPEN_PRESS}`).bind(now.toISOString(), row.id, job, install, job, row.id, since).run();
      if (!ended.meta?.changes) { asking = true; continue; }
    }
    if (!row.deleted_at) await clear(env, install, row.id, [job], now);   // also a form ended before: a deletion that failed half way is finished by the next word
    await dropKept(env, install, row.id, [job], now);   // clear() goes on when a file stays; here the person was promised it is deleted, so it throws
  }
  return asking ? {status: 409, body: {ok: false, error: 'asking'}} : {status: 200, body: {ok: true}};
}
