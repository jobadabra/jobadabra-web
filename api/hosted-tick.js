// Hosted Always on, the cron side (spec docs/superpowers/specs/2026-10-16-hosted-always-on.md §1, §5): every 5 minutes (the one existing cron) the Worker scans due schedules, applies the guards, and puts one
// message per run on the Queue (env.HOSTED_QUEUE); the runner Worker (workers/hosted-runner) starts the container. The Worker only enqueues. Guard: test/unit/shared/hosted/hosted-guards.test.js.
import {hoursNow, proNow} from '../shared/pro-now.js';
import {digestOf} from '../shared/guard.js';
import {hostedOn, INACTIVE_DAYS, startRun} from '../shared/hosted.js';
import {monthStopUsd, trialUsd} from '../shared/free-ai.js';

export const BATCH = 50, MONTH_COMPUTE_MICRO = 1_500_000, SITE = 'https://www.jobadabra.top';
const DAY = 24 * 60 * 60 * 1000, HOUR = 60 * 60 * 1000;
const num = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
const count = async (kv, key) => Number(kv ? await kv.get(key) : 0) || 0;

/** Whether the Free AI day or month stop is reached (one definition for the tick and the test run; both apply it to trial runs only). */
export async function freeStopped(env, stamp) {
  const day = stamp.slice(0, 10), month = day.slice(0, 7);
  return await count(env.WAITLIST, `freeai:usd:${day}`) >= num(env.FREE_AI_STOP_USD, 10) * 1e6 || await count(env.WAITLIST, `freeai:usdm:${month}`) >= monthStopUsd(env) * 1e6;
}
/** Whether this install's lifetime trial budget ($2 by default) is spent. */
export async function trialSpent(env, install) { return await count(env.WAITLIST, `freeai:life:${await digestOf(install)}`) >= trialUsd(env) * 1e6; }
/** Runs started today, all and trial ones: against HOSTED_MAX_RUNS_DAY and HOSTED_TRIAL_MAX_RUNS_DAY. */
export async function runsToday(env, day, now = new Date()) {
  const {results} = await env.STATS.prepare('SELECT a.plan, a.status AS payment, s.install, COUNT(*) AS n FROM hosted_runs r JOIN pro_accounts a ON a.id = r.account LEFT JOIN hosted_schedules s ON s.account = r.account WHERE r.started_at >= ? GROUP BY r.account').bind(`${day}T00:00:00`).all();
  let all = 0, trial = 0;
  for (const row of results) { all += row.n; if (!(await proNow(env, row, now))) trial += row.n; }
  return {all, trial};
}
/** This month's compute debited to an account, micro-USD: at MONTH_COMPUTE_MICRO the account is paused as 'guard'. */
export async function monthSpent(env, account, day) {
  return (await env.STATS.prepare('SELECT COALESCE(SUM(compute_micro), 0) AS micro FROM hosted_runs WHERE account = ? AND started_at >= ?').bind(account, `${day.slice(0, 7)}-01`).first()).micro;
}
/** Whether a run of this account is open (started, unfinished, its token not expired). */
export async function openRun(env, account, stamp) {
  return env.STATS.prepare('SELECT id FROM hosted_runs WHERE account = ? AND finished_at IS NULL AND expires_at > ?').bind(account, stamp).first();
}
export const dayCaps = env => ({all: num(env.HOSTED_MAX_RUNS_DAY, 2000), trial: num(env.HOSTED_TRIAL_MAX_RUNS_DAY, 1500)});

async function pause(env, schedule, reason, now) {
  await env.STATS.prepare("UPDATE hosted_schedules SET state = 'paused', pause_reason = ? WHERE account = ?").bind(reason, schedule.account).run();
  return reason;
}

// A "trial over" pause ends by itself when the account is Pro (bought, or a promo code): nothing else wakes it. Every other pause, and a switch off, stays.
async function resume(env, now) {
  const {results} = await env.STATS.prepare("SELECT s.account, s.install, a.plan, a.status AS payment FROM hosted_schedules s JOIN pro_accounts a ON a.id = s.account WHERE s.state = 'paused' AND s.pause_reason = 'trial-over'").all();
  for (const row of results) if (await proNow(env, row, now)) await env.STATS.prepare("UPDATE hosted_schedules SET state = 'on', pause_reason = NULL WHERE account = ?").bind(row.account).run();
}

// -> {enqueued, paused: {reason: n}, held} (held: due but kept for the next tick by a global cap).
export async function tick(env, now = new Date()) {
  const out = {enqueued: 0, paused: {}, held: 0};
  if (!hostedOn(env) || !env.STATS) return out;
  const stamp = now.toISOString(), day = stamp.slice(0, 10);
  // A run that never posted (container crashed, Worker restarted) is failed once its token has expired, so its slot is not stuck.
  // It keeps what the runner Worker saw (api/hosted-consume.js), else says that nothing came. A site without the reason column still fails the run.
  const expire = also => env.STATS.prepare(`UPDATE hosted_runs SET status = 'failed', finished_at = ?${also} WHERE finished_at IS NULL AND expires_at < ?`).bind(stamp, stamp).run();
  await expire(", error = COALESCE(error, 'No result came back in time, and the cloud server did not say why')").catch(() => expire(''));
  await resume(env, now);
  // freq_hours 0 is "Only when I ask" (shared/hosted.js schedule): on, with no scheduled search.
  const {results: due} = await env.STATS.prepare(`SELECT s.account, s.install, s.freq_hours, s.next_run_at, s.last_seen_at, a.plan, a.status AS payment FROM hosted_schedules s JOIN pro_accounts a ON a.id = s.account
    WHERE s.state = 'on' AND s.freq_hours > 0 AND s.next_run_at <= ? ORDER BY s.next_run_at LIMIT ?`).bind(stamp, BATCH).all();
  const today = await runsToday(env, day, now);
  let allToday = today.all, trialToday = today.trial;
  const freeIsStopped = await freeStopped(env, stamp);
  for (const schedule of due) {
    const trial = !(await proNow(env, schedule, now));
    const note = async reason => { out.paused[reason] = (out.paused[reason] || 0) + 1; await pause(env, schedule, reason, now); };
    if (now.getTime() - Date.parse(schedule.last_seen_at) > INACTIVE_DAYS * DAY) { await note('inactive'); continue; }
    if (trial && await trialSpent(env, schedule.install)) { await note('trial-over'); continue; }
    if (await monthSpent(env, schedule.account, day) >= MONTH_COMPUTE_MICRO) { await note('guard'); continue; }
    if (allToday >= dayCaps(env).all || (trial && (trialToday >= dayCaps(env).trial || freeIsStopped))) { out.held++; continue; }
    if (!env.HOSTED_QUEUE) { out.held++; continue; }
    const run = await startRun(env, schedule, now, undefined, true);
    if (!run && await openRun(env, schedule.account, stamp)) continue;   // a run is open (the person's Test): its schedule is not moved, the next tick asks again
    // Whether or not the slot was new, the schedule moves on; a slot that already has a run is never started twice.
    await env.STATS.prepare('UPDATE hosted_schedules SET next_run_at = ? WHERE account = ?').bind(new Date(now.getTime() + hoursNow(!trial, schedule.freq_hours) * HOUR).toISOString(), schedule.account).run();
    if (!run) continue;
    await env.HOSTED_QUEUE.send({run: run.id, token: run.token, site: env.HOSTED_SITE || SITE, account: await digestOf(schedule.account)});
    out.enqueued++; allToday++; if (trial) trialToday++;
  }
  return out;
}
