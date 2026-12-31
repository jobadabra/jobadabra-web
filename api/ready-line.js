// Ready to send, a night's forms in a line (owner, 18 Oct 2026, sketch: "one server, forms in a line", a bar and a live line per row, Stop per row and for the night):
// the container reports the step each form is on (fixed words, never page text), and the owner's Stop puts a waiting or filling form back to how it was before
// the press (the result a Fill again replaced) or marks it stopped; a night with nothing left to fill ends. Guard: test/unit/api/ready/ready-line.test.js.

import {closeNight} from './ready-morning.js';
import {stoppedAt} from './ready-stop-all.js';
import {isTurn, serverDone, serverStep} from './ready-turn.js';

// The steps the container may report (hosted/ready-fill/fill-job.mjs); the app words each one (desktop/renderer/pages/ready-rows.js).
export const STEPS = ['opening', 'form', 'filling', 'answering', 'reading'];
export const READ_STEPS = ['opening', 'looking', 'pressing', 'landed', 'judging', 'planning'];   // a readiness night's (desktop/lib/triage-reader.js STEPS); a fill night reports STEPS
export const AUTO_STEPS = [...STEPS, 'submitting'];   // a Full automation night's: the fill's, then its one press (api/ready-auto.js)
// What a live row becomes when its night ends early (timeout, the cost cap): failed, or `unknown` once its press may have happened (an attempt taken: the person checks the employer's page). The one copy of that rule.
export const ENDED = "CASE WHEN attempt IS NULL THEN 'failed' ELSE 'unknown' END";
export const LIVE = "('queued', 'filling')";   // a row the night still works on: waiting its turn or filling
const RESULT = ['state', 'filled', 'left_empty', 'human_check', 'wall', 'ms', 'at', 'gaps'];
const stamp = at => at.toISOString();

// POST (night token) {job, step, n}: the row's live step. The answer tells the container to drop this form: `stop` when the row was stopped (or is gone), or when the person's computer has the job (api/ready-lock.js).
export async function progress(env, night, given, now = new Date()) {
  const job = String(given?.job || ''), step = String(given?.step || '');
  if (!(night.task === 'readiness' ? READ_STEPS : night.task === 'auto' ? AUTO_STEPS : STEPS).includes(step)) return {status: 400, body: {ok: false, error: 'bad step'}};
  const n = Number.isInteger(given?.n) && given.n >= 0 ? Math.min(given.n, 9999) : null;
  if (await stoppedAt(env) && await endRows(env, night, [job], now, 'stopped_all')) return {status: 200, body: {ok: true, stop: true}};   // everything is stopped; a job whose Send may be out goes on to its result
  const locked = night.task !== 'readiness';   // reading a form is not working on the application
  if (locked) {
    if (!await env.STATS.prepare(`SELECT 1 AS yes FROM ready_jobs WHERE batch = ? AND job = ? AND cleared_at IS NULL AND state IN ${LIVE}`).bind(night.id, job).first()) return {status: 200, body: {ok: true, stop: true}};   // asked first: a stopped form must not take the job again
    if (!await serverStep(env, night, job, now)) { await endRows(env, night, [job], now, 'elsewhere'); return {status: 200, body: {ok: true, stop: true}}; }
  }
  const changed = await env.STATS.prepare(`UPDATE ready_jobs SET state = 'filling', step = ?, step_n = ?, started_at = COALESCE(started_at, ?) WHERE batch = ? AND job = ? AND cleared_at IS NULL AND state IN ${LIVE}`)
    .bind(step, n, stamp(now), night.id, job).run();
  if (locked && !changed.meta?.changes) await serverDone(env, night, job);   // stopped between the two
  return {status: 200, body: {ok: true, stop: !changed.meta?.changes}};
}

// What a Fill again keeps of a row's result, to put back if it is stopped. -> the UPDATE that queues the row again.
export async function requeue(env, batch, job) {
  const row = await env.STATS.prepare(`SELECT ${RESULT.join(', ')} FROM ready_jobs WHERE batch = ? AND job = ?`).bind(batch, job).first();
  const before = row && row.state !== 'queued' ? JSON.stringify(row) : null;
  return env.STATS.prepare(`UPDATE ready_jobs SET state = 'queued', filled = NULL, left_empty = NULL, human_check = NULL, wall = NULL, ms = NULL, at = NULL, gaps = NULL, step = NULL, step_n = NULL, started_at = NULL,
    again_from = COALESCE(?, again_from), turn = turn + 1 WHERE batch = ? AND job = ?`).bind(before, batch, job);
}

