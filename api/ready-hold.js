// A filled form kept open on our servers (a test's up to 24 hours, a real one 1 hour) (workers/ready-runner/held.mjs), the site's side: which run may be held, and when a held one must end before its day is over.
// Owner, 21 Dec 2026: a trial in production, for a named test install, at most $5 (shared/ready-test.js); and the owner's own real forms (shared/ready-hold-real.js), off.
// Invariants: nothing here ever stops or delays another run: a fault here holds nothing, and says so in the log. Guard: test/unit/api/ready/ready-hold.test.js.
import {HOLD_MICRO, holds, listed, maxMicro, testCost, testSpent} from '../shared/ready-test.js';
import {HOLDS_COUNTED, MAX_HOLDS_DAY, holdsReal} from '../shared/ready-hold-real.js';
import {notify} from '../shared/notify.js';
import {readyToken} from './ready-morning.js';
import {LIVE} from './ready-line.js';
import {serverGone, takenFrom} from './ready-turn.js';

const HOLD_MS = 24 * 3600_000, RUN_MS = 3 * 3600_000, CLOSE_MS = 10_000, TAKEN_CLOSE_MS = 3000, SITE = 'https://www.jobadabra.top';

/** May this run's form be held, asked as it starts? Marks it when yes. The address was checked when the run was handed over (testRefusal); asked again here, as the install may have been named only since: every form on our own site. */
export async function mayHold(env, row, now = new Date()) {
  try {
    if (row?.held) {   // Fill again on a run held before: its server is closed (api/ready-again.js) and never starts twice (held.mjs), so this fill goes to a server of the usual kind
      if (row.held === 1) await env.STATS.prepare('UPDATE ready_batches SET held = 2 WHERE id = ?').bind(row.id).run();
      return false;
    }
    if (!holds(env, row)) return false;
    if (!listed(env, row.install)) {   // a real employer's form (shared/ready-hold-real.js): one a run, a few a day
      const {n} = await env.STATS.prepare('SELECT COUNT(*) AS n FROM ready_jobs WHERE batch = ?').bind(row.id).first();
      if (n !== 1) return false;
      const since = new Date(now.getTime() - 86400_000 + RUN_MS).toISOString();
      return (await env.STATS.prepare(`UPDATE ready_batches SET held = 1 WHERE id = ? AND held = 0 AND ${HOLDS_COUNTED} < ?`).bind(row.id, row.install, since, MAX_HOLDS_DAY).run()).meta.changes === 1;
    }
    const {n, ours} = await env.STATS.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(host = ?), 0) AS ours FROM ready_jobs WHERE batch = ?').bind(new URL(env.READY_SITE || SITE).hostname, row.id).first();
    if (!n || ours !== n) return false;
    const {micro, openMicro} = await testCost(env);   // this run's fill is in it already; its day may not be, when the switch went on after the run was taken (Codex on jobadabra-web #783)
    if (micro + openMicro + HOLD_MICRO > maxMicro(env)) return false;
    return (await env.STATS.prepare('UPDATE ready_batches SET held = 1 WHERE id = ?').bind(row.id).run()).meta.changes === 1;
  } catch (error) { console.error(`held form not begun: ${error.message}`); return false; }
}

const began = row => Date.parse(row.expires_at) - RUN_MS;   // `expires_at` is the run's start plus api/ready.js RUN_HOURS
const BEGIN_MS = 10 * 60_000;   // for a test's server to begin
/** A real form's time once it is filled and waits for its person: READY_HOLD_REAL_HOURS, 1 by default. */
const waitMs = env => (Number(env.READY_HOLD_REAL_HOURS) > 0 ? Number(env.READY_HOLD_REAL_HOURS) : 1) * 3600_000;

/**
 * When a held form's time is over (ms). A test install's: the server's whole day from the run's start (held.mjs HOLD_MS). A real one's: its waiting time from when the run stopped filling, never past that day;
 * while it still fills there is no end (a run has its own time limit, api/ready-tick.js), so nobody's form is closed in the middle of a fill.
 */
