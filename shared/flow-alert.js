// "A key flow is broken for people" as an alert (owner, 12 Dec 2026, after a tester's Connect Gmail "got stuck": "any ability to detect inconsistent/unexpected behaviour of our app... even without the
// users reporting it to us?"). The site's five-minute tick reads the flow reports of the last two weeks (shared/flow-report.js) and tells the owner once per flow, app version and cause when it fails
// (🔴 "broken", 🟡 for a step a person does once) and once when it works again (🟢). A flow opens when
//   failed  one try failed or hung in the last 24 h with a cause not told yet. Why (21 Dec 2026, owner, asked via AskUserQuestion about waiting for more failures: "To me, even one failure should show as broken.
//           THis will allow us to detect bugs much earlier."): before, a version that had worked once stayed silent until 2 people or 3 tries in a row failed. The card says "1 of 5 tries failed", so one failure reads as one.
//   gave up 2 people, or one person 3 times in a row, cancelled after more than a minute: what a stuck person does, but one cancel is no failure.
//   rate    it worked 20 points less often than the week before, with 10 attempts from 3 installs in each week (the week before too: 1 of 1 is no baseline), and it still fails: not when
//           the last 3 tries of anybody worked. Why (22 Dec 2026, via coordinator 27): "Application kit works less often: 63%, was 85%" came five days after it stopped failing.
// A flow with `severalOnly` (looking for an update) opens a cause only when that many installs met that same cause in the last 24 h, in failures not told yet (31 Dec 2026, coordinator: one computer's network
// is no alarm), never by `rate`. A cause works again after 2 days without a failure of its own: the flow's good try comes once a version, so 3 in a row could take weeks.
// Setup opens only by `rate` (owner, 12 Dec 2026, asked via AskUserQuestion: "Only when it gets worse (Recommended)"): many who do not finish it are only looking.
// It works again when the last 3 tries of anybody worked: one good try proves nothing about a cause met by one form in five. A one-time step: when somebody it failed for got through, or the last 3 did.
// Never counted: handed over (but a background form filled up to the person's questions worked, shared/flow-report.js worked), offline, a quick cancel.
// Invariants: one card per opening; causes found at the same tick share a card; a failure is told once, also when its app reports a second end with another reason; a closed cause opens again only on failures after its
//   close; a card nobody could deliver is tried again at the next tick; a card names its installs (shared/install-who.js; owner, 14 Dec 2026) and says which are our own computers (shared/not-users.js), an address only
//   where the report says the person was told; a falling rate names nobody: it is about a share, not a person.
// Guard: test/unit/shared/flow-alert.test.js.
import {FLOWS, attempts, worked} from './flow-report.js';
import {notUsers} from './not-users.js';
import {alertOwner} from './notify-send.js';
import {whoReported} from './install-who.js';
import {flowBackCard, flowBrokenCard} from './owner-cards.js';

const QUIET_MS = 2 * 86400_000, DAY = 86400_000, STATE = 'flow:alerts', STUCK_CANCEL_S = 60, IN_A_ROW = 3, DROP = 0.2, MIN_ATTEMPTS = 10, MIN_INSTALLS = 3, SHOWN = 2;
const ONCE = new Set(['gmail', 'google', 'ai', 'cv']);   // a person does these once: who fails here may never try again
const time = item => Date.parse(item.at);
const broke = item => item.outcome === 'abandoned' || (item.outcome === 'failed' && item.reason !== 'offline');
const gaveUp = item => item.outcome === 'cancelled' && item.seconds > STUCK_CANCEL_S;
const installsOf = list => new Set(list.map(item => item.install));
const stopOf = item => [item.step, item.reason || (item.outcome === 'cancelled' ? 'gave up' : 'no-answer')].filter(Boolean).join(': ');

