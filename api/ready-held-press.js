// The person's own Submit on a form our servers hold open for them (private spec jobadabra-lab docs/superpowers/specs/2026-12-21-always-on-held-forms.md, 2b): who may see that form live, and the one attempt its press takes.
// Owner, 21 Dec 2026: "Build it.. It should be part of initial free trial, but after that only part of the Pro version".
// Design: the press itself is the container's gate (jobadabra desktop/ready-fill/submit-gate.js gatePersonPress). The lock is the one Full automation uses, ready_attempts: one attempt per install AND job, however it is pressed.
//   An attempt without an outcome is told to the app as `unknown` (api/ready-scheduled.js runs): the person is asked whether it went, and it is never pressed again.
// Invariants: only while the form is held, its install may hold one and the person's yes stands; nothing is reserved when a refusal is answered, except `already`. Guard: test/unit/api/ready/ready-held-press.test.js.
import {mayNotSend} from './ready-stop-all.js';
import {equal, tokenFor} from '../shared/guard.js';
import {holds, testSpent} from '../shared/ready-test.js';
import {ownSubmits, submitsHit} from './ready-auto.js';
import {CONSENT_VERSION, agreed} from './ready-consent.js';
import {claimPress} from './ready-server-claim.js';
import {holding} from './ready-hold.js';
import {count, takenFrom} from './ready-turn.js';

const no = (status, error) => ({status, body: {ok: false, error}});
const TAKEN = takenFrom('?', '?', '?');
/** SQL (batch, job): was this form's Send already told as made? Then even its own attempt opens no second one; `idle` after `not_taken` (the page named what is missing) and a Send still being asked for do. */
const SENT = "EXISTS (SELECT 1 FROM ready_held_press WHERE batch = ? AND job = ? AND state = 'sent')";
/** SQL: is this job (batch, job, consent version) still a filled form that is held, not taken by the person's computer, with the person's yes standing? */
const HELD = `EXISTS (SELECT 1 FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch JOIN ready_consents c ON c.install = b.install WHERE b.id = ? AND j.job = ? AND c.version = ? AND c.withdrawn_at IS NULL
  AND b.held = 1 AND b.deleted_at IS NULL AND j.cleared_at IS NULL AND j.state IN ('prepared', 'partial') AND NOT ${takenFrom('b.install', 'j.job', 'b.id')})`;
/** May this run's form be used by its person now? Asked at each use, not only on the tick that closes it (api/ready-hold.js): its day, its switch, a test run's money and the yes. */
const open = async (env, row, now) => !!row && !row.deleted_at && row.held === 1 && holding(env, row, now) && holds(env, row)
  && !await testSpent(env, row.install) && await agreed(env, row.install);

/** The held run of a container's token. Why (21 Dec 2026): the run's own check (api/ready.js batchOf) ends with its fill, or after 3 hours; the person may press at any time of the held day. -> the row or null. */
export async function heldRun(env, bearer, now = new Date()) {
  const [tag, id, token] = String(bearer || '').replace(/^Bearer /, '').split('.');
  if (tag !== 'RR1' || !id || !token || !equal(token, await tokenFor(id, env, 'ready-run'))) return null;
  const row = await env.STATS.prepare('SELECT * FROM ready_batches WHERE id = ?').bind(id).first();
  return await open(env, row, now) ? row : null;
}

/** The held run with this person's form, for the live view. -> {id} or null. */
export async function heldFor(env, install, job, now = new Date()) {
  if (env.READY_HOLD !== 'on') return null;   // the switch off: the live view is what it was before held forms
  const {results} = await env.STATS.prepare(`SELECT b.* FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND b.held = 1 AND j.job = ? AND j.cleared_at IS NULL AND j.state IN ('prepared', 'partial') AND NOT ${takenFrom('b.install', 'j.job', 'b.id')}
    ORDER BY b.created_at DESC`).bind(install, job).all();
  for (const row of results) if (await open(env, row, now)) return {id: row.id};   // the newest that is still open: a newer one may have ended first
  return null;
}

