// Who works on a job now, for every file that asks: the lock's own rows, its count and our server's side of it. The computer's side is api/ready-lock.js; the design and the owner's words are there.
// Invariants: a turn only ever grows, also after the row was deleted (a new row starts at the clock's seconds, and nobody takes a job once a second); only the site's clock counts. Guard: test/unit/api/ready/ready-lock.test.js.
import {notify} from '../shared/notify.js';

export const LOCK_MS = 3 * 60_000;   // renewed every minute by the computer and every 5 to 10 s by a filling server, whose longest silence is one page load of 30 s (jobadabra desktop/ready-fill/fill-job.mjs)
/** SQL: did someone else take this job after our server's run had it? A job with no lock is nobody else's. Each argument is SQL: a `?` or a column. */
export const takenFrom = (install, job, batch) => `EXISTS (SELECT 1 FROM ready_locks l WHERE l.install = ${install} AND l.job = ${job} AND NOT (l.owner = 'server' AND l.batch = ${batch}))`;

export const until = now => new Date(now.getTime() + LOCK_MS).toISOString();
export const firstTurn = now => Math.floor(now.getTime() / 1000);
export const lockOf = (env, install, job) => env.STATS.prepare('SELECT * FROM ready_locks WHERE install = ? AND job = ?').bind(install, job).first();
/** A count for us, never a reason to fail: `old_turn`, `ran_out`, `asked`. */
export const count = (env, what, now) => env.STATS.prepare('INSERT INTO ready_lock_days (day, what, n) VALUES (?, ?, 1) ON CONFLICT (day, what) DO UPDATE SET n = n + 1').bind(now.toISOString().slice(0, 10), what).run().catch(error => console.error(`lock not counted: ${error.message}`));

/**
 * A Send that was confirmed, by any of the three ways (the computer, our server, the person's own Chrome). The job's one row then names it, so the same one said twice is one, and a second one is what this lock exists to prevent: the owner hears at once,
 * with no id of a job or a person's data, only which install.
 */
export async function confirmed(env, install, job, attempt, now) {
  const before = await env.STATS.prepare('SELECT attempt, state, ended FROM ready_attempts WHERE install = ? AND job = ?').bind(install, job).first();
  if (before && before.attempt !== attempt && (before.ended === 'confirmed' || (before.state === 'submitted' && before.ended !== 'person_sent'))) await notify(env, {event: 'two-sends',
    text: `🔴 One application was sent twice (install ${install.slice(0, 8)}, ${now.toISOString().slice(0, 16)} UTC). The lock between the computer and our server did not hold.`}).catch(error => console.error(`two sends not told: ${error.message}`));
  await env.STATS.prepare("UPDATE ready_attempts SET attempt = ?, state = 'submitted', ended = 'confirmed' WHERE install = ? AND job = ?").bind(attempt, install, job).run();
}

/** Each step of a form our server fills: its first takes the job, the later ones renew it. -> false when someone else has it: the run drops this form. A run that began before this file has no lock yet and gets one. */
export async function serverStep(env, night, job, now) {
  const started = 'EXISTS (SELECT 1 FROM ready_jobs WHERE batch = excluded.batch AND job = excluded.job AND started_at IS NOT NULL)', same = "owner = 'server' AND batch = excluded.batch";
  const before = await lockOf(env, night.install, job), at = now.toISOString();
  const done = await env.STATS.prepare(`INSERT INTO ready_locks (install, job, owner, turn, batch, until, at) VALUES (?, ?, 'server', ?, ?, ?, ?)
    ON CONFLICT (install, job) DO UPDATE SET turn = turn + (CASE WHEN ${same} AND ${started} THEN 0 ELSE 1 END), owner = 'server', batch = excluded.batch, until = excluded.until, at = excluded.at
    WHERE (${same}) OR (until <= excluded.at AND NOT ${started})`).bind(night.install, job, firstTurn(now), night.id, until(now), at).run();
  if (done.meta?.changes && before?.until && before.until <= at && before.batch !== night.id) await count(env, 'ran_out', now);
  return !!done.meta?.changes;
}

/** A form our server finished: given back, or kept while its server holds it open for the person (`end`: until then, ISO). */
export const serverDone = (env, night, job, end = '') => env.STATS.prepare("UPDATE ready_locks SET until = ? WHERE install = ? AND job = ? AND owner = 'server' AND batch = ?").bind(end, night.install, job, night.id).run();
/** Everything a run still has, given back: its server closed. */
export const serverGone = (env, id) => env.STATS.prepare("UPDATE ready_locks SET until = '' WHERE owner = 'server' AND batch = ?").bind(id).run();
/** Is `turn` still the job's? For a Stop that names one. */
export const isTurn = async (env, install, job, turn) => (await lockOf(env, install, job))?.turn === turn;
/** Locks nobody touched for `before` (ISO) and that ran out. */
export const sweepLocks = (env, before) => env.STATS.prepare('DELETE FROM ready_locks WHERE at < ? AND until < ?').bind(before, before).run();
