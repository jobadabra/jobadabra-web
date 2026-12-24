// "Applications that went through with no problem of ours": each application in one of four parts, per week and per app version, with the release of each week, and the older "fields filled" line. Drawn by admin/reliability-card.js on /admin/growth/app.
// Why (owner, 22 Dec 2026, through coordinator 27: "Yes, build it (Recommended)"): the funnel says how far applications get, not whether the ones that stopped did so because of us.
// From data the app already sends (PostHog `application` events, fill_cards); nothing new leaves a computer. Guard: test/unit/shared/reliability.test.js.
import {answers} from './app-usage.js';
import {released} from './not-users.js';
import {PUBLIC_REPO} from './repos.js';

export const RELIABILITY_KEPT = 'reliability', RELEASES_KEPT = 'reliability-releases';
export const FIELDS_FROM = '2026-10-05';   // the first whole week of fill records
export const PARTS = ['clean', 'person', 'ours', 'unknown'];

// The app's reason words (public repo desktop/lib/application-report.js). A reason in neither list is "not known": a CAPTCHA is one until the app records whether the check was real.
const PERSON = new Set(['account', 'sign-in-required', 'password', 'consent', 'required-question', 'statement-not-saved', 'by-email', 'told', 'linkedin-signin', 'linkedin-signed-out']);
const SESSION = new Set(['browser-session-unavailable', 'app-closed', 'extension-stopped']);   // words-ok: our own reason ids
const OURS = new Set(['nothing-filled', 'no-form', 'draft-not-read', 'ai-stopped', 'letter', 'never-started', 'not-started', 'run-unreadable', 'not-saved', 'judgment-unavailable', ...SESSION]);

/** The part of one application by how it ended; null while it is still open. A failed one is ours unless the site itself was broken. Pure. */
export function partOf(ended, reason) {
  if (ended === 'started') return null;
  if (ended === 'sent' || reason === 'ready-to-send') return 'clean';
  if (ended === 'stopped') return 'unknown';
  if (PERSON.has(reason)) return 'person';
  return OURS.has(reason) || (ended === 'failed' && reason !== 'site-broken') ? 'ours' : 'unknown';
}

const text = name => `ifNull(toString(properties.${name}), '')`;
const LAST = ['app_version', 'mode', 'ended', 'reason'].map(name => `argMax(${text(name)}, timestamp) AS ${name}`).join(', ');
const SINCE = "event = 'application' AND timestamp > now() - INTERVAL 90 DAY";
export const RELIABILITY_QUERIES = {
  rows: released(`SELECT week, app_version, mode, ended, reason, count() AS n FROM (SELECT distinct_id, ${text('attempt')} AS attempt, toString(toDate(toStartOfWeek(min(timestamp), 1))) AS week, ${LAST} FROM events WHERE ${SINCE} GROUP BY distinct_id, attempt) GROUP BY week, app_version, mode, ended, reason ORDER BY week, app_version LIMIT 5000`),
  installs: released(`SELECT uniq(distinct_id) FROM events WHERE ${SINCE}`),
};

/** The Monday of a day, 'YYYY-MM-DD'. Pure. */
export function mondayOf(day) {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}
const after = week => mondayOf(new Date(Date.parse(`${week}T00:00:00Z`) + 7 * 86400_000).toISOString());
/** Every Monday from `first` to the week of `now`. Pure. */
export function weeksFrom(first, now) {
  const last = mondayOf(now.toISOString()), list = [];
  for (let week = first; week <= last && list.length < 60; week = after(week)) list.push(week);
  return list;
}

const empty = key => ({key, clean: 0, person: 0, ours: 0, unknown: 0, error: 0, session: 0});
/** PostHog's rows -> {weeks, versions, installs, open}. Weeks start at the first recorded one. Pure. */
export function reliabilityOf(rows, now = new Date()) {
  const weeks = new Map(), versions = new Map();
  let open = 0;
  for (const [week, version, , ended, reason, n] of rows.rows || []) {
    const part = partOf(ended, reason);
    if (!part) { open += n; continue; }
    for (const [map, key] of [[weeks, week], [versions, version]]) {
      if (!key) continue;
      const counts = map.get(key) || empty(key);
      counts[part] += n;
      if (part === 'ours') counts[SESSION.has(reason) ? 'session' : 'error'] += n;
      map.set(key, counts);
    }
  }
  const first = [...weeks.keys()].sort()[0];
  return {weeks: first ? weeksFrom(first, now).map(week => weeks.get(week) || empty(week)) : [],
    versions: [...versions.values()].sort((a, b) => a.key.localeCompare(b.key, 'en', {numeric: true})).slice(-12),
    installs: rows.installs?.[0]?.[0] || 0, open};
}