export const heldUntil = (env, row) => {
  if (listed(env, row.install)) return began(row) + HOLD_MS + BEGIN_MS;
  const day = began(row) + HOLD_MS;
  return row.state === 'finished' && row.finished_at ? Math.min(Date.parse(row.finished_at) + waitMs(env), day) : day;
};

/** Whether a held form's time still runs. */
export const holding = (env, row, now) => row.held === 1 && now.getTime() < heldUntil(env, row);

/** At the run's own time limit: whether its server stays, as one with a filled form does until the hold's end. A run that filled nothing holds nothing and is closed as every other (Claude review on jobadabra-web #783). */
export async function keepsForm(env, row) {
  if (row.held !== 1) return false;
  return !!await env.STATS.prepare("SELECT 1 AS yes FROM ready_jobs WHERE batch = ? AND state IN ('prepared', 'partial') AND cleared_at IS NULL LIMIT 1").bind(row.id).first().catch(() => null);
}

/** The run could not be sent to its server after all: nothing was held, so nothing is counted. */
export async function notHeld(env, id) {
  await env.STATS.prepare('UPDATE ready_batches SET held = 0 WHERE id = ? AND held = 1').bind(id).run().catch(error => console.error(`held form still marked: ${error.message}`));
}

/** On each 5-minute tick: a held form ends when its run was deleted (the person erased it: a close that failed then is asked again here), the switch is off, its install is no longer named, or a test install's runs reached their money limit. A close that did not arrive is tried again on the next tick. -> how many were closed */
export async function endHolds(env, now = new Date(), on = true, {closeMs = CLOSE_MS} = {}) {
  let closed = 0;
  try {
    const {results} = await env.STATS.prepare('SELECT * FROM ready_batches WHERE held = 1').all();
    if (!results.length) return 0;
    for (const row of results) {
      await holdCost(env, row, now);
      const over = !holding(env, row, now), byItself = now.getTime() >= began(row) + HOLD_MS + BEGIN_MS;   // its server ends after its own day (held.mjs HOLD_MS); a shorter time we close ourselves
      if (await ended(env, row, byItself, Math.min(closeMs, REPORT_MS)) === 'told') { closed++; continue; }   // asked first: a server that broke just before its form was closed is still told
      if (!over && !row.deleted_at && on && env.READY_HOLD === 'on' && (listed(env, row.install) ? !await testSpent(env, row.install) : holdsReal(env, row.install)) && !await allTaken(env, row).catch(() => false)) continue;
      if (!byItself && !await close(env, row.id, closeMs)) continue;
      await env.STATS.prepare('UPDATE ready_batches SET held = 2, held_ended = ? WHERE id = ?').bind(over ? 'hold_over' : 'not_held', row.id).run();
      await serverGone(env, row.id);
      closed++;
    }
  } catch (error) { console.error(`held forms not looked at: ${error.message}`); }
  return closed;
}

/**
 * What this held form has cost so far, on /admin/ai/costs beside the other scheduled jobs (job 'ready-hold'): its time held at HOLD_MICRO a day, an estimate, written at every tick while it is held, so a hold
 * that ends between ticks is at most 5 minutes short. Never throws: the count must not keep a form from being closed.
 */
async function holdCost(env, row, now) {
  const ms = Math.max(0, now.getTime() - began(row)), at = now.toISOString();
  if (!Number.isFinite(ms)) return;   // no start on the row: nothing to count
  await env.STATS.prepare(`INSERT INTO ai_cost_runs (job, run_id, day, at, usd, calls, repo, provider) VALUES ('ready-hold', ?, ?, ?, ?, 0, '', 'anthropic')
    ON CONFLICT (job, run_id) DO UPDATE SET at = excluded.at, usd = excluded.usd`).bind(row.id, at.slice(0, 10), at, HOLD_MICRO * Math.min(ms, HOLD_MS) / (24 * 3600_000) / 1e6).run().catch(error => console.error(`held form's cost not kept: ${error.message}`));
}

/** Has the person's computer taken a job of this run, with none left that is still our server's? */
const allTaken = async (env, {id, install}) => {
  const theirs = takenFrom('?', 'j.job', 'j.batch');
  return !!await env.STATS.prepare(`SELECT 1 AS yes WHERE EXISTS (SELECT 1 FROM ready_jobs j WHERE j.batch = ? AND ${theirs})
    AND NOT EXISTS (SELECT 1 FROM ready_jobs j WHERE j.batch = ? AND j.cleared_at IS NULL AND (j.state IN ('prepared', 'partial') OR j.state IN ${LIVE}) AND NOT ${theirs})`).bind(id, install, id, install).first();
};

