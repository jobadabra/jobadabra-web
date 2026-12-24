// Scheduled runs on our servers (Ready to send and Apply for me while the computer is off): who may send one, its limits, and what the app asks when the computer wakes.
// Owner, 13 Dec 2026 (relayed by the coordinator): "Both schedules"; Pro with credit, and a daily total for everyone with an alert. A scheduled batch names its `run` (the time it is for).
// Invariants: every run needs the switch, the stored consent, Pro with credit, at most 3 forms and no LinkedIn page; the same run sent twice is the first one, untouched; each limit is taken in one statement, and given back when the run is not stored.
// Guard: test/unit/api/ready/ready-scheduled.test.js.
import {notify} from '../shared/notify.js';
import {agreed, autoOn, cloudOn} from './ready-consent.js';
import {stoppedAt} from './ready-stop-all.js';
import {creditRefusal, isPro} from './ready-read-access.js';

// Why (24 Dec 2026, owner: "for users being Pro, there should be no limit." … "per day"; "Yes, no daily limit on Pro (Recommended)"): a run is Pro's only, so no person has a number of forms a day. They are still counted, and
//   READY_FILL_DAY_MAX can set one again without a change here.
export const RUN_FORMS = 3, DAY_FORMS = Number.MAX_SAFE_INTEGER, ALL_FORMS = 300;
/** Everyone's total grows with the people who pay: this many forms a day for each active Pro account, never below ALL_FORMS. A form costs us about 1 cent (REAL_MICRO_PER_SECOND and its AI). */
export const FORMS_PER_PRO = 10;
/** The owner is told, once a day, about an install that passes this many forms (about $1): no limit, a look. */
export const TELL_FORMS = 100;
const ALL = 'all', NEAR = 0.8, KEEP_DAYS = 30;
const over = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
/** Everyone's forms of one day: READY_FILL_ALL_DAY_MAX when set, else by the active Pro accounts (a computer seen in the last 7 days). A count that fails leaves ALL_FORMS. */
export async function allForms(env, now = new Date()) {
  if (Number(env.READY_FILL_ALL_DAY_MAX) > 0) return Number(env.READY_FILL_ALL_DAY_MAX);
  const row = await env.STATS.prepare("SELECT COUNT(DISTINCT a.id) AS n FROM pro_accounts a JOIN pro_devices d ON d.account = a.id WHERE a.plan = 'pro' AND a.status = 'active' AND d.last_seen >= ?").bind(new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString()).first().catch(() => null);
  return Math.max(ALL_FORMS, (row?.n || 0) * FORMS_PER_PRO);
}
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

export const LIST_BYTES = 64 * 1024;   // the most a readiness list (links, titles and companies of 15 jobs) may take; a batch with CVs is larger
/**
 * What the headers alone can refuse, before the body is read: an install that may not send application data has only small job lists to post, so anything larger is a CV we must not read in (app versions before 13 Dec 2026 post one
 * without asking). It does not stop the upload itself: the bytes were already on their way to Cloudflare. -> null, or {status, error, code}.
 */
export async function earlyRefusal(env, install, request) {
  if (!(Number(request.headers.get('content-length')) > LIST_BYTES)) return null;
  // Why (QA #19, 18 Dec 2026): this refusal is read from the headers alone (a large body = application data), so it cannot know the task: it says what was refused, not "Full automation".
  if (!autoOn(env, install) && !cloudOn(env, install)) return {status: 404, code: 'off', error: 'Our servers do not take application data from this install: nothing was sent or kept.'};
  return dataRefusal(env, install);
}

/** The rules of one scheduled run, before anything is stored or counted. -> null, or {status, error, code}. */
export async function runRefusal(env, install, jobs, now = new Date()) {
  if (!cloudOn(env, install)) return {status: 404, code: 'off', error: 'Scheduled runs on our servers are not available yet.'};
  const no = await dataRefusal(env, install);
  if (no) return no;
  if (jobs.length > RUN_FORMS) return {status: 400, code: 'too-many', error: `A scheduled run takes at most ${RUN_FORMS} forms.`};
  const credit = await creditRefusal(env, install, now);
  if (credit) return {...credit, code: 'credit'};
  if (!(await isPro(env, install))) return {status: 402, code: 'pro', error: 'Runs while your computer is off are part of Pro.'};
  return null;
}

