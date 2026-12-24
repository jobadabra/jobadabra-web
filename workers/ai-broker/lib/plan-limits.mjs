// A weekly plan line that shut CI out, told once per week and plan instead of as a refusal streak that opens and closes all night.
// Why (owner, 24 Dec 2026: "Yes, use them", after 🔴/🟢 pairs from 05:14 to 11:03 for one known cause): one 🟠 when a week's line first refuses a call, one 🟢 only after that plan really answered a call again.
// Every caller is a GitHub Actions job, so no user's request passes here. Guard: test/unit/workers/ai-broker/plan-limit-alert.test.js.
import {noteOnce, forgetNote, ADMIN_COSTS} from './fallback.mjs';
import {CODEX_LIMIT_PCT, claudeAllow, claudeWeekPercent} from './budget.mjs';

const NAMES = {codex: 'Codex', claude: 'Claude'}, PLANS = Object.keys(NAMES);
const REASONS = {codex: 'They used up this week\'s limit.', claude: 'They reached our 90% line for this week.'};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RETRY_MS = 60_000, EVENT = 'ai-broker-refusing';

/** Both weekly lines as they stand now. `codex` = the Codex week as the broker last read it ({usedPercent, resetsAt}) or null. */
export async function weeksOf(storage, codex) {
  const claude = ((await storage.get('claude:state')) || {}).limits;
  return {codex: {out: (codex?.usedPercent ?? 0) >= CODEX_LIMIT_PCT, resetsAt: codex?.resetsAt ?? null},
    claude: {out: !claudeAllow(claudeWeekPercent(claude)).ok, resetsAt: claude?.sevenDay?.resetsAt ?? null}};
}

/**
 * The plans whose weekly line alone refused this call, or null when anything else did (that is the refusal streak's). `weeks` = {codex, claude: {out, resetsAt}}.
 * `left` = the engines that did not answer (lib/walk.mjs); a refusal at the door has none, only its reason word.
 */
export function limitedPlans(why, left, weeks) {
  if ((left || []).some(entry => entry.engine === 'paid' && entry.why !== 'subs-out')) return null;   // the key's own turn failed: that is the streak's to report ('subs-out' = at its cap, which has its own card)
  const asked = (left || []).filter(entry => PLANS.includes(entry.engine));
  if (asked.length) return asked.every(entry => ['ran-out', 'budget'].includes(entry.why) && weeks[entry.engine]?.out) ? [...new Set(asked.map(entry => entry.engine))] : null;
  const plan = /^budget:claude-week/.test(why) ? 'claude' : /^budget:(week|own-share)/.test(why) ? 'codex' : null;
  return plan && weeks[plan]?.out ? [plan] : null;
}

const until = seconds => { const at = new Date(seconds * 1000); return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}, ${at.toISOString().slice(11, 16)} UTC`; };
export function shutText(plan, weeks) {
  const other = PLANS.find(one => one !== plan);
  return [`🟠 Our automatic tests can't use ${NAMES[plan]} until ${until(weeks[plan].resetsAt)}`, `${REASONS[plan]} Users are not affected.`,
    ...(weeks[other]?.out ? [`${NAMES[other]} is out too, so checks that need either of them can't run.`] : [])].join('\n');
}
export const backText = plan => `🟢 Our automatic tests can use ${NAMES[plan]} again`;

const keyOf = plan => `plan-limit:${plan}`;
const day = now => new Date(now).toISOString().slice(0, 10);

/** Sends the 🟠 for each of `plans` not told for this week; one that could not be delivered is tried again after a minute. */
export async function noteShut({storage, env, plans, weeks, now}) {
  for (const plan of plans) {
    if (!weeks[plan].resetsAt) continue;   // no reset time: the message would have no "until"
    const claim = await storage.transaction(async tx => {
      const state = await tx.get(keyOf(plan));
      if (state && now < state.until * 1000 && (state.told || now < state.retryAt)) return false;
      await tx.put(keyOf(plan), {until: weeks[plan].resetsAt, told: true, retryAt: now + RETRY_MS});
      return true;
    });
    if (!claim) continue;
    const marker = `plan-limit-${plan}-${weeks[plan].resetsAt}`;
    if (await noteOnce(storage, env, day(now), marker, EVENT, shutText(plan, weeks), ADMIN_COSTS, {state: `${plan}-shut`, level: 'problem'})) continue;
    await forgetNote(storage, day(now), marker);
    await storage.put(keyOf(plan), {until: weeks[plan].resetsAt, told: false, retryAt: now + RETRY_MS});
  }
}

/** The 🟢, when the plan that was told shut answered a call and its week is no longer at the line. */
export async function noteBack({storage, env, plan, weeks, now}) {
  if (!PLANS.includes(plan) || weeks[plan]?.out) return;
  const state = await storage.transaction(async tx => { const kept = await tx.get(keyOf(plan)); if (kept) await tx.delete(keyOf(plan)); return kept; });
  if (!state?.told) return;
  const marker = `plan-back-${plan}-${state.until}`;
  if (await noteOnce(storage, env, day(now), marker, EVENT, backText(plan), ADMIN_COSTS, {state: `${plan}-back`, level: 'ok'})) return;
  await forgetNote(storage, day(now), marker);
  await storage.put(keyOf(plan), state);   // told at the next answer
}