// A stopped row: back to the result a Fill again replaced, or "stopped" when it had none (`wall`: why, '' for the person's Stop).
function putBack(env, batch, row, now, wall = '') {
  const before = (() => { try { return JSON.parse(row.again_from || 'null'); } catch { return null; } })();
  const fields = before ? RESULT.map(name => before[name] ?? null) : ['stopped', null, null, null, wall, null, stamp(now), null];
  return env.STATS.prepare(`UPDATE ready_jobs SET ${RESULT.map(name => `${name} = ?`).join(', ')}, step = NULL, step_n = NULL, started_at = NULL, again_from = NULL WHERE batch = ? AND job = ? AND attempt IS NULL AND state IN ${LIVE}`)
    .bind(...fields, batch, row.job);   // Why (code review of cs 2/4): a job reserved between Stop's read and this write may be pressed: it is left for its result
}

/**
 * Ends the rows of one run that nobody pressed yet (`jobs`: these, null for all) and gives each job back; a run with nothing left ends. -> how many rows ended.
 * Why (10 Nov 2026, cs 2/4): a Full automation job whose attempt is taken may already be pressed; a Stop cannot unsend it, so it stays until its result says what happened (never put back and dropped).
 */
export async function endRows(env, night, jobs, now, wall = '') {
  const {results} = await env.STATS.prepare(`SELECT job, again_from FROM ready_jobs WHERE batch = ? AND cleared_at IS NULL AND attempt IS NULL AND state IN ${LIVE}${jobs ? ` AND job IN (${jobs.map(() => '?').join(',')})` : ''}`).bind(night.id, ...(jobs || [])).all();
  if (!results.length) return 0;
  await env.STATS.batch(results.map(row => putBack(env, night.id, row, now, wall)));
  for (const row of results) await serverDone(env, night, row.job);
  const left = (await env.STATS.prepare(`SELECT COUNT(*) AS n FROM ready_jobs WHERE batch = ? AND state IN ${LIVE}`).bind(night.id).first()).n;
  if (left) return results.length;
  await env.STATS.prepare('UPDATE ready_batches SET state = \'finished\', finished_at = ? WHERE id = ?').bind(stamp(now), night.id).run();
  if (night.task !== 'fill' && night.state === 'running') await closeNight(env, night.id);   // a night not started has no container: closing it would wake one just to stop it
  return results.length;
}

// POST (owner) {job} or {}: Stop one form, or every form of the install's open nights still waiting or filling (a Ready to send night and a readiness night alike: api/ready-read.js). The container learns it at its next step (progress answers stop)
// or from the night's end (its token stops working); a stopped form's late result is dropped (ready.js result). A night with nothing left ends; a readiness night holds nothing, so its container closes at once. -> {status, body}
// `of`: {task, run, turn} of the scheduled run and the job's turn this Stop is for (A272: an old Stop, told again late, ended a newer run); an app that names none stops as before.
export async function stop(env, install, job, now = new Date(), only = null, of = {}) {   // only: a task or a list of tasks, for an Always on install that is not the owner (code review of 3/4: its key alone must not stop a Ready to send night)
  if (of.turn && !await isTurn(env, install, job, of.turn)) return {status: 409, body: {ok: false, error: 'old_turn'}};
  const {results} = await env.STATS.prepare("SELECT * FROM ready_batches WHERE install = ? AND state IN ('queued', 'running') ORDER BY created_at DESC").bind(install).all();
  const open = of.run ? results.filter(night => night.run === of.run && night.task === of.task) : results;
  const seen = new Set(), nights = open.filter(night => (!only || [only].flat().includes(night.task)) && (night.task === 'auto' || night.run || (!seen.has(night.task) && seen.add(night.task))));   // an auto Stop reaches every open night: an older one may still press the job (code review of cs 2/4)   // Why (code review): the newest open night of each task, as the fill Stop always did; an older night still running is not this press's
  let stopped = 0;
  for (const night of nights) stopped += await endRows(env, night, job ? [job] : null, now);
  if (stopped) return {status: 200, body: {ok: true, stopped}};
  const pressed = job && await env.STATS.prepare(`SELECT 1 AS n FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND j.job = ? AND j.attempt IS NOT NULL AND j.cleared_at IS NULL AND j.state IN ${LIVE}`).bind(install, job).first();
  return pressed ? {status: 409, body: {ok: false, error: 'already pressed: it can no longer be stopped'}} : {status: 404, body: {ok: false, error: 'nothing is filling'}};
}