/** Why a run of `n` forms would be refused now: '' (it would be taken), 'off', 'consent', 'credit', 'pro', 'day' (this install's forms of today, only while READY_FILL_DAY_MAX is set) or 'all' (everyone's). `n` is a whole run, since takeForms takes all its forms or none. Reads only: nothing is counted. */
export async function refusedNow(env, install, now = new Date(), n = RUN_FORMS) {
  if (await stoppedAt(env)) return 'off';
  const no = await runRefusal(env, install, [], now);
  if (no) return no.code;
  const used = async who => (await env.STATS.prepare('SELECT fills FROM ready_read_days WHERE install = ? AND day = ?').bind(who, dayOf(now)).first())?.fills || 0;
  if (await used(install) + n > over(env.READY_FILL_DAY_MAX, DAY_FORMS)) return 'day';
  return await used(ALL) + n > await allForms(env, now) ? 'all' : '';
}

const take = (env, who, n, max, now) => (n > max ? null : env.STATS.prepare(`INSERT INTO ready_read_days (install, day, fills) VALUES (?, ?, ?) ON CONFLICT (install, day) DO UPDATE SET fills = fills + excluded.fills
  WHERE fills + excluded.fills <= ? RETURNING fills`).bind(who, dayOf(now), n, max).first());
const back = (env, who, n, now) => env.STATS.prepare('UPDATE ready_read_days SET fills = MAX(0, fills - ?) WHERE install = ? AND day = ?').bind(n, who, dayOf(now)).run();

/** Takes `n` forms of today's (UTC) limits: the install's, then everyone's. -> null, or {status: 429, error, code, limit}. */
export async function takeForms(env, install, n, now = new Date()) {
  const mine = over(env.READY_FILL_DAY_MAX, DAY_FORMS), all = await allForms(env, now), own = await take(env, install, n, mine, now);
  if (!own) return {status: 429, code: 'day', limit: mine, error: `Today's ${mine} forms on our servers are used up. They start again tomorrow (00:00 UTC).`};
  const total = await take(env, ALL, n, all, now);
  if (!total) await back(env, install, n, now);
  await tellOwner(env, total ? total.fills : null, all, now);
  if (total && own.fills >= TELL_FORMS) await tellHeavy(env, install, own.fills, now);
  return total ? null : {status: 429, code: 'all', limit: all, error: 'Our servers have filled all the forms they can today. They start again tomorrow (00:00 UTC).'};
}
/** The run was not stored after all, or the computer took it back: its forms are not counted on the day (`now`) they were taken. */
export async function giveBack(env, install, n, now = new Date()) { await back(env, install, n, now); await back(env, ALL, n, now); }

// The owner hears once a day about an install with many forms. Never throws.
async function tellHeavy(env, install, forms, now) {
  try {
    const told = await env.STATS.prepare('UPDATE ready_read_days SET fills_alerted = 1 WHERE install = ? AND day = ? AND fills_alerted = 0').bind(install, dayOf(now)).run();
    if (told.meta?.changes) await notify(env, {event: 'ready-fill-heavy', text: `☁️ One Pro installation (${install.slice(0, 8)}) sent ${forms} forms to our servers today, about $${(forms / 100).toFixed(0)}. Nothing is refused.`});
  } catch { /* an alert never refuses a run */ }
}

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
 * POST /api/ready/takeback {task, run}: the computer is on again and wants to do this run itself. One answer decides who does it: `held: false` = the server will never run it, `held: true` = it started, so the computer must not.
 * Why (13 Dec 2026): asking "do you have it?" is not enough: a hand-over still on its way would arrive after the "no" and both would apply. A run the server does not know is written as taken back, so a late arrival finds it
 * (the same run sent twice is the first one); a queued one is taken with the same one-statement claim the cron starts it with. Needs no consent and no switch: it only takes work away. -> {status, body}
 */
