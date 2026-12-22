// From a cause the apps noticed (shared/problem-report.js) to its fix: the cause's GitHub issue and its state, the version that carries the fix, whether it stayed quiet there, and whether it came back.
// Why (21 Dec 2026, owner: "detect all bugs/failures/problems/errors on every installation and act on them before user stop using the app"; 7 Nov 2026: GitHub issues are the only bug tracker): a row said what was
//   seen, never whether anybody owned it or whether the fix worked. Words and the count approved by the owner, 22 Dec 2026, asked via AskUserQuestion: "Yes, as shown (Recommended)", "Leave it out (Recommended)"
//   (no "Send to AI" on the card), "Yes, add the count (Recommended)" (how often each check looked and found nothing, on the daily health line).
// How: "Open an issue" is a link to GitHub's own new-issue page with the cause's codes filled in (the owner's click, nothing written from here). The issue's body carries one line, "problem-cause: <id>";
//   the five-minute tick finds those issues with one read-only search and keeps number, state and close time. The fix version is the first app version seen after the close.
// Invariants: only codes, counts and times are put into an issue, never an install, a person or a text; no GitHub write; a failed search keeps what was known.
// Guard: test/unit/shared/problem-issues.test.js.
import {causeFields, titleOf, whereOf} from './problem-report.js';
import {day} from './telemetry.js';