/**
 * POST /api/ready/reserve {job, attempt} with a held run's token: the job's one attempt, for the person's press. `attempt` is made by the container, once per open form: asked again after an answer that got lost, it finds its own
 * attempt and not a locked job (the container lets one request go per attempt: desktop/ready-fill/held-press.mjs). -> {status, body: {ok, attempt} | {ok: false, error}}.
 */
export async function reservePress(env, row, given, now = new Date(), urlKey = '') {
  const job = String(given?.job || ''), attempt = String(given?.attempt || ''), at = now.toISOString(), day = at.slice(0, 10), max = ownSubmits(env);
  if (!/^[\w.:-]{1,64}$/.test(job) || !/^[0-9a-f-]{36}$/.test(attempt)) return no(400, 'bad job');
  if (await mayNotSend(env)) return no(503, 'reserve failed');   // everything is stopped: nothing went out, and the person may press again later
  // Their own press, so their "not sent" earlier is no bar; the account's copy must hold the job for this attempt before it (api/ready-server-claim.js). A refusal leaves no attempt: they may press again.
  const claim = await claimPress(env, {install: row.install, attempt, urlKey, person: true, job}, now);
  // No key will come for this form: answered as `ceiling`, which the phone and the app already word as "can't be sent from our servers, finish on your computer", not "press again".
  if (!claim.ok && claim.why === 'no_key') { console.error('server send refused: the job came without its link key'); await count(env, 'no_key', now); return no(429, 'ceiling'); }
  if (!claim.ok) return claim.why === 'already' ? no(409, 'already') : no(503, 'reserve failed');
  const refused = async reply => { await claim.undo(); return reply; };
  try {
    // One transaction, every condition read inside it (early review, 21 Dec 2026): a yes taken back, a form cleared, the day's last place taken, or a write that failed between two steps leaves either the whole attempt or none of it.
    const mine = 'EXISTS (SELECT 1 FROM ready_attempts WHERE install = ? AND job = ? AND attempt = ?)';
    await env.STATS.batch([
      env.STATS.prepare(`INSERT INTO ready_attempts (install, session, job, attempt, batch, at) SELECT ?, 'held', ?, ?, ?, ? WHERE ${HELD} AND NOT EXISTS (SELECT 1 FROM ready_attempts WHERE install = ? AND job = ?)
        AND COALESCE((SELECT submits FROM ready_read_days WHERE install = ? AND day = ?), 0) < ? ON CONFLICT DO NOTHING`).bind(row.install, job, attempt, row.id, at, row.id, job, CONSENT_VERSION, row.install, job, row.install, day, max),
      // Counted once: the job's own row does not carry this attempt yet.
      env.STATS.prepare(`INSERT INTO ready_read_days (install, day, submits) SELECT ?, ?, 1 WHERE ${mine} AND EXISTS (SELECT 1 FROM ready_jobs WHERE batch = ? AND job = ? AND attempt IS NOT ?)
        ON CONFLICT (install, day) DO UPDATE SET submits = submits + 1`).bind(row.install, day, row.install, job, attempt, row.id, job, attempt),
      env.STATS.prepare(`UPDATE ready_jobs SET attempt = ? WHERE batch = ? AND job = ? AND ${mine}`).bind(attempt, row.id, job, row.install, job, attempt)]);
    const got = await env.STATS.prepare(`SELECT (SELECT attempt FROM ready_attempts WHERE install = ? AND job = ?) AS attempt, ${HELD} AS held, ${SENT} AS sent, ${TAKEN} AS taken, (SELECT submits FROM ready_read_days WHERE install = ? AND day = ?) AS submits`)
      .bind(row.install, job, row.id, job, CONSENT_VERSION, row.id, job, row.install, job, row.id, row.install, day).first();
    if (got.taken) await count(env, 'old_turn', now);
    if (got.attempt && (got.attempt !== attempt || got.sent)) return refused(no(409, 'already'));
    if (!got.held) return refused(no(409, 'not held'));
    await submitsHit(env, row.install, got.attempt ? got.submits : null, max, now);
    return got.attempt ? {status: 200, body: {ok: true, attempt}} : refused(no(429, 'ceiling'));
  } catch (error) { console.error(`held press not reserved: ${error.message}`); return refused(no(503, 'reserve failed')); }
}
