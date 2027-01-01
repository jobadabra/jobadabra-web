// A problem the app noticed by itself (shared/problem-report.js) as an alert: one 🔴 per cause and app version on its first report, one 🟢 when it is quiet again. The site's five-minute tick runs it.
// Reports of our own computers (shared/not-users.js) are told apart, 🟡 and once a week whatever version it runs (an update is not news; the same problem of 0.9.97 and 0.9.98 came twice in 13 hours, 23 Dec 2026): they never open the cause, so the first real person with it is still told. Why (22 Dec 2026, via coordinator 27): a test on the owner's computer came red and used the message up.
// Why (21 Dec 2026, owner: "even one failure should show as broken. THis will allow us to detect bugs much earlier."): one report is enough.
// Invariants: a cause is told once while it is open, and an attempt told for one check is not told again for it under another code; a failed or hung flow is told by shared/flow-alert.js alone, so a problem of the
//   same attempt sends nothing, now or later; an end too old for that alert when it arrives (an app that was offline for a day) is told by nobody else, so its problem is told here (Codex on #778); quiet = no report of the cause for 7 days while its version still reports anything (silence alone can mean nobody opens it); a closed cause opens again only on a report made after
//   its close; an event is kept as told only once the switchboard took it, else the next tick tries again; the card never names an e-mail address.
// Guard: test/unit/shared/problem-alert.test.js.
import {FLOWS, attempts} from './flow-report.js';
import {whoReported} from './install-who.js';
import {notUsers} from './not-users.js';
import {alertOwner} from './notify-send.js';
import {problemCard, problemQuietCard} from './owner-cards.js';
import {causeFields, causeOf, reports, seenOf, titleOf, whereOf} from './problem-report.js';
import {KEEP_DAYS, day, hash} from './telemetry.js';

const DAY = 86400_000, STATE = 'problem:alerts', READ_DAYS = 14, QUIET_DAYS = 7, KEEP_CLOSED_DAYS = 30, SHOWN = 2;   // a closed cause is kept longer than its reports are read, so an old report cannot open it again
const idOf = item => `${item.install}/${item.attempt || item.at}`;
/** Whether this end of an attempt is the flow alert's (shared/flow-alert.js broken; for a `severalOnly` flow it stays silent until enough computers share the cause, and so does this one): it looks at the failures of the last 24 h only, and at none from a clock more than a day ahead. */
const flowTells = (item, now) => !FLOWS[item.flow].rateOnly && ['failed', 'abandoned'].includes(item.outcome) && item.reason !== 'offline' && Math.abs(now - Date.parse(item.at)) < DAY;

/** The installs of a list of reports, newest first. */
function whoOf(list) {
  const byInstall = new Map();
  for (const {install, version, platform, os} of list) { byInstall.delete(install); byInstall.set(install, {install, version, platform, os}); }
  return [...byInstall.values()].reverse();
}

/**
 * What to tell now. `list` = reports() oldest first, `state` = {causes: {cause: {open, at, told}}, left: {idOf: when}} of the last tick (`left` = the attempts left to the flow alert), `flowNow` = idOf of the attempts
 * the flow alert tells now, `inUse` = the versions that reported anything in the last 7 days.
 * -> {events: [{kind: 'down'|'up', cause, installs, times, who}], state} with the state after every event is told.
 */
export function judge(list, now, {causes = {}, left = {}, ours = {}}, {flowNow = new Set(), inUse = new Set(), own = new Set()} = {}) {
  // Remembered, because a failure is the flow alert's for 24 h and its problem is read for two weeks: on the second day it would look like nobody's.
  const leftNow = Object.fromEntries([...Object.entries(left).filter(([, at]) => at > now - KEEP_CLOSED_DAYS * DAY), ...list.map(idOf).filter(id => flowNow.has(id) && !left[id]).map(id => [id, now])]);
  const next = Object.fromEntries(Object.entries(causes).filter(([, entry]) => entry.at > now - (entry.open ? KEEP_DAYS : KEEP_CLOSED_DAYS) * DAY)), events = [], byCause = new Map();
  const time = item => Math.min(Date.parse(item.at), now);   // a computer whose clock is ahead must not keep a cause open for ever
  for (const item of list.filter(item => !own.has(item.install))) byCause.set(causeOf(item), [...(byCause.get(causeOf(item)) || []), item]);
  for (const [cause, entry] of Object.entries(next)) {
    const last = Math.max(entry.at, ...(byCause.get(cause) || []).map(time));
    if (!entry.open || now - last < QUIET_DAYS * DAY || !inUse.has(causeFields(cause).version)) continue;
    events.push({kind: 'up', cause});
    next[cause] = {...entry, open: false, at: now};
  }
  for (const [cause, items] of byCause) {
    const entry = next[cause];
    if (entry?.open) continue;
    const told = new Set(Object.entries(next).filter(([key]) => seenOf(key) === seenOf(cause)).flatMap(([, one]) => one.told));
    const fresh = items.filter(item => !told.has(idOf(item)) && !leftNow[idOf(item)] && time(item) > (entry?.at || 0));
    if (!fresh.length) continue;
    const who = whoOf(fresh);
    events.push({kind: 'down', cause, n: fresh.at(-1).n, installs: who.length, times: fresh.length, who});
    next[cause] = {open: true, at: now, told: [...(entry?.told || []), ...fresh.map(idOf)]};
  }
  const mine = tellOurs(list.filter(item => own.has(item.install) && !leftNow[idOf(item)]), now, ours);
  return {events: [...events, ...mine.events], state: {causes: next, left: leftNow, ours: mine.ours}};
}

