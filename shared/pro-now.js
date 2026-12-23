// Whose rules an account's server search follows right now: Pro's or the trial's. Asked each time it matters (the schedule, the tick, a finished run), never written down.
// Why (owner, 23 Dec 2026, asked via AskUserQuestion: "Yes, same as Pro (Recommended)"): the app says PRO for an active promo code, and our servers gave that person the trial's one search a day.
// And the trial's 24 h used to be stored as the person's hours, so buying after switching Always on on changed nothing (the app had already sent its 4).
import {promoOn} from './pro.js';
import {promoActive} from './promo.js';

export const TRIAL_FREQ_HOURS = 24, MIN_FREQ_HOURS = 4;

/** True for a paid account, or an install with a live promo code. `payment` is pro_accounts.status. */
export async function proNow(env, {plan, payment, install}, now = new Date()) {
  if (plan === 'pro' && payment === 'active') return true;
  return promoOn(env) && promoActive(env, install, now, {used: false});   // an active promo code counts as Pro
}

/** The hours between two searches: what the person chose, or a day on the trial. 0 is "Only when I ask". */
export const hoursNow = (pro, asked) => (!asked ? 0 : pro ? asked : TRIAL_FREQ_HOURS);

/** hoursNow for one account's schedule, as it stands in the store. */
export async function scheduleHours(env, account, now = new Date()) {
  const row = await env.STATS.prepare('SELECT s.install, s.freq_hours, a.plan, a.status AS payment FROM hosted_schedules s JOIN pro_accounts a ON a.id = s.account WHERE s.account = ?').bind(account).first();
  return row ? hoursNow(await proNow(env, row, now), row.freq_hours) : 0;
}
