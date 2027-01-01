// Hosted Always on, the daily digest e-mail (spec docs/superpowers/specs/2026-10-16-hosted-always-on.md §4c): one mail per run, only when it found new matches, at most one every 4 hours,
// through the mail module's send() (limits, unsubscribe and footer are its job). A bounce or complaint turns the email channel off for the schedule. Guard: test/unit/shared/hosted/hosted-notify.test.js.
import {scoreOf} from './hosted.js';
import {read} from './hosted-storage.js';
import {addrOf, mailAllowed, send} from './mail.js';
import {joinsDaily} from './daily-mail.js';
import {hold} from './mail-hold.js';
import {mailText} from './mail-copy.js';
import {keep, waiting} from './hosted-mail-retry.js';
import {SITE, jobRows, jobText} from './mail-frame.js';
import {recipientNotificationLanguage} from './notification-preference.js';

export const DIGEST_GAP_MS = 4 * 60 * 60 * 1000, TOP = 5;
// The app's own digest bar (engine src/digest.py MIN_DIGEST_SCORE, preference digest_min_score, default 50): a scored job below it is no "match" in a mail.
// Why (owner, 2 Dec 2026, on mails listing fit 0-20 jobs as "4 new matches"): the mail took the top five of every scored job. Unscored jobs pass, as in the app. The inbox keeps every job.
export const MIN_FIT = 50;
const worthMailing = m => { const fit = scoreOf(m.fit); return fit === null || fit >= MIN_FIT; };   // the same score the mail shows (a "20" string is 20; NaN is unscored)

// Why (1 Jan 2027): a run's jobs go into the inbox before the mail, and only jobs new to the inbox are mailed, so a mail the service did not take was never sent.
// A send that failed, or that our own cap held back (rate, full), keeps its jobs for the next search's digest. They stop waiting once mailed or handed to the daily
// message, or when the person's job mail is off.
const KEEP = ['failed', 'rate', 'full'], OVER = ['daily', 'suppressed', 'unsubscribed', 'no_channel'];
// -> {sent: true} or {sent: false, why}. Never throws: a mail problem must not fail the run's result post.
export async function digest(env, account, matches, now = new Date()) {
  const found = await waiting(env, account, now), held = found || [], known = new Set(held.map(m => m.job));
  const all = [...held, ...matches.filter(m => !known.has(m.job))];
  const done = await attempt(env, account, all, now);
  if (found && KEEP.includes(done.why)) await keep(env, account, all.filter(worthMailing), now);
  else if (held.length && (done.sent || OVER.includes(done.why))) await keep(env, account, [], now);
  return done;
}

async function attempt(env, account, matches, now) {
  try {
    const good = matches.filter(worthMailing);
    if (!good.length) return {sent: false, why: matches.length ? 'below_bar' : 'empty'};
    const row = await env.STATS.prepare('SELECT a.email, s.email_channel, s.install FROM hosted_schedules s JOIN pro_accounts a ON a.id = s.account WHERE s.account = ?').bind(account).first();
    if (!row?.email || !row.email_channel) return {sent: false, why: 'no_channel'};
    const addr = await addrOf(row.email);
    // Why (#4375): best score first, a job not scored yet after every scored one, and its row with no score (no chip, shared/mail-frame.js jobRows)
    const byFit = [...good].sort((a, b) => (scoreOf(b.fit) ?? -1) - (scoreOf(a.fit) ?? -1)).slice(0, TOP).map(({title, company, fit, url}) => ({title, company, fit: scoreOf(fit), url}));
    if (await joinsDaily(env, account)) return await forDaily(env, account, {addr, row, good, byFit}, now);
    const last = await env.STATS.prepare("SELECT at FROM mail_log WHERE addr = ? AND template = 'digest' AND status = 'sent' ORDER BY at DESC LIMIT 1").bind(addr).first();
    if (last && now.getTime() - Date.parse(last.at) < DIGEST_GAP_MS) return {sent: false, why: 'gap'};
    const allowed = await mailAllowed(env, row.email, 'service');
    if (!allowed.ok) return stop(env, account, allowed.reason);
    const config = env.HOSTED_STATE ? await read(env, account, 'config.json') : null;
    const search = config ? JSON.parse(new TextDecoder().decode(config)).search : null;
    const done = await send(env, 'digest', row.email, {matches: byFit, total: good.length, search}, {now, install: row.install});
    return done.ok ? {sent: true} : stop(env, account, done.reason);
  } catch (error) {
    console.error(`hosted digest: ${error.message}`);
    return {sent: false, why: 'failed'};
  }
}

// The run's matches as a line of the one daily message (api/daily.js; owner, 14 Dec 2026: "Yes, new matches join").
async function forDaily(env, account, {addr, row, good, byFit}, now) {
  const allowed = await mailAllowed(env, row.email, 'service');
  if (!allowed.ok) return stop(env, account, allowed.reason);
  const locale = await recipientNotificationLanguage(env, addr), count = good.length, button = {text: mailText(locale, 'openInApp'), url: `${SITE}/open?view=jobs`};
  const part = {id: 'matches', n: count, title: mailText(locale, 'matchesPart'), once: true, button, keys: good.map(m => `m:${m.job}`.slice(0, 40)),
    lines: byFit.slice(0, 3).map(job => ({text: job.title, ...(job.company && {sub: job.company}), ...(Number.isInteger(job.fit) && {fit: job.fit})}))};   // drawn as rows with their score (shared/daily-mail.js), never one run-on line
  const held = await hold(env, {id: account}, {subject: mailText(locale, 'digestSubject', {count}), html: jobRows(byFit), text: jobText(byFit, locale), buttons: [button], install: row.install, part}, now);
  return {sent: false, why: held.ok ? 'daily' : held.reason};
}

// A bounce or complaint (suppressed) or an unsubscribe turns the email channel off for this schedule; other refusals (off, rate, failed) do not.
async function stop(env, account, why) {
  if (why === 'suppressed' || why === 'unsubscribed') await env.STATS.prepare('UPDATE hosted_schedules SET email_channel = 0 WHERE account = ?').bind(account).run();
  return {sent: false, why};
}
