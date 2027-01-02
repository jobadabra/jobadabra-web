// What the app is told about a form held open for its person, also with the live view closed: whether it is still held and why not, and what happened to the press (part 4, 1/6).
// Owner, 23 Dec 2026: "Send in our drawer" for a held form. The words below are agreed with the app side; the server reports them (POST /api/ready/press), the app reads them (GET /api/ready/form?job=).
// Invariants: fixed codes and times only; "Sent" is only ever shown on `confirmed`; a press the site cannot account for asks the person, never "not sent". Guard: test/unit/api/ready/ready-held-state.test.js.
import {equal, tokenFor} from '../shared/guard.js';
import {holds, testSpent} from '../shared/ready-test.js';
import {agreed} from './ready-consent.js';
import {keptUntil} from './ready-held-copy.js';
import {closePress, tellRecord} from './ready-server-claim.js';
import {holding, heldUntil} from './ready-hold.js';
import {stoppedAt} from './ready-stop-all.js';
import {confirmed, takenFrom} from './ready-turn.js';

export const STATES = ['idle', 'asking', 'sent', 'refused'];
export const REASONS = ['', 'not_a_button', 'no_submit', 'not_pressed', 'other_page', 'other_host', 'send_not_allowed_here', 'blocked_status', 'attempt_already_reserved', 'ceiling', 'reserve_failed', 'not_taken', 'answered', 'no_answer', 'moved_on', 'form_open'];   // the last two: what the page was after a send it did not confirm (part 4, 2/6); an app that does not know them asks "was it sent?"
const JOB = /^[\w.:-]{1,64}$/;

/** The run of a held form's server token, open or not: a report may come after its day. -> the row or null. */
export async function heldRunOf(env, bearer) {
  const [tag, id, token] = String(bearer || '').replace(/^Bearer /, '').split('.');
  if (tag !== 'RR1' || !id || !token || !equal(token, await tokenFor(id, env, 'ready-run'))) return null;
  const row = await env.STATS.prepare('SELECT * FROM ready_batches WHERE id = ?').bind(id).first();
  return row && [1, 2].includes(row.held) && !row.deleted_at ? row : null;
}

/** '' while the person may use this held run's form, else why not: hold_over | consent_withdrawn | server_stopped | not_held. */
export async function whyNot(env, row, now = new Date()) {
  if (!await agreed(env, row.install)) return 'consent_withdrawn';
  if (row.held_ended) return row.held_ended;
  if (row.held === 1 && !row.deleted_at && !holding(env, row, now)) return 'hold_over';
  const open = row.held === 1 && !row.deleted_at && env.READY_HOLD === 'on' && holds(env, row) && !await testSpent(env, row.install);
  return open ? '' : 'not_held';
}

/** POST /api/ready/press {job, state?, reason?, confirmed?, check?} with the held run's token. A part left out keeps what was reported before. -> {status, body}. */
export async function report(env, row, given, now = new Date(), urlKey = '') {
  const job = String(given?.job || ''), state = given?.state, reason = given?.reason ?? '', flag = value => value === undefined || typeof value === 'boolean';
  const bad = !JOB.test(job) || (state !== undefined && !STATES.includes(state)) || !REASONS.includes(reason) || !flag(given?.confirmed) || !flag(given?.check);
  if (bad) return {status: 400, body: {ok: false, error: 'bad report'}};
  if (!await env.STATS.prepare('SELECT 1 AS yes FROM ready_jobs WHERE batch = ? AND job = ?').bind(row.id, job).first()) return {status: 404, body: {ok: false, error: 'not this run'}};
  const old = await env.STATS.prepare('SELECT * FROM ready_held_press WHERE install = ? AND job = ?').bind(row.install, job).first();
  const next = old?.batch === row.id ? old : {state: 'idle', reason: '', confirmed: 0, check_seen: 0};
  const press = state === undefined ? next : {state, reason, confirmed: given.confirmed ? 1 : 0};
  await env.STATS.prepare(`INSERT INTO ready_held_press (install, job, batch, state, reason, confirmed, check_seen, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (install, job) DO UPDATE SET batch = excluded.batch, state = excluded.state, reason = excluded.reason, confirmed = excluded.confirmed, check_seen = excluded.check_seen, at = excluded.at`)
    .bind(row.install, job, row.id, press.state, press.reason, press.confirmed, given.check === undefined ? next.check_seen : Number(given.check), now.toISOString()).run();
  // The page confirmed it: the job's one attempt says so too, whatever was answered before (api/ready-lock.js).
  const proven = press.state === 'sent' && press.confirmed;
  // Only before anything was sent: a late `refused` after `sent` (also said twice, when the row reads `refused` already) frees nothing.
  const unsent = state === 'refused' && ['idle', 'asking'].includes(next.state);
  if (proven || unsent) {
    const mine = (await env.STATS.prepare('SELECT attempt FROM ready_jobs WHERE batch = ? AND job = ?').bind(row.id, job).first())?.attempt;
    if (mine && proven) await confirmed(env, row.install, job, mine, now);
    // `refused` is final: this form presses no more, so its claim is freed. `idle` may be followed by a press of the same attempt: the claim stays.
    if (mine) await closePress(env, {install: row.install, attempt: mine, urlKey, job}, proven ? 'submitted' : 'not_submitted', now);
  }
  // The page took nothing and named what is missing: the record hears it, so this job is not "may have gone" meanwhile. The same attempt asks it again before its next press.
  if (state === 'idle' && reason === 'not_taken') await tellRecord(env, {install: row.install, job, attempt: (await env.STATS.prepare('SELECT attempt FROM ready_jobs WHERE batch = ? AND job = ?').bind(row.id, job).first())?.attempt}, 'not_submitted', now);
  return {status: 200, body: {ok: true}};
}

