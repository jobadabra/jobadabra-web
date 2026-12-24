// How people use the desktop app, read from PostHog: the numbers of the dashboard "How people use the app" (project 291442, dashboard 1204682), for /admin/growth/app-usage.
// Why (12 Dec 2026, owner: "Can we copy/transfer/mirror these graphs into Admin also ?"): the app sends its usage steps only to PostHog (desktop/lib/analytics.js), so the site asks there. An embed
// would need a public link to the data; a read-only key (POSTHOG_READ_KEY, scope "query:read", a Worker secret) does not.
// Asked at most once an hour (the answer is kept in KV); when PostHog fails, the last answer is returned with its time and PostHog is left alone for 10 minutes. Counts only: no install id leaves PostHog.
// A person = an install that opened a screen or started setup: 30 machines that only started the app once (3 Dec 2026) are in no number, nor are the computers the owner marked "Not a user" (shared/not-users.js). Guard: test/unit/admin/app-usage.test.js.
import {FEATURES} from './feature-steps.js';
import {notUsers, released, without} from './not-users.js';

export const DASHBOARD = 'https://eu.posthog.com/project/291442/dashboard/1204682';
const ASK = 'https://eu.posthog.com/api/projects/291442/query/', KEPT = 'app-usage', HOUR = 3600_000, RETRY = 600_000, AT_ONCE = 3, WEEK = 7 * 24 * HOUR;