/** The places a list of bad attempts stopped, most common first: [[where, n]]. */
function stops(list) {
  const n = new Map();
  for (const item of list) n.set(stopOf(item), (n.get(stopOf(item)) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 3);
}

/** The installs of a list of bad attempts, the newest attempt of each, newest first. */
function whoOf(list) {
  const byInstall = new Map();
  for (const {install, version, platform, os, mailTold} of list) { byInstall.delete(install); byInstall.set(install, {install, version, platform, os, mailTold}); }   // a Map keeps a key's first place: an install that failed again moves to the end
  return [...byInstall.values()].reverse();
}

/**
 * What went wrong in one flow and version and is not told yet: {bad: the attempts, failed, tries: both of the last 24 h}, or null. `list` = its attempts in time order,
 * `entryOf(cause)` = what is kept of that cause, `told` = the attempts of earlier cards.
 */
function broken(list, now, entryOf, told) {
  const today = list.filter(item => time(item) > now - DAY), fresh = item => !told.has(item.attempt) && !entryOf(stopOf(item))?.open && time(item) > (entryOf(stopOf(item))?.at || 0);
  const quit = today.filter(gaveUp), inARow = install => { const last = list.filter(item => item.install === install && (worked(item) || broke(item) || gaveUp(item))).slice(-IN_A_ROW); return last.length === IN_A_ROW && !last.some(worked); };
  const stuck = installsOf(quit).size >= 2 || [...installsOf(quit)].some(inARow), failing = item => broke(item) || (stuck && gaveUp(item));
  const bad = today.filter(item => failing(item) && fresh(item));
  const several = FLOWS[list[0].flow].severalOnly;
  // severalOnly: each cause needs that many computers of its own, counted over failures not told yet: three computers with three reasons are three single ones.
  const shared = several ? bad.filter(item => installsOf(bad.filter(other => stopOf(other) === stopOf(item))).size >= several) : bad;
  return shared.length ? {bad: shared, failed: today.filter(failing).length, tries: today.filter(item => failing(item) || worked(item)).length} : null;
}

/** Whether a told cause is over: `after` = the tries since its card. */
function over(after, flow, installs) {
  const last = after.slice(-IN_A_ROW), good = after.length > 0 && worked(after.at(-1));
  return good && ((last.length === IN_A_ROW && last.every(worked)) || (ONCE.has(flow) && installs.includes(after.at(-1).install)));
}

/**
 * How often one flow worked in the last 7 days and in the 7 before, over all versions: {after, before}, each {rate, bad} or null with too few attempts or people to say.
 */
function weeks(list, now) {
  const share = (from, to) => {
    const judged = list.filter(item => time(item) > from && time(item) <= to && (worked(item) || broke(item)));
    return judged.length < MIN_ATTEMPTS || installsOf(judged).size < MIN_INSTALLS ? null : {rate: judged.filter(worked).length / judged.length, bad: judged.filter(broke)};
  };
  return {after: share(now - 7 * DAY, now), before: share(now - 14 * DAY, now - 7 * DAY)};
}

/**
 * What to tell now. `list` = attempts() of two weeks, `state` = {key: {open, at, installs, tries, usual}} from the last tick, key = "flow version|cause" (or "flow rate").
 * -> {events: [{kind: 'down'|'up', keys, flow, version, rule, once, installs, failed, tries, stops, who, before, after}], state} with the state after every event is told.
 */
export function judge(list, now, state) {
  // A key without a cause ("flow version") is from before 21 Dec 2026: what it told is not told again, and it leaves after two weeks.
  const lasting = key => key.includes('|') || key.endsWith(' rate');
  const next = Object.fromEntries(Object.entries(state).filter(([key, entry]) => (entry.open && lasting(key)) || entry.at > now - 14 * DAY)), events = [], groups = new Map(), flows = new Map();
  const push = (map, key, item) => map.set(key, [...(map.get(key) || []), item]);
  for (const item of [...list].filter(item => item.outcome && time(item) <= now + DAY).sort((a, b) => time(a) - time(b))) { if (!FLOWS[item.flow].rateOnly) push(groups, `${item.flow} ${item.version}`, item); push(flows, item.flow, item); }
  const open = (keys, facts, bad, kept) => {
    events.push({kind: 'down', keys, once: ONCE.has(facts.flow), ...facts, installs: installsOf(bad).size, stops: stops(bad), who: facts.rule === 'rate' ? [] : whoOf(bad)});
    for (const key of keys) next[key] = {open: true, at: now, ...kept(key)};
  };
  const close = (keys, facts) => { events.push({kind: 'up', keys, once: ONCE.has(facts.flow), ...facts}); for (const key of keys) next[key] = {...next[key], open: false, at: now}; };
  for (const [group, items] of groups) {
    const {flow, version} = items[0], prefix = `${group}|`, mine = Object.keys(next).filter(key => key.startsWith(prefix)), before = next[group]?.at || 0;
    const told = new Set(mine.flatMap(key => next[key].tries || []));
    const quiet = key => now - items.reduce((last, item) => broke(item) && prefix + stopOf(item) === key ? Math.max(last, time(item)) : last, next[key].at) > QUIET_MS;
    const ended = mine.filter(key => next[key].open && (FLOWS[flow].severalOnly ? quiet(key) : over(items.filter(item => time(item) > next[key].at && (worked(item) || broke(item) || gaveUp(item))), flow, next[key].installs || [])));
    if (ended.length) close(ended, {flow, version});
    const found = broken(items, now, cause => next[prefix + cause] || (before ? {at: before} : null), told);
    if (!found) continue;
    const {bad, ...counts} = found, of = key => bad.filter(item => prefix + stopOf(item) === key);
    open([...new Set(bad.map(item => prefix + stopOf(item)))], {flow, version, rule: 'failed', ...counts}, bad, key => ({installs: [...installsOf(of(key))], tries: of(key).map(item => item.attempt)}));
  }
  for (const [flow, items] of flows) {
    const key = `${flow} rate`, was = next[key], {after, before} = weeks(items, now), version = items.at(-1).version;
    if (!after || FLOWS[flow].severalOnly) continue;   // too few attempts to say anything: an open alert stays open
    if (!was?.open) {
      const judged = items.filter(item => worked(item) || broke(item)), lastBad = judged.filter(broke).at(-1), stopped = judged.slice(-IN_A_ROW).every(worked);
      if (before && !stopped && before.rate - after.rate >= DROP - 1e-9) open([key], {flow, version, rule: 'rate', before: before.rate, after: after.rate, lastFailed: {at: lastBad.at, version: lastBad.version}}, after.bad, () => ({usual: before.rate}));
    // Why (12 Dec 2026, Gitar on #698): closing whenever the drop was under 20 points told a recovery on a quiet weekend, on a rate that moved by one attempt, and a week later, when the bad week had
    // become the week before. It closes only when the flow is back within 10 points of the rate it had before the drop.
    } else if (was.usual - after.rate < DROP / 2) close([key], {flow, version, rule: 'rate'});
  }
  return {events, state: next};
}

/** The five-minute tick. An event is kept in the state only once the switchboard took it (sent, or held on purpose). Returns the events told. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.STATS || !env.WAITLIST) return [];
  const saved = await env.WAITLIST.get(STATE) || '{}', before = JSON.parse(saved);
  const list = await attempts(env.STATS, new Date(now.getTime() - 14 * DAY).toISOString().slice(0, 10), now.getTime());
  const {events, state} = judge(list, now.getTime(), before), told = [];
  const own = new Set(events.length ? await notUsers(env).catch(() => []) : []);
  // The state's first word is the kind: the log keeps 60 characters of it, and a 🟢 that reads like its 🔴 would be held back as the same news.
  for (const event of events) {
    const who = await Promise.all((event.who || []).slice(0, SHOWN).map(async item => ({...await whoReported(env, item), own: own.has(item.install)})));
    const facts = {...event, who, label: FLOWS[event.flow].label}, down = event.kind === 'down';
    const sent = await alertOwner(env, 'flow-broken', {text: (down ? flowBrokenCard : flowBackCard)(facts).text, html: true, address: who.map(item => item.address).filter(Boolean), level: down ? 'problem' : 'ok', state: `${event.kind} ${event.keys.join(', ')}`, fetcher, now}).catch(() => null);
    if (sent && (sent.sent || sent.via === 'switchboard')) { told.push(event); continue; }
    for (const key of event.keys) { if (before[key]) state[key] = before[key]; else delete state[key]; }
  }
  if (JSON.stringify(state) !== saved) await env.WAITLIST.put(STATE, JSON.stringify(state));
  return told;
}
