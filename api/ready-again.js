// Fill again (owner, 18 Oct 2026: "a button per row with fill again"; then "it doesn't work... it doesn't finish the job": the app looked the job up in its own list,
// where an opened job no longer counts as finished): one form of a night is filled again from the night's own sealed copy, never from the app's list. Its row is queued
// again (its result kept, to put back if it is stopped), the night's container is closed (a container fills a night once) and the night starts again; the container reads only the rows
// still queued (ready.js, the batch GET), so the other forms keep their results and kept hand-offs. Guard: test/unit/api/ready/ready-again.test.js.
import {stoppedAt} from './ready-stop-all.js';
import {requeue} from './ready-line.js';
import {closeNight} from './ready-morning.js';
import {startBatch} from './ready-tick.js';
import {OFF} from './ready-off.js';
import {installOff} from '../shared/store/off.js';

export const GONE = 'gone: the server no longer holds this form';

// -> {status, body}
export async function fillAgain(env, install, job, now = new Date()) {
  if (!env.READY_QUEUE) return {status: 503, body: {ok: false, error: 'not wired: the Queue is not set up'}};
  if (await stoppedAt(env)) return {status: 503, body: {ok: false, error: 'our servers fill no forms right now'}};
  if (await installOff(env, install).catch(() => true)) return {status: 503, body: OFF};
  const row = await env.STATS.prepare("SELECT b.*, j.state AS job_state FROM ready_batches b JOIN ready_jobs j ON j.batch = b.id WHERE b.install = ? AND b.task = 'fill' AND j.job = ? AND j.cleared_at IS NULL ORDER BY b.created_at DESC LIMIT 1")
    .bind(install, job).first();
  if (['queued', 'filling'].includes(row?.job_state) && ['queued', 'running'].includes(row?.state)) return {status: 409, body: {ok: false, error: 'already filling'}};
  // A night already running takes the form at the end of its line (sketch, owner 18 Oct 2026: "one server, forms in a line"): the container reads the night again after each form.
  if (row?.state === 'running') { await (await requeue(env, row.id, job)).run(); return {status: 202, body: {ok: true, batch: row.id, joined: true}}; }
  if (!row || !['queued', 'finished'].includes(row.state) || now - new Date(row.created_at) > 24 * 3600_000) {   // past its day what was sent is deleted (api/ready.js sweep): a form still held open stays as it is
    if (row?.state === 'capped') return {status: 409, body: {ok: false, error: 'capped: this night reached its spending limit'}};
    return {status: 410, body: {ok: false, error: GONE}};
  }
  const closed = await closeNight(env, row.id);   // a container fills a night once: the night starts again in a fresh one (the forms' kept hand-offs still open in the browser)
  if (row.held === 1 && !closed) return {status: 502, body: {ok: false, error: 'the open form could not be closed: try again'}};   // two servers would hold one run
  await env.STATS.batch([await requeue(env, row.id, job), env.STATS.prepare("UPDATE ready_batches SET state = 'queued', finished_at = NULL WHERE id = ?").bind(row.id)]);
  return startBatch(env, row.id, now);
}