/** GET /api/ready/form?job=: {form, press} for this person's job, whatever became of it. */
export async function formOf(env, install, job, now = new Date()) {
  const row = await env.STATS.prepare('SELECT b.* FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND j.job = ? AND b.held IN (1, 2) ORDER BY b.created_at DESC LIMIT 1').bind(install, job).first();
  let ended = row ? await whyNot(env, row, now) : await agreed(env, install) ? 'not_held' : 'consent_withdrawn';
  if (!ended && !await env.STATS.prepare("SELECT 1 AS yes FROM ready_jobs WHERE batch = ? AND job = ? AND cleared_at IS NULL AND state IN ('prepared', 'partial') AND NOT " + takenFrom('?', '?', '?')).bind(row.id, job, install, job, row.id).first()) ended = 'not_held';   // or the person's computer took the job (api/ready-lock.js)
  const kept = await env.STATS.prepare('SELECT * FROM ready_held_press WHERE install = ? AND job = ?').bind(install, job).first();
  const said = kept && (!row || kept.batch === row.id) ? kept : null;
  const form = {job, held: !ended, until: row ? new Date(heldUntil(env, row)).toISOString() : null, ended, copyUntil: row && ended && ended !== 'consent_withdrawn' ? await keptUntil(env, row, job, now) : null, check: !!said?.check_seen};
  if (ended && row && (await env.STATS.prepare(`SELECT ${takenFrom('?', '?', '?')} AS yes`).bind(install, job, row.id).first().catch(() => null))?.yes) form.taken = true;   // the phone page says where the job went
  if (form.held && await stoppedAt(env).catch(() => null)) form.paused = true;   // sending is paused for everyone (api/ready-stop-all.js): the form is safe, and its person must read why Send waits
  return {form, press: await pressOf(env, install, job, said, !ended)};
}

// What was reported, unless the report stops in the middle or never came: then the job's one attempt says whether to ask the person.
async function pressOf(env, install, job, said, held) {
  const unfinished = said && (said.state === 'asking' || (said.state === 'sent' && !said.reason));
  if (said && (held || !unfinished)) return {state: said.state, reason: said.reason, at: said.at, confirmed: !!said.confirmed};
  const attempt = await env.STATS.prepare('SELECT session, at FROM ready_attempts WHERE install = ? AND job = ?').bind(install, job).first();
  if (!attempt) return {state: 'idle', reason: '', at: null, confirmed: false};
  if (attempt.session === 'held') return held ? {state: 'asking', reason: '', at: attempt.at, confirmed: false} : {state: 'sent', reason: 'no_answer', at: attempt.at, confirmed: false};
  return {state: 'refused', reason: 'attempt_already_reserved', at: attempt.at, confirmed: false};
}
