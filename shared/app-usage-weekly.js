// The Monday message about how people use the app (owner, 12 Dec 2026: "some daily or weekly telegram notitifcations about this data ?"; weekly, Mondays 9:00, on "Users & product"): the last 7 days
// against the 7 before, and the step where most people stop. The numbers are PostHog's (shared/app-usage.js). Ticks every 5 minutes; does something only on Monday morning in Zurich.
// Invariants: one message per Monday; PostHog or Telegram down: tried again until 12:00, then one line says the numbers could not be read (silence would look like a quiet week); no key: nothing.
// Guard: test/unit/shared/app-usage-weekly.test.js.
import {askPosthog, usage} from './app-usage.js';
import {notUsers, released, without} from './not-users.js';
import {alertOwner} from './notify-send.js';
import {usageWeekCard, usageWeekUnreadCard} from './owner-cards.js';

const STATE = 'app-usage:weekly', FROM = 9, UNTIL = 12;
/** People this week and last, then this week's started setup, finished setup, searched, made a kit, applied, then active minutes this week and last. */
export const WEEK_QUERY = released("SELECT uniqIf(distinct_id, event = 'page_view' AND recent), uniqIf(distinct_id, event = 'page_view' AND NOT recent), uniqIf(distinct_id, event = 'setup_step' AND recent), uniqIf(distinct_id, event = 'setup_step' AND properties.step = 'done' AND recent), uniqIf(distinct_id, event = 'search_done' AND recent), uniqIf(distinct_id, event = 'kit_prepared' AND recent), uniqIf(distinct_id, event = 'applied' AND recent), round(sumIf(toFloat(properties.active), event = 'screen_time' AND recent) / 60), round(sumIf(toFloat(properties.active), event = 'screen_time' AND NOT recent) / 60) FROM (SELECT distinct_id, event, properties, timestamp > now() - INTERVAL 7 DAY AS recent FROM events WHERE timestamp > now() - INTERVAL 14 DAY AND event IN ('page_view', 'setup_step', 'search_done', 'kit_prepared', 'applied', 'screen_time'))");
const STEPS = ['starting setup', 'finishing it', 'a finished search', 'an application kit', 'marking a job applied'];

/** The step of the path that loses most people: {lost, of, after, before}, or null when nobody is lost. */
export function biggestLoss(path = []) {
  const losses = path.slice(1).map((n, i) => ({lost: path[i] - n, of: path[i], after: STEPS[i], before: STEPS[i + 1]}));
  const worst = losses.sort((a, b) => b.lost - a.lost)[0];
  return worst?.lost > 0 ? worst : null;
}

const zurich = now => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', hourCycle: 'h23'}).formatToParts(now).map(part => [part.type, part.value]));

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
  let week;
  try { [week] = await askPosthog(env, without(WEEK_QUERY, await notUsers(env)), fetcher); } catch { return 'retry'; }
  if (!week) return 'retry';
  const [people, before, started, finished, searched, kits, applied, minutes, minutesBefore] = week.map(Number), {rows} = await usage(env, now, fetcher);
  return await send(usageWeekCard({people, before, started, finished, searched, kits, applied, minutes, minutesBefore, loss: biggestLoss(rows?.path?.[0])}), day) ? 'sent' : 'retry';
}
