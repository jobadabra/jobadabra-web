// What the app's pop-ups do, read from PostHog for /admin/growth/pop-ups (owner, 15 Dec 2026: "let's track all the clicks in any popups... let's see how often/many popups we show,
// what our users click"). The app sends `popup` {popup, how: shown | button | dismiss, action, secs} from its one dialog hook (jobadabra desktop/renderer/popup-events.js) and
// `discovery` {feature, answer: shown | accepted | not_now, cfg} from the discovery pop-ups. Ids and counts only. Asked at most once an hour (shared/app-usage.js answers).
// Only names in the app's own shape are read: anyone can send an event with the public key. Guard: test/unit/admin/popups.test.js.
import {released} from './not-users.js';
import {FEATURES} from './discovery-config.js';

const ID = "match(toString(properties.popup), '^[a-z][a-z0-9-]{0,39}$')";
const ACTION = "match(toString(properties.action), '^[a-z][a-z0-9_-]{0,39}$')";
const FEATURE = `toString(properties.feature) IN (${FEATURES.map(name => `'${name}'`).join(', ')})`;

/** name -> HogQL. popups: per pop-up, 30 days: shown, button presses, dismissed, median seconds open. buttons: per pop-up and action. days: shown per pop-up per day, 14 days.
 *  discovery: per feature and config version, 90 days: shown, accepted, not now (people, not events). */
export const POPUP_QUERIES = Object.fromEntries(Object.entries({
  popups: `SELECT toString(properties.popup) AS popup, countIf(toString(properties.how) = 'shown'), countIf(toString(properties.how) = 'button'), countIf(toString(properties.how) = 'dismiss'), round(quantileIf(0.5)(toFloat(properties.secs), toString(properties.how) != 'shown')) FROM events WHERE event = 'popup' AND timestamp > now() - INTERVAL 30 DAY AND ${ID} GROUP BY popup ORDER BY count() DESC LIMIT 60`,
  buttons: `SELECT toString(properties.popup) AS popup, toString(properties.action) AS action, count() FROM events WHERE event = 'popup' AND toString(properties.how) = 'button' AND timestamp > now() - INTERVAL 30 DAY AND ${ID} AND ${ACTION} GROUP BY popup, action ORDER BY count() DESC LIMIT 300`,
  days: `SELECT toString(toDate(timestamp)) AS day, toString(properties.popup) AS popup, count() FROM events WHERE event = 'popup' AND toString(properties.how) = 'shown' AND timestamp > now() - INTERVAL 14 DAY AND ${ID} GROUP BY day, popup ORDER BY day LIMIT 900`,
  discovery: `SELECT toString(properties.feature) AS feature, toInt(properties.cfg) AS cfg, uniqIf(distinct_id, toString(properties.answer) = 'shown'), uniqIf(distinct_id, toString(properties.answer) = 'accepted'), uniqIf(distinct_id, toString(properties.answer) = 'not_now') FROM events WHERE event = 'discovery' AND timestamp > now() - INTERVAL 90 DAY AND ${FEATURE} GROUP BY feature, cfg ORDER BY feature, cfg`,
}).map(([name, query]) => [name, released(query)]));
export const POPUPS_KEPT = 'popups-usage';

const share = (part, all) => (all ? Math.round(100 * part / all) : 0);

/** The rows as the page shows them: [{popup, shown, pressed, dismissed, secs, buttons: [{action, n, share}], dismissedShare, days: {day: n}}], most shown first. */
export function popupTable({popups = [], buttons = [], days = []} = {}) {
  return popups.map(([popup, shown, pressed, dismissed, secs]) => ({
    popup, shown, pressed, dismissed, secs: Number(secs) || 0, dismissedShare: share(dismissed, shown),
    buttons: buttons.filter(row => row[0] === popup).map(([, action, n]) => ({action, n, share: share(n, shown)})),
    days: Object.fromEntries(days.filter(row => row[1] === popup).map(([day, , n]) => [day, n])),
  }));
}

/** Per feature: [{feature, versions: [{cfg, shown, accepted, notNow, acceptedShare}]}] in the config's order. */
export function discoveryTable({discovery = []} = {}, order = FEATURES) {
  return order.map(feature => ({feature, versions: discovery.filter(row => row[0] === feature)
    .map(([, cfg, shown, accepted, notNow]) => ({cfg, shown, accepted, notNow, acceptedShare: share(accepted, shown)}))}));
}
