// The Monday message about how people use the app (owner, 12 Dec 2026: "some daily or weekly telegram notitifcations about this data ?"; weekly, Mondays 9:00, on "Users & product"): the last 7 days
// against the 7 before, and the step where most people stop. The numbers are PostHog's (shared/app-usage.js). Ticks every 5 minutes; does something only on Monday morning in Zurich.
// Invariants: one message per Monday; PostHog or Telegram down: tried again until 12:00, then one line says the numbers could not be read (silence would look like a quiet week); no key: nothing.
// Guard: test/unit/shared/app-usage-weekly.test.js.
import {askPosthog, usage} from './app-usage.js';
import {leastUsed} from './feature-steps.js';
import {notUsers, released, without} from './not-users.js';
import {alertOwner} from './notify-send.js';
import {usageWeekCard, usageWeekUnreadCard} from './owner-cards.js';

const STATE = 'app-usage:weekly', FROM = 9, UNTIL = 12;
/** People this week and last, then this week's started setup, finished setup, searched, made a kit, applied, then active minutes this week and last. */
export const WEEK_QUERY = released("SELECT uniqIf(distinct_id, event = 'page_view' AND recent), uniqIf(distinct_id, event = 'page_view' AND NOT recent), uniqIf(distinct_id, event = 'setup_step' AND recent), uniqIf(distinct_id, event = 'setup_step' AND properties.step = 'done' AND recent), uniqIf(distinct_id, event = 'search_done' AND recent), uniqIf(distinct_id, event = 'kit_prepared' AND recent), uniqIf(distinct_id, event = 'applied' AND recent), round(sumIf(toFloat(properties.active), event = 'screen_time' AND recent) / 60), round(sumIf(toFloat(properties.active), event = 'screen_time' AND NOT recent) / 60) FROM (SELECT distinct_id, event, properties, timestamp > now() - INTERVAL 7 DAY AS recent FROM events WHERE timestamp > now() - INTERVAL 14 DAY AND event IN ('page_view', 'setup_step', 'search_done', 'kit_prepared', 'applied', 'screen_time'))");
/** What seemed stuck in the last 7 days for 2 or more different people: presses after which nothing happened, and ⌘K searches that found nothing (the app's renderer/stuck-signals.js). */
export const STUCK_QUERY = released("SELECT event, properties.part AS part, if(event = 'ui_stuck', toString(properties.control), '') AS place, if(event = 'ui_stuck', toString(properties.page), '') AS screen, uniq(distinct_id) AS people, count() AS times FROM events WHERE (event = 'palette_empty' OR (event = 'ui_stuck' AND toString(properties.changed) = 'false')) AND timestamp > now() - INTERVAL 7 DAY GROUP BY event, part, place, screen HAVING people >= 2 ORDER BY event = 'palette_empty' DESC, people DESC, times DESC LIMIT 10");
const NAME = /^[a-z][a-z0-9_-]{0,29}$/;   // what the app sends; PostHog takes events from anyone who has the public key

/** The worst button and the empty searches, or null when there is nothing to say. */
export function stuckOf(rows) {
  const worst = rows.find(([event, part, place, screen]) => event === 'ui_stuck' && [part, place, screen].every(name => NAME.test(name))), missed = rows.find(([event]) => event === 'palette_empty');
  if (!worst && !missed) return null;
  const [, part, place, screen, people] = worst || ['', '', '', '', 0];
  return {button: part === 'button' ? place : part, screen, people: Number(people), searches: Number(missed?.[5] || 0), searchers: Number(missed?.[4] || 0)};
}
const STEPS = ['starting setup', 'finishing it', 'a finished search', 'an application kit', 'marking a job applied'];

/** The step of the path that loses most people: {lost, of, after, before}, or null when nobody is lost. */
export function biggestLoss(path = []) {
  const losses = path.slice(1).map((n, i) => ({lost: path[i] - n, of: path[i], after: STEPS[i], before: STEPS[i + 1]}));
  const worst = losses.sort((a, b) => b.lost - a.lost)[0];
  return worst?.lost > 0 ? worst : null;
}

/** The weekday and hour in Zurich, the owner's time zone: {weekday: 'Mon', hour: '09'}. */
export const zurich = now => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', hourCycle: 'h23'}).formatToParts(now).map(part => [part.type, part.value]));

/** The five-minute tick. Gives 'sent', 'unread' (told that it could not be read), 'retry', or '' (nothing to do). */
export async function tick(env, now = new Date(), fetcher = fetch) {
  const {weekday, hour} = zurich(now), at = Number(hour), day = now.toISOString().slice(0, 10);
  if (weekday !== 'Mon' || at < FROM || at > UNTIL || !env.POSTHOG_READ_KEY || !env.WAITLIST) return '';
  if (await env.WAITLIST.get(STATE) === day) return '';
  const send = async (card, state) => {
    const sent = await alertOwner(env, 'app-usage-weekly', {text: card.text, html: true, level: 'ok', state, fetcher, now}).catch(() => null);
    if (!sent || !(sent.sent || sent.via === 'switchboard')) return false;
    await env.WAITLIST.put(STATE, day);   // held by the owner's switch counts as done too
    return true;
  };
  if (at === UNTIL) return await send(usageWeekUnreadCard(), `${day} unread`) ? 'unread' : 'retry';
  let week, out;
  try { out = await notUsers(env); [week] = await askPosthog(env, without(WEEK_QUERY, out), fetcher); } catch { return 'retry'; }
  if (!week) return 'retry';
  const [people, before, started, finished, searched, kits, applied, minutes, minutesBefore] = week.map(Number), {rows} = await usage(env, now, fetcher);
  const stuck = await askPosthog(env, without(STUCK_QUERY, out), fetcher).then(stuckOf).catch(() => null);   // an extra line: the week's numbers never wait for it
  return await send(usageWeekCard({people, before, started, finished, searched, kits, applied, minutes, minutesBefore, loss: biggestLoss(rows?.path?.[0]), feature: leastUsed(rows?.steps), stuck}), day) ? 'sent' : 'retry';
}