/** [[day, version]] -> {monday: the newest version published that week}. Pure. */
export function releasesByWeek(releases) {
  const out = {};
  for (const [day, version] of [...releases].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1], 'en', {numeric: true}))) out[mondayOf(day)] = version;
  return out;
}

/** The app's published releases as [[day, version]], asked at most once an hour; the last answer (or []) when GitHub does not answer. Never throws. */
export async function releaseDays(env, now = new Date(), fetcher = fetch) {
  const kept = JSON.parse(await env.WAITLIST?.get(RELEASES_KEPT) || 'null');
  if (kept && now.getTime() - Date.parse(kept.at) < 3600_000) return kept.list;
  try {
    const response = await fetcher(`https://api.github.com/repos/${PUBLIC_REPO}/releases?per_page=100`, {headers: {Accept: 'application/vnd.github+json', 'User-Agent': 'jobadabra-web',
      ...(env.GITHUB_TOKEN ? {Authorization: `Bearer ${env.GITHUB_TOKEN}`} : {})}, signal: AbortSignal.timeout(5000)});
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const list = (await response.json()).filter(each => !each.draft && each.published_at).map(each => [each.published_at.slice(0, 10), String(each.tag_name).replace(/^\D+/, '')]);
    await env.WAITLIST?.put(RELEASES_KEPT, JSON.stringify({at: now.toISOString(), list}));
    return list;
  } catch (error) {
    console.log(`reliability: releases not read: ${error.message}`);
    return kept?.list || [];
  }
}

/** Real users' required fields our fill filled, per week: [{week, filled, required, forms}], oldest first. [] without the database. */
export async function fieldWeeks(env) {
  if (!env.STATS) return [];
  const {results} = await env.STATS.prepare("SELECT date(day, 'weekday 0', '-6 days') AS week, SUM(filled) AS filled, SUM(required) AS required, COUNT(*) AS forms FROM fill_cards WHERE source = 'user' AND day >= ? GROUP BY week ORDER BY week").bind(FIELDS_FROM).all();
  return results || [];
}

// How often applications stop at a site check, per app version and installation (shared/reliability-alert.js). A check's reason words are the app's own: captcha_…, captcha-….
export const CHECK_QUERIES = {rows: released(`SELECT app_version, distinct_id, count() AS n, countIf(startsWith(reason, 'captcha')) AS stopped FROM (SELECT distinct_id, ${text('attempt')} AS attempt, ${LAST} FROM events WHERE ${SINCE} GROUP BY distinct_id, attempt) WHERE ended != 'started' GROUP BY app_version, distinct_id LIMIT 5000`)};
/** {versions: [[version, applications, stopped, installs]], before: {of, stopped, installs} of every version older than the newest}, or null without an answer. Real users only. */
export async function versionChecks(env, now = new Date(), fetcher = fetch) {
  const {rows} = await answers(env, {queries: CHECK_QUERIES, key: 'reliability-checks'}, now, fetcher);
  if (!rows?.rows) return null;
  const list = rows.rows.filter(([version]) => version), order = (a, b) => a.localeCompare(b, 'en', {numeric: true});
  const newest = list.map(([version]) => version).sort(order).at(-1);
  const total = of => ({of: of.reduce((n, row) => n + row[2], 0), stopped: of.reduce((n, row) => n + row[3], 0), installs: new Set(of.map(row => row[1])).size});
  const versions = [...new Set(list.map(row => row[0]))].map(version => { const sum = total(list.filter(row => row[0] === version)); return [version, sum.of, sum.stopped, sum.installs]; });
  return {versions, before: total(list.filter(row => row[0] !== newest))};
}

/** All the card needs: {answers, releases, fields}. A part that fails is empty, never the page. `own`: our own computers are counted too. */
export async function reliabilityData(env, now = new Date(), fetcher = fetch, {own = false} = {}) {
  const [kept, releases, fields] = await Promise.all([answers(env, {queries: RELIABILITY_QUERIES, key: own ? `${RELIABILITY_KEPT}-own` : RELIABILITY_KEPT, all: own}, now, fetcher), releaseDays(env, now, fetcher),
    fieldWeeks(env).catch(error => { console.log(`reliability: fields not read: ${error.message}`); return null; })]);
  return {answers: kept, releases, fields};
}