// A cause without its version (the first field). A key kept before 23 Dec 2026 still has it.
const FIELDS = causeOf({}).split('|').length, anyVersion = cause => cause.split('|').slice(1 - FIELDS).join('|');

/** The reports of our own computers: one event a cause in QUIET_DAYS, over all versions, of its own state, so none of it counts for a real person. `key` = what is kept of it. */
function tellOurs(list, now, told) {
  const ours = {};   // old per-version keys of one problem fold into one: the newest time wins
  for (const [cause, at] of Object.entries(told)) if (at > now - QUIET_DAYS * DAY) ours[anyVersion(cause)] = Math.max(at, ours[anyVersion(cause)] ?? 0);
  const events = [], byCause = new Map();
  for (const item of list.filter(item => Date.parse(item.at) > now - DAY)) { const key = anyVersion(causeOf(item)); byCause.set(key, [...(byCause.get(key) || []), item]); }
  for (const [key, items] of byCause) {
    if (ours[key]) continue;
    events.push({kind: 'down', cause: causeOf(items.at(-1)), key, n: items.at(-1).n, ours: true, installs: whoOf(items).length, times: items.length, who: whoOf(items)});
    ours[key] = now;
  }
  return {events, ours};
}

/** The versions among the open causes old enough to close that still report anything. */
async function versionsInUse(db, causes, now) {
  const due = new Set(Object.entries(causes).filter(([, entry]) => entry.open && entry.at <= now - QUIET_DAYS * DAY).map(([cause]) => causeFields(cause).version)), used = new Set();
  for (const version of due) if (await db.prepare('SELECT 1 AS n FROM telemetry WHERE version = ? AND day > ? LIMIT 1').bind(version, day(new Date(now - QUIET_DAYS * DAY))).first()) used.add(version);
  return used;
}

/** The five-minute tick. Returns the events told. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.STATS || !env.WAITLIST) return [];
  const saved = await env.WAITLIST.get(STATE) || '{}', before = JSON.parse(saved), from = day(new Date(now.getTime() - READ_DAYS * DAY));
  const list = await reports(env.STATS, from);
  if (!list.length && saved === '{}') return [];
  const flowNow = new Set(list.some(item => item.attempt) ? (await attempts(env.STATS, from, now.getTime())).filter(item => flowTells(item, now.getTime())).map(idOf) : []);
  const own = new Set(await notUsers(env).catch(() => []));
  const {events, state} = judge(list, now.getTime(), before, {flowNow, own, inUse: await versionsInUse(env.STATS, before.causes || {}, now.getTime())}), told = [];
  for (const event of events) {
    const fields = causeFields(event.cause), down = event.kind === 'down';
    const who = await Promise.all((event.who || []).slice(0, SHOWN).map(async item => ({...await whoReported(env, item), own: own.has(item.install)})));
    const text = (down ? problemCard : problemQuietCard)({...event, title: titleOf(fields), where: whereOf({...fields, n: event.n}), version: fields.version, who}).text;
    // The log keeps 60 characters of the state and holds back a repeat: the kind first, then a short hash, because two causes can begin with the same 60 characters.
    const sent = await alertOwner(env, 'app-problem', {text, html: true, level: down ? 'problem' : 'ok', state: `${event.ours ? `ours ${day(now)}` : event.kind} ${await hash(event.cause)}`, fetcher, now}).catch(() => null);
    if (sent && (sent.sent || sent.via === 'switchboard')) { told.push(event); continue; }
    if (event.ours) { delete state.ours[event.key]; continue; }
    const was = before.causes?.[event.cause];
    if (was) state.causes[event.cause] = was; else delete state.causes[event.cause];
  }
  if (JSON.stringify(state) !== saved) await env.WAITLIST.put(STATE, JSON.stringify(state));
  return told;
}
