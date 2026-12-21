// Each application the app started, from its first page to how it ended: started → filled → ready → sent per mode, and why the others stopped. The second Flow health card on /admin/growth/app.
// Why (owner, 21 Dec 2026, through coordinator 27: "Yes, build it (Recommended)"): Flow health counts a filled form handed to the person as one outcome, and most of those said only "incomplete or uncertain";
// no send by Background or Full automation was counted at all. The app now sends one `application` event per application (its desktop/lib/application-report.js), whose LAST event is the result. The card and its graphs: admin/application-charts.js.
// Asked and kept like App usage (shared/app-usage.js answers): at most once an hour, counts only, without the computers marked "Not a user". Guard: test/unit/shared/application-funnel.test.js.
import {answers} from './app-usage.js';
import {released} from './not-users.js';

export const FUNNEL_KEPT = 'application-funnel';
/** The app's modes, in the order of the card. */
export const MODES = {standard: 'Standard', background: 'Background', 'full-automation': 'Full automation', 'apply-for-me': 'Apply for me'};
export const ENDS = {started: 'Still open', handed: 'With the person', failed: 'Failed', stopped: 'Stopped by the person', sent: 'Sent'};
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
export function entry(list, key, empty) {
  const known = list.find(each => each.key.every((word, i) => word === key[i]));
  if (known) return known.counts;
  list.push({key, counts: empty});
  return empty;
}
/** One entry per mode, all four: {mode, started, filled, ready, sent, open, waiting, person, failed, stopped, why: [[ended, reason, n]], sites: [[site, sent, all]]}. A started one is now in exactly one of sent, waiting (only the person's Submit is left), person, failed, stopped, open. `why` leaves out the waiting ones. Pure. */
export function funnelOf(rows) {
  return Object.keys(MODES).map(mode => {
    const all = {mode, started: 0, filled: 0, ready: 0, sent: 0, open: 0, waiting: 0, person: 0, failed: 0, stopped: 0}, why = [], sites = [];
    for (const [, ended, reason, site, filled, ready, n] of rows.filter(row => row[0] === mode)) {
      const sent = ended === 'sent';
      all.started += n;
      if (sent || ready || filled) all.filled += n;
      if (sent || ready) all.ready += n;
      if (sent) all.sent += n;
      if (ended === 'started') all.open += n;
      else if (ended === 'handed') all[reason === 'ready-to-send' ? 'waiting' : 'person'] += n;
      else if (!sent) all[ended] += n;
      if (!sent && ended !== 'started' && reason !== 'ready-to-send') entry(why, [ended, reason], [0])[0] += n;
      const counts = entry(sites, [site], [0, 0]);
      counts[0] += sent ? n : 0;
      counts[1] += n;
    }
    return {...all, why: why.map(({key, counts}) => [...key, ...counts]).sort((a, b) => b[2] - a[2]), sites: sites.map(({key, counts}) => [...key, ...counts]).sort((a, b) => b[2] - a[2])};
  });
}