export async function takeBack(env, install, given, now = new Date()) {
  const run = runOf(given?.run), task = given?.task;
  if (!run || !['fill', 'auto'].includes(task)) return {status: 400, body: {ok: false, error: 'bad run'}};
  const at = now.toISOString(), night = run.slice(0, 10);
  const find = () => env.STATS.prepare('SELECT id, state, created_at FROM ready_batches WHERE install = ? AND night = ? AND task = ? AND run = ?').bind(install, night, task, run).first();
  const answer = held => ({status: 200, body: {ok: true, held}});
  let row = await find();
  if (!row) {
    const closed = await env.STATS.prepare("INSERT INTO ready_batches (id, install, night, created_at, task, run, state, deleted_at) VALUES (?, ?, ?, ?, ?, ?, 'deleted', ?) ON CONFLICT DO NOTHING").bind(crypto.randomUUID(), install, night, at, task, run, at).run();
    if (closed.meta?.changes) return answer(false);
    row = await find();   // it arrived between the two
  }
  const took = await env.STATS.prepare("UPDATE ready_batches SET state = 'deleted', deleted_at = ? WHERE id = ? AND state = 'queued'").bind(at, row.id).run();
  if (took.meta?.changes) {
    const gone = await env.STATS.prepare('UPDATE ready_jobs SET cleared_at = ? WHERE batch = ? AND cleared_at IS NULL').bind(at, row.id).run();
    await giveBack(env, install, gone.meta?.changes || 0, new Date(row.created_at));
    await env.HOSTED_STATE.delete(`ready/${install}/${row.id}.json`);
    return answer(false);
  }
  // Why (13 Dec 2026, Gitar on #720): a run the server gave up on before any form started (its container never came) is the computer's again, or nobody would ever do it. A form that started, was pressed or was stopped by the person is not:
  // a finished run presses nothing more (api/ready-auto.js reserve refuses it), and a run still going may start its forms at any moment.
  const touched = await env.STATS.prepare("SELECT 1 AS n FROM ready_jobs WHERE batch = ? AND (started_at IS NOT NULL OR attempt IS NOT NULL OR state NOT IN ('queued', 'failed'))").bind(row.id).first();
  return answer(!!touched || !['deleted', 'finished'].includes((await find())?.state));
}

/**
 * GET /api/ready/runs?since=<ISO>: what the app asks when the computer wakes, BEFORE its own timer: which runs the server has, how each form ended, and every press it allowed. An attempt without a state may have been sent: the person checks.
 * Attempts are told even after a deletion: they hold the job's id and time only. Reads only. -> {runs: [{run, task, state, at, jobs: [{job, state, wall, at (when it ended), left (required fields still empty), human (a robot check on the page; null: the server could not judge it); both null for task 'auto', which measures neither, owner ('computer', 'server' or '': who works on the job now), turn (its number, null: never locked)}]}], attempts: [{job, at, state, ended (api/ready-lock.js ENDED, ANSWERS, '': no word)}]}
 */
export async function runs(env, install, since, now = new Date()) {
  const floor = now.getTime() - KEEP_DAYS * 86400000, asked = Date.parse(since || ''), from = new Date(Number.isFinite(asked) ? Math.max(asked, floor) : floor).toISOString();
  const {results} = await env.STATS.prepare("SELECT b.id, b.run, b.task, b.state, b.created_at, j.job, j.state AS job_state, j.wall, j.at AS job_at, j.left_empty, j.human_check, l.owner, l.turn AS job_turn, l.until FROM ready_batches b JOIN ready_jobs j ON j.batch = b.id LEFT JOIN ready_locks l ON l.install = b.install AND l.job = j.job WHERE b.install = ? AND b.run != '' AND b.created_at >= ? ORDER BY b.created_at, j.job").bind(install, from).all();
  const found = new Map();
  for (const row of results) {
    if (!found.has(row.id)) found.set(row.id, {run: row.run, task: row.task, state: row.state, at: row.created_at, jobs: []});
    found.get(row.id).jobs.push({job: row.job, state: row.job_state, wall: row.wall || '', at: row.job_at || '', left: row.task === 'fill' ? row.left_empty ?? null : null, human: row.task === 'fill' && row.human_check !== null ? !!row.human_check : null, owner: row.until > now.toISOString() ? row.owner : '', turn: row.job_turn ?? null});   // an Apply for me run measures neither: null, never a zero
  }
  const {results: attempts} = await env.STATS.prepare('SELECT job, at, state, ended FROM ready_attempts WHERE install = ? AND at >= ? ORDER BY at').bind(install, from).all();
  return {runs: [...found.values()], attempts: attempts.map(row => ({job: row.job, at: row.at, state: row.state || 'unknown', ended: row.ended || ''}))};
}
