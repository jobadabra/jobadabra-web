// What Always on found while the computer is away, for an allowed phone: new jobs, and what new e-mails meant. Only what our servers already hold; the locked copy stays closed to them.
// Owner-approved design, 30 Dec 2026 (spec docs/superpowers/specs/2026-12-24-phone-copy-design.md, "Live from Always on"). The caller (api/phone-copy.js) has already checked the phone.
// Invariants: read only: nothing is written, so a phone never wakes a paused search or takes a mail decision away from the computer; nothing while Always on is off;
//   only the named fields below leave: never a mail's sender, subject or lead contact, and a job's description only as `posting` (asked for by the moved account's
//   lists, api/store-phone.js), never on this route's own answer. Guard: test/unit/api/phone-live.test.js.
import {hostedOn} from '../shared/hosted.js';
import {readAccount} from '../shared/pro.js';
import {waiting} from './hosted-gmail.js';

export const JOBS_MAX = 100, MAIL_MAX = 50;
const PULL_MS = 30 * 60_000;   // a job may arrive after the computer's last look and before it uploads its copy: the phone drops one whose link its copy holds
const SILENT = new Set(['', 'Other', 'Confirmation received']);   // not a reply the person has to read
const web = url => (/^https:\/\//.test(url || '') ? url : '');

// What the search kept of the posting, under the names a job's record has (shared/store/phone-lists.js item). Why (2 Jan 2027): a job Always on found opened on the
// phone with no reason, facts or description, though the server held them.
const postingOf = given => Object.fromEntries(Object.entries({reason: given.line, posting_text: given.description, posted: given.posted, salary: given.salary, contract: given.contract,
  seniority: given.seniority, languages: given.languages}).filter(([, value]) => value));
const jobOf = full => row => {
  const given = JSON.parse(row.payload);
  return {id: String(row.id), title: given.title || '', company: given.company || '', place: given.location || '', mode: given.work_mode || '', fit: given.fit ?? null, link: web(given.url), at: row.at,
    ...(full && {posting: postingOf(given)})};
};
const mailOf = one => ({id: one.id, kind: one.kind, company: one.company || one.lead?.company || '', role: one.role || one.lead?.title || '', line: one.summary || '', interview: one.interview_at || '', zone: one.interview_zone || '', date: one.date || ''});

/**
 * -> {on: false} while there is nothing live for this computer, else {on: true, at, searched, paused, jobs, mail}. `mail` is null while Gmail is not read on our servers.
 * `copyAt`: when the computer's copy was made ('' with no copy the phone can read). Jobs from well before it are in the copy, so they are left out; with no copy, the newest ones go.
 * A mail decision stays here only until the computer has applied it, so those never repeat. A failed lookup throws: the phone keeps what it has, and is never told "off".
 */
export async function live(env, install, copyAt, now = new Date(), {posting = false} = {}) {
  const off = {on: false};
  if (!hostedOn(env) || !env.HOSTED_STATE) return off;
  const account = await readAccount(env, install);
  if (!account) return off;
  const scheduleNow = () => env.STATS.prepare('SELECT state FROM hosted_schedules WHERE account = ?').bind(account.id).first();
  const since = copyAt ? new Date(Date.parse(copyAt) - PULL_MS).toISOString() : '';
  const {results} = await env.STATS.prepare('SELECT id, payload, at FROM hosted_inbox WHERE account = ? AND at > ? ORDER BY at DESC, id DESC LIMIT ?').bind(account.id, since, JOBS_MAX).all();
  const ran = await env.STATS.prepare("SELECT MAX(finished_at) AS at FROM hosted_runs WHERE account = ? AND status = 'ok'").bind(account.id).first();
  const decisions = await waiting(env, account.id, now);
  const mail = decisions && decisions.filter(one => one.relevant && !one.not_hiring && !SILENT.has(one.kind)).slice(-MAIL_MAX).reverse().map(mailOf);
  const schedule = await scheduleNow();   // asked after the reads: Always on turned off meanwhile gives nothing
  if (!schedule || schedule.state === 'off') return off;
  return {on: true, at: now.toISOString(), searched: ran?.at || null, paused: schedule.state === 'paused', jobs: results.map(jobOf(posting)), mail};
}
