// "A key flow is broken for people" as an alert (owner, 12 Dec 2026, after a tester's Connect Gmail "got stuck": "any ability to detect inconsistent/unexpected behaviour of our app... even without the
// users reporting it to us?"). The site's five-minute tick reads the flow reports of the last two weeks (shared/flow-report.js) and tells the owner once per flow and app version when it opens (🔴) and once
// when it closes (🟢). Rules approved by the owner on 12 Dec 2026 (docs/superpowers/plans/2026-12-12-flow-health.md); a flow opens when
//   never   it failed or hung in the last 24 h and has not worked in that version (in the two weeks read), or
//   people  2 installs failed within 24 h, or row: 1 install failed 3 times in a row, or
//   rate    it worked 20 points less often than the week before, with 10 attempts from 3 installs in each week (the week before too: 1 of 1 is no baseline).
// Setup opens only by `rate` (owner, 12 Dec 2026, asked via AskUserQuestion: "Only when it gets worse (Recommended)"): many who do not finish it are only looking.
// Never counted: handed over, offline, a cancel. A cancel after a minute is what a stuck person does: it counts for `people` and `row`, not for `never`.
// Invariants: one card per opening; a closed card opens again only on failures after its close; a card nobody could deliver is tried again at the next tick; a broken flow's card names its installs (shared/install-who.js; owner, 14 Dec 2026), an address only
//   where the report says the person was told; a falling rate names nobody: it is about a share, not a person.
// Guard: test/unit/shared/flow-alert.test.js.
import {FLOWS, attempts} from './flow-report.js';
import {alertOwner} from './notify-send.js';
import {whoReported} from './install-who.js';
import {flowBackCard, flowBrokenCard} from './owner-cards.js';

const DAY = 86400_000, STATE = 'flow:alerts', STUCK_CANCEL_S = 60, IN_A_ROW = 3, DROP = 0.2, MIN_ATTEMPTS = 10, MIN_INSTALLS = 3, SHOWN = 2;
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

/** Why one flow in one version is broken now, or null. `list` = its attempts in time order, `since` = when its last card closed. */
function broken(list, now, since) {
  const fresh = list.filter(item => time(item) > since), today = fresh.filter(item => time(item) > now - DAY), failed = today.filter(broke);
  if (failed.length && !list.some(item => item.outcome === 'ok')) return {rule: 'never', bad: failed};
  const bad = today.filter(item => broke(item) || gaveUp(item));
  if (installsOf(bad).size >= 2) return {rule: 'people', bad};
  for (const install of installsOf(bad)) {
    const last = fresh.filter(item => item.install === install && (item.outcome === 'ok' || broke(item) || gaveUp(item))).slice(-IN_A_ROW);
    if (last.length === IN_A_ROW && last.every(item => item.outcome !== 'ok')) return {rule: 'row', bad: last};
  }
  return null;
}

/**
 * How often one flow worked in the last 7 days and in the 7 before, over all versions: {after, before}, each {rate, bad} or null with too few attempts or people to say.
 */
function weeks(list, now) {
  const share = (from, to) => {
    const judged = list.filter(item => time(item) > from && time(item) <= to && (item.outcome === 'ok' || broke(item)));
    return judged.length < MIN_ATTEMPTS || installsOf(judged).size < MIN_INSTALLS ? null : {rate: judged.filter(item => item.outcome === 'ok').length / judged.length, bad: judged.filter(broke)};
  };
  return {after: share(now - 7 * DAY, now), before: share(now - 14 * DAY, now - 7 * DAY)};
}

/**
 * What to tell now. `list` = attempts() of two weeks, `state` = {key: {open, at, installs, usual}} from the last tick, key = "flow version" (or "flow rate").
 * -> {events: [{kind: 'down'|'up', key, flow, version, rule, installs, n, stops, who, before, after}], state} with the state after every event is told.
 */