/** name -> the question; the same definitions as the dashboard's charts (checked against them on 12 Dec 2026), without our own builds, which the dashboard still counts. */
export const QUERIES = Object.fromEntries(Object.entries({
  weeks: "SELECT toDate(toStartOfWeek(timestamp)) AS week, uniq(distinct_id) FROM events WHERE event = 'page_view' AND timestamp > now() - INTERVAL 90 DAY GROUP BY week ORDER BY week",
  path: "SELECT countIf(level >= 1), countIf(level >= 2), countIf(level >= 3), countIf(level >= 4), countIf(level >= 5) FROM (SELECT distinct_id, windowFunnel(2592000)(toDateTime(timestamp), event = 'setup_step', event = 'setup_step' AND properties.step = 'done', event = 'search_done', event = 'kit_prepared', event = 'applied') AS level FROM events WHERE timestamp > now() - INTERVAL 90 DAY AND event IN ('setup_step', 'search_done', 'kit_prepared', 'applied') GROUP BY distinct_id)",
  features: "WITH real AS (SELECT DISTINCT distinct_id FROM events WHERE event IN ('page_view', 'setup_step') AND timestamp > now() - INTERVAL 30 DAY), used AS (SELECT distinct_id, toDate(timestamp) AS day, multiIf(event = 'search_done', 'Find jobs (also automatic)', event = 'kit_prepared', 'Application kit', event = 'apply_started', 'Apply (one job)', event = 'applied', 'Marked applied', event = 'page_view', concat('Open ', toString(properties.page)), '') AS feature FROM events WHERE timestamp > now() - INTERVAL 30 DAY AND distinct_id IN (SELECT distinct_id FROM real)) SELECT feature, count() AS people, round(100 * count() / (SELECT count() FROM real)), countIf(days > 1) AS again FROM (SELECT feature, distinct_id, uniq(day) AS days FROM used WHERE feature != '' GROUP BY feature, distinct_id) GROUP BY feature ORDER BY people DESC, again DESC",
  screens: "SELECT properties.page AS screen, uniq(distinct_id) AS people, round(sum(toFloat(properties.active)) / 60) AS used, round(sum(toFloat(properties.idle)) / 60) FROM events WHERE event = 'screen_time' AND timestamp > now() - INTERVAL 30 DAY GROUP BY screen ORDER BY used DESC LIMIT 20",
  buttons: "SELECT properties.control AS button, properties.page AS screen, uniq(distinct_id) AS people, count() AS clicks FROM events WHERE event = 'ui_click' AND timestamp > now() - INTERVAL 30 DAY AND properties.control NOT IN (SELECT DISTINCT properties.page FROM events WHERE event = 'page_view') AND NOT match(toString(properties.control), '(-body|-backdrop|-list|-title|-panel|-details|-folds)$') AND properties.control != 'app' GROUP BY button, screen ORDER BY people DESC, clicks DESC LIMIT 15",
  // The app's ui_stuck and palette_empty (its renderer/stuck-signals.js, from the first release after 13 Dec 2026): a press after which nothing changed for a second, or 3+ in a row.
  stuck: "SELECT properties.part AS part, properties.control AS place, properties.page AS screen, uniq(distinct_id) AS people, count() AS times, max(toInt(properties.presses)), countIf(toString(properties.changed) = 'false') AS dead FROM events WHERE event = 'ui_stuck' AND timestamp > now() - INTERVAL 30 DAY GROUP BY part, place, screen ORDER BY people DESC, dead DESC, times DESC LIMIT 15",
  missed: "SELECT uniq(distinct_id), count() FROM events WHERE event = 'palette_empty' AND timestamp > now() - INTERVAL 30 DAY",
  // Only people who came back to the app on a later day: one who used the app for a single day did not drop a feature, they left.
  once: "SELECT feature, count() AS people, countIf(days = 1) AS once FROM (SELECT feature, distinct_id, uniq(day) AS days, min(day) AS first, any(seen) AS seen FROM (SELECT distinct_id, toDate(timestamp) AS day, max(toDate(timestamp)) OVER (PARTITION BY distinct_id) AS seen, multiIf(event = 'kit_prepared', 'Application kit', event = 'apply_started', 'Apply (one job)', event = 'applied', 'Marked applied', event = 'flow_start', transform(toString(properties.flow), ['tailor', 'letter', 'batch'], ['Tailor CV', 'Cover letter', 'Apply to jobs (batch)'], ''), event = 'page_view', concat('Open ', toString(properties.page)), '') AS feature FROM events WHERE timestamp > now() - INTERVAL 90 DAY AND event IN ('page_view', 'kit_prepared', 'apply_started', 'applied', 'flow_start')) WHERE feature != '' GROUP BY feature, distinct_id) WHERE seen > first GROUP BY feature ORDER BY once DESC, people DESC",
  // The app's feature_step (first release after 13 Dec 2026): a step is told once, when it is reached, so this reads all of them and not a window of days.
  // Only our own names: anyone can send an event with the public key, and 40 made-up ones would push ours out of the limit.
  steps: `SELECT feature, countIf(reached = 1), countIf(reached = 2), countIf(reached = 3), countIf(reached = 4) FROM (SELECT toString(properties.feature) AS feature, distinct_id, max(indexOf(['not-ready', 'unseen', 'unused', 'used'], toString(properties.step))) AS reached FROM events WHERE event = 'feature_step' AND toString(properties.feature) IN (${Object.keys(FEATURES).map(name => `'${name}'`).join(', ')}) GROUP BY feature, distinct_id) WHERE reached > 0 GROUP BY feature ORDER BY feature LIMIT 40`,
  // The app's feature_hint (jobadabra [fd], Dec 2026): people who were shown a hint for a feature, who said Not now, and who used it after one (feature_step 'used' with hint: true). It says what came after a hint, not what the hint caused.
  hints: `SELECT feature, countIf(hinted), countIf(hinted AND later), countIf(hinted AND took) FROM (SELECT toString(properties.feature) AS feature, distinct_id, countIf(event = 'feature_hint' AND toString(properties.answer) = 'shown') > 0 AS hinted, countIf(event = 'feature_hint' AND toString(properties.answer) = 'not-now') > 0 AS later, countIf(event = 'feature_step' AND toString(properties.step) = 'used' AND toString(properties.hint) = 'true') > 0 AS took FROM events WHERE event IN ('feature_hint', 'feature_step') AND toString(properties.feature) IN (${Object.keys(FEATURES).map(name => `'${name}'`).join(', ')}) GROUP BY feature, distinct_id) GROUP BY feature HAVING countIf(hinted) > 0 ORDER BY feature LIMIT 40`,
  last: "SELECT last_screen, count() AS people FROM (SELECT distinct_id, argMax(properties.page, timestamp) AS last_screen, max(timestamp) AS seen FROM events WHERE event IN ('page_view', 'screen_time') AND timestamp > now() - INTERVAL 90 DAY GROUP BY distinct_id) WHERE seen < now() - INTERVAL 7 DAY GROUP BY last_screen ORDER BY people DESC",
  back: "SELECT toDate(first_week) AS first, dateDiff('week', first_week, week) AS later, uniq(distinct_id) FROM (SELECT distinct_id, toStartOfWeek(timestamp) AS week, min(toStartOfWeek(timestamp)) OVER (PARTITION BY distinct_id) AS first_week FROM events WHERE event = 'page_view') WHERE first_week > now() - INTERVAL 84 DAY GROUP BY first, later ORDER BY first, later",
}).map(([name, query]) => [name, released(query)]));

