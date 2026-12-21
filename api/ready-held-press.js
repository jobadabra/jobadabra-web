// The person's own Submit on a form our servers hold open for them (private spec jobadabra-lab docs/superpowers/specs/2026-12-21-always-on-held-forms.md, 2b): who may see that form live, and the one attempt its press takes.
// Owner, 21 Dec 2026: "Build it.. It should be part of initial free trial, but after that only part of the Pro version".
// Design: the press itself is the container's gate (jobadabra desktop/ready-fill/submit-gate.js gatePersonPress). The lock is the one Full automation uses, ready_attempts: one attempt per install AND job, however it is pressed.
//   An attempt without an outcome is told to the app as `unknown` (api/ready-scheduled.js runs): the person is asked whether it went, and it is never pressed again.
// Invariants: only while the form is held, its install may hold one and the person's yes stands; nothing is reserved when a refusal is answered, except `already`. Guard: test/unit/api/ready/ready-held-press.test.js.
import {equal, tokenFor} from '../shared/guard.js';
import {installHit} from '../shared/install-caps.js';
import {holds} from '../shared/ready-test.js';
import {ownSubmits} from './ready-auto.js';
import {agreed} from './ready-consent.js';
import {holding} from './ready-hold.js';

const no = (status, error) => ({status, body: {ok: false, error}});
/** May this run's form be used by its person now? */
const open = async (env, row, now) => !!row && !row.deleted_at && row.held === 1 && holding(row, now) && holds(env, row) && await agreed(env, row.install);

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
  const row = await env.STATS.prepare(`SELECT b.* FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND b.held = 1 AND j.job = ? AND j.cleared_at IS NULL AND j.state IN ('prepared', 'partial')
    ORDER BY b.created_at DESC LIMIT 1`).bind(install, job).first();
  return await open(env, row, now) ? {id: row.id} : null;
}

/**
 * POST /api/ready/reserve {job, attempt} with a held run's token: the job's one attempt, for the person's press. `attempt` is made by the container, once per open form: asked again after an answer that got lost, it finds its own
 * attempt and not a locked job (the container lets one request go per attempt: desktop/ready-fill/held-press.mjs). -> {status, body: {ok, attempt} | {ok: false, error}}.
 */
export async function reservePress(env, row, given, now = new Date()) {
  const job = String(given?.job || ''), attempt = String(given?.attempt || ''), at = now.toISOString(), day = at.slice(0, 10), max = ownSubmits(env);
  if (!/^[\w.:-]{1,64}$/.test(job) || !/^[0-9a-f-]{36}$/.test(attempt)) return no(400, 'bad job');
  try {
    const mine = await env.STATS.prepare('SELECT attempt, batch FROM ready_attempts WHERE install = ? AND job = ?').bind(row.install, job).first();
    if (mine) return mine.attempt === attempt && mine.batch === row.id ? {status: 200, body: {ok: true, attempt}} : no(409, 'already');
    const used = (await env.STATS.prepare('SELECT submits FROM ready_read_days WHERE install = ? AND day = ?').bind(row.install, day).first())?.submits || 0;
    if (used >= max) { await installHit(env, 'cloud-submit-ceiling', row.install, null, max, {now, reached: true}).catch(() => {}); return no(429, 'ceiling'); }
    const taken = await env.STATS.prepare(`INSERT INTO ready_attempts (install, session, job, attempt, batch, at) SELECT ?, 'held', job, ?, batch, ? FROM ready_jobs WHERE batch = ? AND job = ? AND cleared_at IS NULL AND state IN ('prepared', 'partial')
      AND NOT EXISTS (SELECT 1 FROM ready_attempts WHERE install = ? AND job = ?) ON CONFLICT DO NOTHING`).bind(row.install, attempt, at, row.id, job, row.install, job).run();
    if (!taken.meta?.changes) return await env.STATS.prepare('SELECT 1 AS n FROM ready_attempts WHERE install = ? AND job = ?').bind(row.install, job).first() ? no(409, 'already') : no(409, 'not held');
    // The attempt stands from here on: a count that failed must not tell the person "not sent" about a job that is now locked.
    await env.STATS.batch([env.STATS.prepare('UPDATE ready_jobs SET attempt = ? WHERE batch = ? AND job = ?').bind(attempt, row.id, job),
      env.STATS.prepare('INSERT INTO ready_read_days (install, day, submits) VALUES (?, ?, 1) ON CONFLICT (install, day) DO UPDATE SET submits = submits + 1').bind(row.install, day)]).catch(error => console.error(`held press not counted: ${error.message}`));
    return {status: 200, body: {ok: true, attempt}};
  } catch (error) { console.error(`held press not reserved: ${error.message}`); return no(503, 'reserve failed'); }
}
