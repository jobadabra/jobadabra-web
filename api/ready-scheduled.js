// Scheduled runs on our servers (Ready to send and Apply for me while the computer is off): who may send one, its limits, and what the app asks when the computer wakes.
// Owner, 13 Dec 2026 (relayed by the coordinator): "Both schedules"; Pro with credit, 6 forms a day, and a daily total for everyone with an alert. A scheduled batch names its `run` (the time it is for).
// Invariants: every run needs the switch, the stored consent, Pro with credit, at most 3 forms and no LinkedIn page; the same run sent twice is the first one, untouched; each limit is taken in one statement, and given back when the run is not stored.
// Guard: test/unit/api/ready/ready-scheduled.test.js.
import {notify} from '../shared/notify.js';
import {agreed, cloudOn} from './ready-consent.js';
import {creditRefusal, isPro} from './ready-read-access.js';

export const RUN_FORMS = 3, DAY_FORMS = 6, ALL_FORMS = 300;
const ALL = 'all', NEAR = 0.8, KEEP_DAYS = 30;
const over = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
const dayOf = now => now.toISOString().slice(0, 10);

/** The run a batch names: '' for none, null when it is not a time like 2026-12-14T08:00. Pure. */
export function runOf(value) {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
}

/** LinkedIn stays on the person's own computer (the login-wall rule): never a form our servers open. Pure. */
export function isLinkedIn(url) {
  try { return /(^|\.)(linkedin\.com|lnkd\.in)$/.test(new URL(String(url)).hostname.toLowerCase().replace(/\.+$/, '')); } catch { return false; }
}

/** Whether application data of this install may be taken at all. Checked at the batch, before a run starts and before each press. -> null, or {status, error, code}. */
export async function dataRefusal(env, install) {
  return await agreed(env, install) ? null : {status: 403, code: 'consent', error: 'Say yes in the app first: your CV and answers are not sent without it.'};
}

/** The rules of one scheduled run, before anything is stored or counted. -> null, or {status, error, code}. */
export async function runRefusal(env, install, jobs, now = new Date()) {
  if (!cloudOn(env)) return {status: 404, code: 'off', error: 'Scheduled runs on our servers are not available yet.'};
  const no = await dataRefusal(env, install);
  if (no) return no;
  if (jobs.length > RUN_FORMS) return {status: 400, code: 'too-many', error: `A scheduled run takes at most ${RUN_FORMS} forms.`};
  const credit = await creditRefusal(env, install, now);
  if (credit) return {...credit, code: 'credit'};
  if (!(await isPro(env, install))) return {status: 402, code: 'pro', error: 'Runs while your computer is off are part of Pro.'};
  return null;
}

const take = (env, who, n, max, now) => (n > max ? null : env.STATS.prepare(`INSERT INTO ready_read_days (install, day, fills) VALUES (?, ?, ?) ON CONFLICT (install, day) DO UPDATE SET fills = fills + excluded.fills
  WHERE fills + excluded.fills <= ? RETURNING fills`).bind(who, dayOf(now), n, max).first());
const back = (env, who, n, now) => env.STATS.prepare('UPDATE ready_read_days SET fills = MAX(0, fills - ?) WHERE install = ? AND day = ?').bind(n, who, dayOf(now)).run();

/** Takes `n` forms of today's (UTC) limits: the install's, then everyone's. -> null, or {status: 429, error, code, limit}. */
export async function takeForms(env, install, n, now = new Date()) {
  const mine = over(env.READY_FILL_DAY_MAX, DAY_FORMS), all = over(env.READY_FILL_ALL_DAY_MAX, ALL_FORMS);
  if (!(await take(env, install, n, mine, now))) return {status: 429, code: 'day', limit: mine, error: `Today's ${mine} forms on our servers are used up. They start again tomorrow (00:00 UTC).`};
  const total = await take(env, ALL, n, all, now);
  if (!total) await back(env, install, n, now);
  await tellOwner(env, total ? total.fills : null, all, now);
  return total ? null : {status: 429, code: 'all', limit: all, error: 'Our servers have filled all the forms they can today. They start again tomorrow (00:00 UTC).'};
}
/** The run was not stored after all: its forms are not counted. */
export async function giveBack(env, install, n, now = new Date()) { await back(env, install, n, now); await back(env, ALL, n, now); }

// The owner hears once a day that the total is near, and once that it is reached. Never throws: an alert never refuses a run.
async function tellOwner(env, used, all, now) {
  try {
    const level = used === null ? 2 : used >= all * NEAR ? 1 : 0;
    if (!level) return;
    const told = await env.STATS.prepare('UPDATE ready_read_days SET fills_alerted = ? WHERE install = ? AND day = ? AND fills_alerted < ?').bind(level, ALL, dayOf(now), level).run();
    if (told.meta?.changes) await notify(env, {event: 'ready-fill-total', text: level === 2 ? `☁️ Scheduled runs reached today's total (${all} forms for everyone). New runs are refused until 00:00 UTC; people's apps run them when the computer is on.`
      : `☁️ Scheduled runs are near today's total: ${used} of ${all} forms for everyone.`});
  } catch { /* see above */ }
}

/**
 * GET /api/ready/runs?since=<ISO>: what the app asks when the computer wakes, BEFORE its own timer: which runs the server has, how each form ended, and every press it allowed. An attempt without a state may have been sent: the person checks.
 * Attempts are told even after a deletion: they hold the job's id and time only. Reads only. -> {runs: [{run, task, state, at, jobs: [{job, state, wall}]}], attempts: [{job, at, state}]}
 */
export async function runs(env, install, since, now = new Date()) {
  const floor = now.getTime() - KEEP_DAYS * 86400000, asked = Date.parse(since || ''), from = new Date(Number.isFinite(asked) ? Math.max(asked, floor) : floor).toISOString();
  const {results} = await env.STATS.prepare("SELECT b.id, b.run, b.task, b.state, b.created_at, j.job, j.state AS job_state, j.wall FROM ready_batches b JOIN ready_jobs j ON j.batch = b.id WHERE b.install = ? AND b.run != '' AND b.created_at >= ? ORDER BY b.created_at, j.job").bind(install, from).all();
  const found = new Map();
  for (const row of results) {
    if (!found.has(row.id)) found.set(row.id, {run: row.run, task: row.task, state: row.state, at: row.created_at, jobs: []});
    found.get(row.id).jobs.push({job: row.job, state: row.job_state, wall: row.wall || ''});
  }
  const {results: attempts} = await env.STATS.prepare('SELECT job, at, state FROM ready_attempts WHERE install = ? AND at >= ? ORDER BY at').bind(install, from).all();
  return {runs: [...found.values()], attempts: attempts.map(row => ({job: row.job, at: row.at, state: row.state || 'unknown'}))};
}