/** The computer just took `job`: its held server is closed now, so an open phone page ends instead of taking words that reach nobody. A server still holding another job of this person stays, and the page's own question
 * (website/public/ready-form.js) ends the taken one. Never throws: the take stands, and the tick asks again. */
export async function endTakenHold(env, install, job) {
  try {
    const {results} = await env.STATS.prepare('SELECT b.* FROM ready_jobs j JOIN ready_batches b ON b.id = j.batch WHERE b.install = ? AND j.job = ? AND b.held = 1').bind(install, job).all();
    for (const row of results) {
      if (!await allTaken(env, row) || !await close(env, row.id, TAKEN_CLOSE_MS)) continue;
      await env.STATS.prepare("UPDATE ready_batches SET held = 2, held_ended = 'not_held' WHERE id = ?").bind(row.id).run();
      await serverGone(env, row.id);
    }
  } catch (error) { console.error(`taken form not closed: ${error.message}`); }
}

const BROKE = {lost: 'its server stopped', failed: 'its server did not start', empty: 'no form was filled'}, REPORT_MS = 5000;
const ENDED_AS = {time: 'hold_over', lost: 'server_stopped', failed: 'server_stopped'};   // what the app is told (api/ready-held-state.js)
/**
 * Did this form's server end by itself? Then the run is no longer held, and the owner is told when it broke: codes and minutes only.
 * Why (21 Dec 2026, skill catch-problems-first): a server that stopped under a person's open form was only in the runner's log. A message Telegram did not take is tried again at the next tick, until the form's day is over (`last`).
 * -> 'told' (nothing is left to do) or ''. Never throws: a report that fails leaves the form as it was.
 */
async function ended(env, row, last, ms) {
  try {
    if (!env.READY_RUNNER) return '';
    const reply = await answerIn(env.READY_RUNNER.fetch(new Request(`https://runner/report?batch=${row.id}`, {signal: AbortSignal.timeout(ms)})), ms), form = reply?.ok ? (await reply.json()).form : null;
    if (!form?.ended) return '';
    await env.STATS.prepare('UPDATE ready_batches SET held_ended = ? WHERE id = ?').bind(ENDED_AS[form.ended] || 'not_held', row.id).run();   // kept even when the note below does not go out
    const sent = !BROKE[form.ended] || (await notify(env, {event: 'held-form-ended', text: `☁️ A form held open on our servers ended by itself: ${BROKE[form.ended]} (${form.ended}), after ${Math.round((form.endedAt - form.began) / 60_000)} minutes. Run ${row.id.slice(0, 8)}.`})).status === 200;
    await serverGone(env, row.id);   // the form is gone: the person's computer may take the job
    if (sent || last) await env.STATS.prepare('UPDATE ready_batches SET held = 2 WHERE id = ? AND held = 1').bind(row.id).run();
    return 'told';
  } catch (error) { console.error(`held form not looked at: ${error.message}`); return ''; }
}

/** -> true once the form's server has closed, or holds nothing any more (410). Any other answer is a no, and so is no answer in `ms`: everyone's runs start after this on the same tick (Codex on jobadabra-web #783), and the next tick asks again. */
async function close(env, id, ms) {
  if (!env.READY_RUNNER) return false;
  const asked = env.READY_RUNNER.fetch(new Request(`https://runner/close?batch=${id}&t=${encodeURIComponent(await readyToken(env, id))}&hold=1`, {method: 'POST', signal: AbortSignal.timeout(ms)})).catch(() => null);
  const reply = await answerIn(asked, ms);
  return !!reply && (reply.ok || reply.status === 410);
}

/** The answer, or null when there is none in `ms`. */
async function answerIn(asked, ms) {
  let timer;
  try { return await Promise.race([asked, new Promise(done => { timer = setTimeout(() => done(null), ms); })]); } finally { clearTimeout(timer); }
}