export function judge(list, now, state) {
  const next = Object.fromEntries(Object.entries(state).filter(([, entry]) => entry.open || entry.at > now - 14 * DAY)), events = [], groups = new Map(), flows = new Map();
  const push = (map, key, item) => map.set(key, [...(map.get(key) || []), item]);
  for (const item of [...list].filter(item => item.outcome && time(item) <= now + DAY).sort((a, b) => time(a) - time(b))) { if (!FLOWS[item.flow].rateOnly) push(groups, `${item.flow} ${item.version}`, item); push(flows, item.flow, item); }
  const open = (key, facts, bad) => { events.push({kind: 'down', key, ...facts, installs: installsOf(bad).size, n: bad.length, stops: stops(bad), who: facts.rule === 'rate' ? [] : whoOf(bad)}); next[key] = {open: true, at: now, installs: [...installsOf(bad)]}; };
  const close = (key, facts) => { events.push({kind: 'up', key, ...facts}); next[key] = {open: false, at: now}; };
  for (const [key, items] of groups) {
    const was = next[key], {flow, version} = items[0];
    if (!was?.open) { const why = broken(items, now, was?.at || 0); if (why) open(key, {flow, version, rule: why.rule}, why.bad); continue; }
    // Works again: somebody it failed for got through, or the last 3 attempts of anybody did (one success of a person it never failed for proves nothing).
    const after = items.filter(item => time(item) > was.at && (item.outcome === 'ok' || broke(item))), last = after.slice(-IN_A_ROW);
    if (after.at(-1)?.outcome === 'ok' && (was.installs.includes(after.at(-1).install) || (last.length === IN_A_ROW && last.every(item => item.outcome === 'ok')))) close(key, {flow, version});
  }
  for (const [flow, items] of flows) {
    const key = `${flow} rate`, was = next[key], {after, before} = weeks(items, now), version = items.at(-1).version;
    if (!after) continue;   // too few attempts to say anything: an open alert stays open
    if (!was?.open) {
      if (before && before.rate - after.rate >= DROP - 1e-9) { open(key, {flow, version, rule: 'rate', before: before.rate, after: after.rate}, after.bad); next[key].usual = before.rate; }
    // Why (12 Dec 2026, Gitar on #698): closing whenever the drop was under 20 points told a recovery on a quiet weekend, on a rate that moved by one attempt, and a week later, when the bad week had
    // become the week before. It closes only when the flow is back within 10 points of the rate it had before the drop.
    } else if (was.usual - after.rate < DROP / 2) close(key, {flow, version, rule: 'rate'});
  }
  return {events, state: next};
}

/** The five-minute tick. An event is kept in the state only once the switchboard took it (sent, or held on purpose). Returns the events told. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.STATS || !env.WAITLIST) return [];
  const saved = await env.WAITLIST.get(STATE) || '{}', before = JSON.parse(saved);
  const list = await attempts(env.STATS, new Date(now.getTime() - 14 * DAY).toISOString().slice(0, 10), now.getTime());
  const {events, state} = judge(list, now.getTime(), before), told = [];
  for (const event of events) {
    const who = await Promise.all((event.who || []).slice(0, SHOWN).map(item => whoReported(env, item)));
    const facts = {...event, who, label: FLOWS[event.flow].label}, down = event.kind === 'down';
    const sent = await alertOwner(env, 'flow-broken', {text: (down ? flowBrokenCard : flowBackCard)(facts).text, html: true, address: who.map(item => item.address).filter(Boolean), level: down ? 'problem' : 'ok', state: `${event.key} ${event.kind}`, fetcher, now}).catch(() => null);
    if (sent && (sent.sent || sent.via === 'switchboard')) told.push(event);
    else if (before[event.key]) state[event.key] = before[event.key];
    else delete state[event.key];
  }
  if (JSON.stringify(state) !== saved) await env.WAITLIST.put(STATE, JSON.stringify(state));
  return told;
}