const STATE = 'problem:issues', MARK = 'problem-cause:', DAY = 86400_000;
export const QUIET = {looks: 20, installs: 2};   // a fix counts as proven quiet from this many looks on this many installs with no report (spec, section 3, point 5)
const REPO = env => (/^[\w.-]+\/[\w.-]+$/.test(env.TIMERS_REPO || '') ? env.TIMERS_REPO : '');
// App versions compare by number (0.9.10 > 0.9.9); a missing part counts as 0.
const parts = version => String(version || '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
export const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

/** A cause without its app version: what one issue is about. `cause` = causeOf(). */
export const causeId = cause => cause.split('|').slice(1).join('|');

/** GitHub's new-issue page for a cause, filled in with its codes only; '' without a repo. */
export function newIssueLink(env, cause, row) {
  const repo = REPO(env), fields = causeFields(cause);
  if (!repo) return '';
  const body = [`The app noticed this by itself (Problems card, /admin/growth/app).`, '', `- What: ${titleOf(fields)}`, whereOf(fields) ? `- Where: ${whereOf(fields)}` : null, `- App version: ${fields.version}`,
    `- Installs: ${row.installs}, times: ${row.times}`, `- First seen: ${String(row.first).slice(0, 16)}, last seen: ${String(row.last).slice(0, 16)}`, '', `${MARK} ${causeId(cause)}`].filter(line => line !== false && line !== undefined && line !== null).map(line => line || '').join('\n');
  return `https://github.com/${repo}/issues/new?${new URLSearchParams({title: `Problem noticed: ${titleOf(fields)}${whereOf(fields) ? ` (${whereOf(fields)})` : ''}`, body, labels: 'bug'})}`;
}

/** The issues that carry a cause line, from one search answer: {id: {issue, open, closedAt}}; the newest issue of a cause wins. Pure. */
export function issuesOf(items) {
  const found = {};
  for (const item of [...(items || [])].sort((a, b) => a.number - b.number)) {
    const id = String(item.body || '').split('\n').map(line => line.trim()).find(line => line.startsWith(MARK))?.slice(MARK.length).trim();
    if (id && Number.isInteger(item.number) && !item.pull_request) found[id] = {issue: item.number, open: item.state === 'open', closedAt: item.closed_at || ''};
  }
  return found;
}

/** The five-minute tick: reads the issues once (read-only) and keeps them. -> the map kept, or null when nothing could be read. */
export async function refresh(env, now = new Date(), fetcher = fetch) {
  const repo = REPO(env);
  if (!repo || !env.TIMERS_GITHUB_TOKEN || !env.WAITLIST) return null;
  try {
    const query = encodeURIComponent(`repo:${repo} is:issue in:body "${MARK}"`);
    const response = await fetcher(`https://api.github.com/search/issues?q=${query}&per_page=100&sort=created&order=desc`,
      {headers: {Authorization: `Bearer ${env.TIMERS_GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Jobadabra'}, signal: AbortSignal.timeout(5000)});
    if (!response.ok) return null;
    // The search gives the newest 100: what was known before stays, so an older cause's issue is not lost and offered again (Claude on #787).
    const issues = {...await kept(env), ...issuesOf((await response.json()).items)};
    await env.WAITLIST.put(STATE, JSON.stringify({at: now.toISOString(), issues}));
    return issues;
  } catch { return null; }
}
/** The issues kept by the last tick: {id: {issue, open, closedAt}}; {} with none. */
export const kept = async env => { try { return JSON.parse(await env.WAITLIST?.get(STATE) || '{}').issues || {}; } catch { return {}; } };

/**
 * The version that carries the fix: the lowest of the versions first seen after `closedAt` that are newer than every version known at the close; '' when none came yet. `seen` = [{version, first}].
 * Why newer than all before: an old build installed afresh also reports for the first time after the close, and is no fix (Claude on #787). Pure.
 */
export function fixVersion(closedAt, seen) {
  const before = seen.filter(({first}) => first <= closedAt).map(({version}) => version).reduce((highest, version) => (!highest || newer(version, highest) ? version : highest), '');
  const after = seen.filter(({first, version}) => first > closedAt && (!before || newer(version, before))).map(({version}) => version);
  return after.reduce((lowest, version) => (!lowest || newer(lowest, version) ? version : lowest), '');
}

/**
 * The state of one cause id across its versions. `versions` = the app versions that reported it, `issue` = its kept issue or undefined, `seen` = [{version, first}], `looks` = {version: {looks, who: [install]}} of its check (an install counts once, on however many versions).
 * -> {kind: 'none'} | {kind: 'open', issue} | {kind: 'closed', issue} (closed, no later version yet) | {kind: 'fixed', issue, fixedIn, looks, installs, proven} | {kind: 'back', issue, fixedIn, again}. Pure.
 */
export function stateOf({versions, issue, seen = [], looks = {}}) {
  if (!issue) return {kind: 'none'};
  if (issue.open) return {kind: 'open', issue: issue.issue};
  const fixedIn = fixVersion(issue.closedAt, seen);
  if (!fixedIn) return {kind: 'closed', issue: issue.issue};
  const again = versions.filter(version => version === fixedIn || newer(version, fixedIn)).reduce((highest, version) => (!highest || newer(version, highest) ? version : highest), '');
  if (again) return {kind: 'back', issue: issue.issue, fixedIn, again};
  const since = Object.entries(looks).filter(([version]) => version === fixedIn || newer(version, fixedIn)).map(([, count]) => count);
  const total = since.reduce((sum, count) => sum + count.looks, 0), installs = new Set(since.flatMap(count => count.who || [])).size;
  return {kind: 'fixed', issue: issue.issue, fixedIn, looks: total, installs, proven: total >= QUIET.looks && installs >= QUIET.installs};
}

/** When each app version was first seen: [{version, first}]. */
export async function versionsSeen(db) {
  return ((await db.prepare("SELECT version, MIN(at) AS first FROM telemetry WHERE version != '' GROUP BY version").all()).results || []).map(row => ({version: row.version, first: row.first}));
}
/** How often each check looked and found nothing, from each install's daily health line since `from`: {check: {version: {looks, who: [install]}}}. */
export async function looksOf(db, from) {
  const rows = (await db.prepare("SELECT install, version, json_extract(data, '$.checks') AS checks FROM telemetry WHERE kind = 'health' AND day >= ? AND json_extract(data, '$.checks') IS NOT NULL").bind(from).all()).results || [];
  const out = {};
  for (const row of rows) {
    let checks = {};
    try { checks = JSON.parse(row.checks) || {}; } catch { continue; }
    for (const [check, n] of Object.entries(checks)) {
      if (!Number.isInteger(n) || n <= 0) continue;
      const at = (out[check] ||= {})[row.version] ||= {looks: 0, who: []};
      at.looks += n;
      if (!at.who.includes(row.install)) at.who.push(row.install);
    }
  }
  return out;
}

/** Reports a person sent from an application in the last 7 days whose attempt the app reported no problem for: [{ref, about, chips, version, at}], newest first. */
export async function missed(db, now = new Date()) {
  const from = day(new Date(now.getTime() - 7 * DAY));
  const rows = (await db.prepare("SELECT ref, about, chips, version, at, attempt FROM feedback WHERE day >= ? AND attempt != '' AND about LIKE 'application%' ORDER BY at DESC LIMIT 50").bind(from).all()).results || [];
  if (!rows.length) return [];
  const noticed = new Set(((await db.prepare("SELECT DISTINCT json_extract(data, '$.attempt') AS attempt FROM telemetry WHERE kind = 'problem' AND day >= ?").bind(day(new Date(now.getTime() - 14 * DAY))).all()).results || []).map(row => row.attempt));
  return rows.filter(row => !noticed.has(row.attempt)).map(({ref, about, chips, version, at}) => ({ref, about, chips, version, at}));
}

/**
 * The Problems card's rows with their state: each row of causes() gets `state` (stateOf) and, with no issue yet, `issueLink`. A cause's versions are judged together, so an old version's row shows the fix too.
 * -> {rows, missed}; a part that cannot be read leaves the rows as they were (state {kind: 'unknown'}) and missed null.
 */
export async function withStates(env, db, rows, now = new Date()) {
  if (!rows?.length) return {rows, missed: await missed(db, now).catch(() => null)};
  try {
    const [issues, seen, looks] = await Promise.all([kept(env), versionsSeen(db), looksOf(db, day(new Date(now.getTime() - 30 * DAY))).catch(() => ({}))]);
    const versions = new Map();
    for (const row of rows) versions.set(causeId(row.cause), [...(versions.get(causeId(row.cause)) || []), row.version]);
    const out = rows.map(row => {
      const id = causeId(row.cause), state = stateOf({versions: versions.get(id), issue: issues[id], seen, looks: looks[causeFields(row.cause).check] || {}});
      return {...row, state, ...(state.kind === 'none' ? {issueLink: newIssueLink(env, row.cause, row)} : {}), repo: REPO(env)};
    });
    return {rows: out, missed: await missed(db, now).catch(() => null)};
  } catch { return {rows: rows.map(row => ({...row, state: {kind: 'unknown'}})), missed: null}; }
}
