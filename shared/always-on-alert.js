// "A person's Always on search failed" as an alert (owner, 14 Dec 2026: "Alert on each, once a day"): one Engineering card per person and UTC day with the run's masked reason
// (hosted_runs.error, shared/hosted.js reasonOf), and one when their next search ends well. Read by the site's five-minute tick from the run rows.
// Why: the other cards need a busy CPU or 3 runs in a day (shared/cloud-health.js), so one failed search on a quiet day was silent (13 Dec 2026, run_e7866acb).
// Invariants: a failure on a day that had its card is never told later; "works again" comes only after a told failure; a card nobody could deliver is tried at the next
// tick; the person's own Test press (slot test-…) shows its result in the app and is no alert; the failed card says
// whose search it was: e-mail, install, app version, system (shared/install-who.js; owner, 14 Dec 2026), never the account id.
// Guard: test/unit/shared/always-on-alert.test.js.
import {alertOwner} from './notify-send.js';
import {whoseSearch} from './install-who.js';
import {alwaysOnBackCard, alwaysOnFailedCard} from './owner-cards.js';

const STATE = 'hosted:alerts', DAY = 86400_000, READ = 2 * DAY, KEEP = 30 * DAY;

/** Each person's newest ended search of the last two days. `SELECT *`: a site without the reason column still alerts. */
async function newest(env, now) {
  const {results} = await env.STATS.prepare("SELECT * FROM hosted_runs WHERE finished_at > ? AND slot NOT LIKE 'test-%' ORDER BY finished_at").bind(new Date(now - READ).toISOString()).all();
  return new Map(results.map(run => [run.account, run]));
}

/** The five-minute tick. State per person: {open: a told failure not over yet, day: the last card's day, seen: the last run judged}. -> the cards told, [{kind, run}]. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.STATS || !env.WAITLIST) return [];
  const saved = await env.WAITLIST.get(STATE) || '{}', today = now.toISOString().slice(0, 10), told = [];
  const state = Object.fromEntries(Object.entries(JSON.parse(saved)).filter(([, was]) => Date.parse(was.seen) > now - KEEP));
  for (const [person, run] of await newest(env, now)) {
    const was = state[person] || {open: false, day: '', seen: ''};
    if (run.finished_at <= was.seen) continue;
    const failed = run.status === 'failed', tell = failed ? was.day !== today : was.open;
    if (tell) {
      const who = failed ? await whoseSearch(env, person, now) : {};
      const sent = await alertOwner(env, 'always-on-failed', {text: (failed ? alwaysOnFailedCard({...run, who}) : alwaysOnBackCard()).text, html: true, address: who.address || '', level: failed ? 'problem' : 'ok',
        state: `${run.id} ${failed ? 'down' : 'up'}`, fetcher, now}).catch(() => null);
      if (!sent || !(sent.sent || sent.via === 'switchboard')) continue;
      told.push({kind: failed ? 'down' : 'up', run: run.id});
    }
    state[person] = {open: failed && (tell || was.open), day: failed && tell ? today : was.day, seen: run.finished_at};
  }
  if (JSON.stringify(state) !== saved) await env.WAITLIST.put(STATE, JSON.stringify(state));
  return told;
}
