// What Always on found while the computer is away, for an allowed phone: new jobs, and what new e-mails meant. Only what our servers already hold; the locked copy stays closed to them.
// Owner-approved design, 30 Dec 2026 (spec docs/superpowers/specs/2026-12-24-phone-copy-design.md, "Live from Always on"). The caller (api/phone-copy.js) has already checked the phone.
// Invariants: read only: nothing is written, so a phone never wakes a paused search or takes a mail decision away from the computer; nothing while Always on is off;
//   only the named fields below leave: never a mail's sender, subject or lead contact, never a job's description. Guard: test/unit/api/phone-live.test.js.
import {hostedOn} from '../shared/hosted.js';
import {accountOf} from '../shared/pro.js';
import {waiting} from './hosted-gmail.js';

export const JOBS_MAX = 100, MAIL_MAX = 50;
const SILENT = new Set(['', 'Other', 'Confirmation received']);   // not a reply the person has to read
const web = url => (/^https:\/\//.test(url || '') ? url : '');

const jobOf = row => {
  const given = JSON.parse(row.payload);
  return {id: String(row.id), title: given.title || '', company: given.company || '', place: given.location || '', mode: given.work_mode || '', fit: given.fit ?? null, link: web(given.url), at: row.at};
};
const mailOf = one => ({id: one.id, kind: one.kind, company: one.company || one.lead?.company || '', role: one.role || one.lead?.title || '', line: one.summary || '', interview: one.interview_at || '', zone: one.interview_zone || '', date: one.date || ''});

/**
 * -> {on: false} while there is nothing live for this computer, else {on: true, at, searched, seen, paused, jobs, mail}. `mail` is null while Gmail is not read on our servers.
 * A job the computer's copy could already hold (it arrived before the copy was made) is left out, so nothing shows twice; with no copy, the newest ones go.
 * A mail decision stays here only until the computer has applied it, so those never repeat.
 */
export async function live(env, install, now = new Date()) {
  const off = {on: false};
  if (!hostedOn(env) || !env.HOSTED_STATE) return off;
  const account = await accountOf(env, install);
  if (!account) return off;
  const schedule = await env.STATS.prepare('SELECT state, last_seen_at FROM hosted_schedules WHERE account = ?').bind(account.id).first();
  if (!schedule || schedule.state === 'off') return off;
  const copy = await env.STATS.prepare('SELECT at FROM phone_copies WHERE install = ?').bind(install).first();
  const {results} = await env.STATS.prepare('SELECT id, payload, at FROM hosted_inbox WHERE account = ? AND at > ? ORDER BY at DESC, id DESC LIMIT ?').bind(account.id, copy?.at || '', JOBS_MAX).all();
  const ran = await env.STATS.prepare("SELECT MAX(finished_at) AS at FROM hosted_runs WHERE account = ? AND status = 'ok'").bind(account.id).first();
  const decisions = await waiting(env, account.id);
  const mail = decisions && decisions.filter(one => one.relevant && !one.not_hiring && !SILENT.has(one.kind)).slice(-MAIL_MAX).reverse().map(mailOf);
  return {on: true, at: now.toISOString(), searched: ran?.at || null, seen: schedule.last_seen_at, paused: schedule.state === 'paused', jobs: results.map(jobOf), mail};
}
