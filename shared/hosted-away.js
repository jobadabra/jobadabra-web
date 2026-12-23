// Always on while the app stays closed (owner, 23 Dec 2026: "14 days, with a check"): the search goes on for INACTIVE_DAYS, a mail two days before the pause names the search and asks if it is still right, and one press
// (in that mail or in the pause mail) starts the days again. Mails: admin/mail-lifecycle.js; the pause itself: api/hosted-tick.js.
// Why the check: on 3 Dec 2026 the 14 days became 3, because an old test profile kept sending job mails for two weeks. The search named in the mail shows such a profile to the person, and one press stops it.
// Invariants: opening the link changes nothing (a mail scanner opens links), only the button does; it wakes a pause made by absence, never a switched-off, unpaid or capped search. Guard: test/unit/shared/hosted/hosted-away.test.js.
import {cardPage} from './card-page.js';
import {equal, tokenFor} from './guard.js';

const DAY = 24 * 60 * 60 * 1000, SITE = 'https://www.jobadabra.top';
export const WARN_BEFORE = 2;   // days between the question and the pause
/** Whether a pause after `days` days is asked about first: a pause within a week comes too soon for a mail two days earlier. */
export const asksFirst = days => days > 6;
/** The latest last contact of a person who is asked now, as ISO: their pause is WARN_BEFORE days away or less. */
export const askedSince = (now, days) => new Date(now.getTime() - (days - WARN_BEFORE) * DAY).toISOString();
/** When a search last touched by the app at `seen` pauses, as ISO. */
export const pausesAt = (seen, days) => new Date(Date.parse(seen) + days * DAY).toISOString();

/** The app or its owner was here: the days start again, and a pause that absence caused ends. -> whether the account has a schedule that is on. */
export async function wasHere(env, account, now = new Date()) {
  await env.STATS.prepare(`UPDATE hosted_schedules SET last_seen_at = ?,
    state = CASE WHEN state = 'paused' AND pause_reason = 'inactive' THEN 'on' ELSE state END,
    pause_reason = CASE WHEN state = 'paused' AND pause_reason = 'inactive' THEN NULL ELSE pause_reason END WHERE account = ?`).bind(now.toISOString(), account).run();
  return (await env.STATS.prepare('SELECT state FROM hosted_schedules WHERE account = ?').bind(account).first())?.state === 'on';
}

/** The signed link of the mails' button. */
export const keepLink = async (env, account) => `${SITE}/keep-searching?a=${encodeURIComponent(account)}&t=${await tokenFor(account, env, 'keep-searching')}`;

const page = (title, body, status = 200) => cardPage({title, body, status, tone: status >= 400 ? 'bad' : ''});
/** GET /keep-searching?a=<account>&t=<signed token>: a page with one button. POST: the search goes on for `days` more days. */
export async function keepSearching(request, env, days, now = new Date()) {
  const url = new URL(request.url), account = url.searchParams.get('a') || '', token = url.searchParams.get('t') || '';
  if (!account || account.length > 80 || !equal(token, await tokenFor(account, env, 'keep-searching'))) return page('This link does not work', '<p>It may be cut off. Open the link from the mail again.</p>', 400);
  if (request.method === 'POST') {
    return await wasHere(env, account, now) ? page('We keep searching', `<p>Your job search goes on for ${days} more days.</p>`)
      : page('Your job search is off', '<p>Open Jobadabra to turn it on again.</p>');
  }
  if (request.method !== 'GET') return page('Not allowed', '', 405);
  return page('Keep searching?', `<p>We search for jobs for you for ${days} more days.</p><form method="post"><button>Keep searching</button></form>`);
}
