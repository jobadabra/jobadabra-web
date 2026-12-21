// Each application the app started, from its first page to how it ended: started → filled → ready → sent per mode, and why the others stopped. The second Flow health card on /admin/growth/app.
// Why (owner, 21 Dec 2026, through coordinator 27: "Yes, build it (Recommended)"): Flow health counts a filled form handed to the person as one outcome, and most of those said only "incomplete or uncertain";
// no send by Background or Full automation was counted at all. The app now sends one `application` event per application (its desktop/lib/application-report.js), whose LAST event is the result.
// Asked and kept like App usage (shared/app-usage.js answers): at most once an hour, counts only, without the computers marked "Not a user". Guard: test/unit/shared/application-funnel.test.js.
import {answers} from './app-usage.js';
import {esc} from './html.js';
import {released} from './not-users.js';

export const FUNNEL_KEPT = 'application-funnel';
/** The app's modes, in the order of the card. */
export const MODES = {standard: 'Standard', background: 'Background', 'full-automation': 'Full automation', 'apply-for-me': 'Apply for me'};
const ENDS = {started: 'Still open', handed: 'With the person', failed: 'Failed', stopped: 'Stopped by the person', sent: 'Sent'};
const listed = names => Object.keys(names).map(name => `'${name}'`).join(', ');
const text = name => `ifNull(toString(properties.${name}), '')`;   // never null: argMax skips a null, so a send without a reason would keep the reason of the stop before it

// One row per application first (its last event decides), then counted. Only our own names: anyone can send an event with the public key.
const LAST = ['mode', 'ended', 'reason', 'site'].map(name => `argMax(${text(name)}, timestamp) AS ${name}`).join(', ');
export const FUNNEL_QUERIES = {
  rows: released(`SELECT mode, ended, reason, site, filled, ready, count() AS n FROM (SELECT distinct_id, ${text('attempt')} AS attempt, ${LAST}, max(${text('filled')} = 'true') AS filled, max(${text('ready')} = 'true') AS ready FROM events WHERE event = 'application' AND timestamp > now() - INTERVAL 30 DAY GROUP BY distinct_id, attempt) WHERE mode IN (${listed(MODES)}) AND ended IN (${listed(ENDS)}) GROUP BY mode, ended, reason, site, filled, ready ORDER BY n DESC LIMIT 1000`),
};
/** -> the kept answer (shared/app-usage.js answers). Never throws. */
export const funnelAnswers = (env, now = new Date(), fetcher = fetch) => answers(env, {queries: FUNNEL_QUERIES, key: FUNNEL_KEPT}, now, fetcher);

// The counts kept for these words, `empty` the first time. The words are compared, never joined into one: a reason is anyone's text (the public key), and one that held the joint moved its own text into the count (Codex on #773).
function entry(list, key, empty) {
  const known = list.find(each => each.key.every((word, i) => word === key[i]));
  if (known) return known.counts;
  list.push({key, counts: empty});
  return empty;
}
/** One entry per mode, all four: {mode, started, filled, ready, sent, open, why: [[ended, reason, n]], sites: [[site, sent, all]]}. `why` leaves out a form that only waits for the person's Submit. Pure. */
export function funnelOf(rows) {
  return Object.keys(MODES).map(mode => {
    const all = {mode, started: 0, filled: 0, ready: 0, sent: 0, open: 0}, why = [], sites = [];
    for (const [, ended, reason, site, filled, ready, n] of rows.filter(row => row[0] === mode)) {
      const sent = ended === 'sent';
      all.started += n;
      if (sent || ready || filled) all.filled += n;
      if (sent || ready) all.ready += n;
      if (sent) all.sent += n;
      if (ended === 'started') all.open += n;
      else if (!sent && reason !== 'ready-to-send') entry(why, [ended, reason], [0])[0] += n;
      const counts = entry(sites, [site], [0, 0]);
      counts[0] += sent ? n : 0;
      counts[1] += n;
    }
    return {...all, why: why.map(({key, counts}) => [...key, ...counts]).sort((a, b) => b[2] - a[2]), sites: sites.map(({key, counts}) => [...key, ...counts]).sort((a, b) => b[2] - a[2])};
  });
}

// The app's reason words that do not read by themselves; any other one is shown as it is, without its dashes.
const WORDS = {'captcha-runtime': 'a CAPTCHA', 'captcha-preflight': 'a CAPTCHA', 'sign-in-required': 'a sign-in', account: 'an account', 'required-question': 'a required question', file: 'a file', consent: 'a consent box', letter: 'the cover letter',
  password: 'a password', 'no-form': 'no form found', 'submission-outcome-unknown': 'not known if it was sent', 'check-unsure': 'the form check was not sure', 'by-email': 'asks for an email'};
const said = reason => esc(Object.hasOwn(WORDS, reason) ? WORDS[reason] : reason.replace(/-/g, ' '));
const cell = (n, of) => `<td style="white-space:nowrap"><b>${n}</b>${of ? ` <span class="muted">${Math.round(100 * n / of)}%</span>` : ''}</td>`;
/** The card. `data`: funnelAnswers' answer; without a PostHog key or any answer it says so. */
export function funnelCard(data) {
  const modes = data?.rows ? funnelOf(data.rows.rows || []) : [], any = modes.some(mode => mode.started);
  const lines = modes.map(({mode, started, filled, ready, sent, open, why, sites}) => `<tr><td style="white-space:nowrap">${MODES[mode]}</td><td><b>${started}</b></td>${[filled, ready, sent].map(n => cell(n, started)).join('')}<td>${open}</td>
<td class="muted">${why.slice(0, 4).map(([ended, reason, n]) => `${ENDS[ended]}${reason ? `: ${said(reason)}` : ''} ×${n}`).join('<br>') || '–'}</td>
<td class="muted">${sites.slice(0, 4).map(([site, done, all]) => `${said(site || 'other')} ${done} of ${all}`).join('<br>') || '–'}</td></tr>`).join('');
  const empty = data?.noKey ? 'PostHog is not connected.' : data?.rows ? 'No applications reported yet: they come with the first app version that sends them.' : 'PostHog did not answer yet.';
  return `<section class="card" id="applications" style="margin-bottom:12px"><h2>📮 Applications: from started to sent</h2><small class="muted">the last 30 days, per way of applying, % of those started. Ready = nothing left but Submit${data?.problem ? ` · ⚠️ ${esc(data.problem)}, these are the last numbers` : ''}</small>
${any ? `<div class="scroll" style="overflow-x:auto"><table style="min-width:1000px"><tr><th>Mode</th><th>Started</th><th>Filled</th><th>Ready</th><th>Sent</th><th>Still open</th><th>Why the others stopped</th><th>Sent per form system</th></tr>${lines}</table></div>` : `<p class="muted">${empty}</p>`}</section>`;
}