/** The rows of one question (HogQL). Throws 'PostHog answered <status>' on a refusal. */
export async function askPosthog(env, query, fetcher = fetch) {
  const response = await fetcher(ASK, {method: 'POST', headers: {Authorization: `Bearer ${env.POSTHOG_READ_KEY}`, 'Content-Type': 'application/json'}, body: JSON.stringify({query: {kind: 'HogQLQuery', query}}), signal: AbortSignal.timeout(20_000)});
  if (!response.ok) throw new Error(`PostHog answered ${response.status}`);   // never its text: it can quote the request
  const {results} = await response.json();
  if (!Array.isArray(results)) throw new Error('PostHog answered without results');
  return results;
}

async function ask(env, out, fetcher, queries) {
  const one = async ([name, query]) => [name, await askPosthog(env, without(query, out), fetcher)];
  const list = Object.entries(queries), got = [];   // PostHog runs 3 of a project's questions at a time and queues the rest, so more at once only time out
  for (let i = 0; i < list.length; i += AT_ONCE) got.push(...await Promise.all(list.slice(i, i + AT_ONCE).map(one)));
  return Object.fromEntries(got);
}

/** The numbers, at most an hour old: {rows: {name: [[…]]} | null, at, problem?, tried?, noKey?}. `rows` is null when nothing was ever read; `problem` says why `at` is old. Never throws. */
export const usage = (env, now = new Date(), fetcher = fetch) => answers(env, {queries: QUERIES, key: KEPT}, now, fetcher);

/** The answers to `queries`, kept in KV under `key` and asked again at most once an hour (admin/popups.js shares this). Same answer shape as usage(). Never throws. */
export async function answers(env, {queries, key, all = false}, now = new Date(), fetcher = fetch) {
  const kept = JSON.parse(await env.WAITLIST?.get(key) || 'null');
  const out = all ? [] : await notUsers(env).catch(() => null);   // all: our own computers are asked about too
  if (!out) return {...(kept || {rows: null, at: null}), problem: 'The list of computers that are not counted could not be read'};
  const same = (kept?.out || []).join() === out.join();   // a computer marked or unmarked since: the kept numbers are the wrong people, so ask again now
  if (kept && (same || kept.tried) && now.getTime() - Date.parse(kept.tried || kept.at) < (kept.tried ? RETRY : HOUR)) return kept;
  if (!env.POSTHOG_READ_KEY) return {...(kept || {rows: null, at: null}), noKey: true};
  try {
    const fresh = {rows: await ask(env, out, fetcher, queries), at: now.toISOString(), out};
    await env.WAITLIST?.put(key, JSON.stringify(fresh));
    return fresh;
  } catch (error) {
    // Why the failure is kept too: without it every visit while PostHog is down asked all the questions again and spent the key's hourly limit, so a 429 never ended.
    const failed = {...(kept || {rows: null, at: null}), problem: /^PostHog answered/.test(error.message) ? error.message : 'PostHog did not answer', tried: now.toISOString()};
    await env.WAITLIST?.put(key, JSON.stringify(failed));
    return failed;
  }
}

/** The headline: people this week and the week before (weeks start on Sunday, as on the dashboard), and how many started and finished setup in 90 days. */
export function usageNow(rows, now = new Date()) {
  const sunday = new Date(now.getTime() - now.getUTCDay() * 24 * HOUR), of = date => rows.weeks.find(([week]) => week === date.toISOString().slice(0, 10))?.[1] || 0;
  return {people: of(sunday), before: of(new Date(sunday.getTime() - WEEK)), started: rows.path[0]?.[0] || 0, finished: rows.path[0]?.[1] || 0};
}
