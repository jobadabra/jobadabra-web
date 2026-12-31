// Engines that do worse move back (JOB-202; owner, 1 Nov 2026: "adapt or report if one is doing worse than the other").
// Design: the two SUBSCRIPTION engines (codex, claude) are each in their normal place or demoted for 30 minutes. An engine is demoted when at least half of its last 10 real failures-or-answers
// were failures (at least 6 recorded; failures within one second of each other count once, BURST_MS; stalls whose runs overlapped count once, STALL_GROUP_MS): it goes behind the other subscription, the owner is told (Engineering, through the switchboard), /health shows it, and after 30 minutes it is tried first again with a fresh window.
// Never moved: Free AI (the fallback), a call that names its own engine, and anything counted as "ran out" (an empty allowance is not "worse"). Latency is reported in /health, never acted on: tiers and models differ and it is noisy.
import {card} from '../../../shared/tg-card.js';
import {SUBS} from './engines.mjs';
import {noteOnce, ADMIN_COSTS} from './fallback.mjs';

export const WINDOW = 10, MIN_RECORDED = 6, FAIL_SHARE = 0.5, DEMOTE_MS = 30 * 60 * 1000;
/** Failures of one engine this close together share one cause and count once. Why (12 Nov 2026, ba; log 17:05:39.48-.54Z): 8 parallel Codex calls ended together when a deploy took the container down, and five of them on top of five good calls were "5 of its last 10". PARALLEL (12) can fill the whole window in one instant. */
export const BURST_MS = 1000;
/** Stalls (the container's guard killed the run) whose runs overlapped count once, while the group is younger than this. Why (10 Dec 2026, ea; owner via coordinator 27: "Fix it (Recommended)";
 * broker log 10 Dec 03:22-03:26Z): a daily burst of ~30 parallel Codex calls left 8 stalls ending over two minutes (not within BURST_MS), each counted, so "codex failed 5 of its last 10" every morning.
 * Bounded, so a Codex that stalls on every call under steady load still counts once per group and is demoted (6 groups = 12 minutes). */
export const STALL_GROUP_MS = 120_000;
const off = env => String(env.ENGINE_ADAPT ?? '').trim() === 'off';

/** The subscription engines demoted at `now` (epoch ms); none when adapting is off. */
export async function demotedNow(storage, env, now = Date.now()) {
  if (off(env)) return [];
  const state = await storage.get('adapt') || {};
  return Object.entries(state.demoted || {}).filter(([, until]) => until > now).map(([engine]) => engine);
}

const FORBIDDEN = 2;   // in the window: 1 answered, 0 failed, 2 failed because ChatGPT answered 403

/** Records one real outcome of a subscription engine (ok = answered, !ok = failed) and demotes it when its recent window is bad. Other engines and other outcomes are ignored. */
export async function recordPerf(storage, env, engine, ok, now = Date.now(), {stalled = false, ms = 0, forbidden = false} = {}) {
  if (off(env) || !SUBS.includes(engine)) return;
  const verdict = await storage.transaction(async tx => {
    const state = await tx.get('adapt') || {};
    state.rings ||= {}; state.demoted ||= {}; state.lastFail ||= {};
    const ring = (state.rings[engine] ||= []);
    if (!ok && Math.abs(now - (state.lastFail[engine] ?? -Infinity)) < BURST_MS) return null;   // the same moment as a failure already counted
    if (!ok && stalled) {   // `ms`: how long the turn took, so its run started at now - ms
      const start = now - ms, group = (state.stalls ||= {})[engine];
      if (group && start < group.end && start - group.start < STALL_GROUP_MS) { group.end = Math.max(group.end, now); await tx.put('adapt', state); return null; }   // ran alongside a stall already counted
      state.stalls[engine] = {start, end: now};
    }
    if (!ok) state.lastFail[engine] = now;
    ring.push(ok ? 1 : forbidden ? FORBIDDEN : 0);
    if (ring.length > WINDOW) ring.shift();
    const failed = ring.filter(result => result !== 1).length, turnedAway = ring.filter(result => result === FORBIDDEN).length;
    let demoted = null;
    if (ring.length >= MIN_RECORDED && failed / ring.length >= FAIL_SHARE && !(state.demoted[engine] > now)) {
      state.demoted[engine] = now + DEMOTE_MS;
      state.rings[engine] = [];   // a fresh window when it comes back
      demoted = {failed, of: ring.length, turnedAway};
    }
    await tx.put('adapt', state);
    return demoted;
  });
  if (verdict) {
    const message = card({level: 'orange', headline: `AI broker: ${engine} failed ${verdict.failed} of its last ${verdict.of} calls`,
      verdict: {ok: false, text: `${verdict.turnedAway ? `ChatGPT refused ${verdict.turnedAway} of them with "403 Forbidden". This is not a used-up limit, so there is no reset time. ` : ''}The other subscription answers first for 30 minutes (if it is configured). /health shows it.`},
      link: {text: 'Open AI costs', url: ADMIN_COSTS}});
    await noteOnce(storage, env, new Date(now).toISOString().slice(0, 10), `adapt-${engine}-${Math.floor(now / DEMOTE_MS)}`, 'ai-broker-engine',
      message.text, '', {state: engine, level: 'problem', html: true});
  }
}
