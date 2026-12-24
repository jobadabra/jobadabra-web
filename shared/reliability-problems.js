// What went wrong on our side, per job, for the block under the reliability graph on /admin/growth/app and for two of its alerts (shared/reliability-alert.js).
// Why (owner, 23 Dec 2026, on the drawn picture: "Yes, with the 2 texts", "Yes, add the switch"): the app's own count reports (shared/learned-report.js), one per job, "n of m" never a bare percent.
// Guard: test/unit/shared/reliability-problems.test.js.
import {notUsers} from './not-users.js';

const DAY = 86400_000, DAYS = 30;
export const ROWS = [['step', 'Finished without any help from the person'], ['falseCheck', 'Asked for a check that was not there'], ['checkBack', 'A check came back after it was solved'],
  ['refused', 'The form refused a Send'], ['notTaken', 'The form did not take an answer'], ['held', 'An answer we held back'], ['corrected', 'An answer the person corrected'], ['clicksDropped', 'Clicks dropped in the live view']];

/** telemetry rows of kind 'application' -> one entry per install and job: a later report replaces what it names. `first`/`last`: when it was first and last heard. */
export function jobsOf(rows) {
  const jobs = new Map();
  for (const row of rows) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }
    const key = `${row.install}|${data.job}`, before = jobs.get(key);
    jobs.set(key, {...before, ...data, install: row.install, version: row.version, first: before?.first || row.at, last: row.at});
  }
  return [...jobs.values()];
}

/** [{key, label, part, whole}] in the card's order: `whole` = the jobs where it is known. The first row counts the jobs that needed no step. Pure. */
export function problemRows(jobs) {
  return ROWS.map(([key, label]) => {
    const known = jobs.filter(job => (key === 'step' ? typeof job.step === 'boolean' : Array.isArray(job.problems)));
    return {key, label, part: known.filter(job => (key === 'step' ? !job.step : job.problems.includes(key))).length, whole: known.length};
  });
}

/** The application reports of the last `days`, oldest first. Real users; `own` adds the computers marked "Not a user" (never a build nobody released). */
export async function applicationRows(env, now, {own = false, days = DAYS} = {}) {
  const from = new Date(now.getTime() - days * DAY).toISOString().slice(0, 10);
  const mine = own ? await notUsers(env) : [];
  const read = (table, more = '', ...args) => env.STATS.prepare(`SELECT install, at, version, data FROM ${table} WHERE kind = 'application' AND day >= ? ${more} ORDER BY day, at`).bind(from, ...args).all();
  const rows = (await read('telemetry_users')).results || [];
  if (!mine.length) return rows;
  const ours = (await read('telemetry', `AND install IN (${mine.map(() => '?').join(', ')}) AND version <> '0.0.1' AND version NOT GLOB '*.*.0' AND version NOT GLOB '*-alpha'`, ...mine)).results || [];
  return [...rows, ...ours].sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** The block's data, or null when the database did not answer. */
export async function problemsData(env, now = new Date(), options = {}) {
  if (!env.STATS) return null;
  return {rows: problemRows(jobsOf(await applicationRows(env, now, options)))};
}
