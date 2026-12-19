// The one alert of a cap, for every Worker: a 🟠 medium card when the count approaches the line, a 🔴 critical card when it reaches it, each once per period.
// The caller brings where the once-per-period flags live (`store`: KV on the site, Durable Object storage in the AI broker) and how a card is sent (`send`: alertOwner on the site,
// POST /ops/notify from the broker), so both Workers share one rule and one card. Registries: shared/cap-alerts.js (the site's lines), workers/ai-broker/lib/cap-notes.mjs (the broker's).
// Why (13 Nov 2026, owner: "Let's add Telegram alerts to all the caps/limits/stops.. One medium when we approaching the limit/cap and another one, ciritical, when we reached it").
// Why (13 Nov 2026, coordinator mac-95 via sa, try 1: "CI's drift lane today reached its stop: 24 calls of 24" fired every healthy night): a line is reached only when something was
// REFUSED, so 🔴 comes only from the caller's `reached` (passed at the refusal); a count at or past the line is at most 🟠. A lane whose normal run is its line sets no approach (Infinity).
// Invariants: never rejects, so an alert cannot fail a call; a reached card is sent once even when no approach card came, and no approach card follows it; a failed send gives
// its flags back so the next crossing tries again; the text holds counts and setting names only, never a person.
import {capCard} from './owner-cards.js';

// A cap's counter in the words and the bar of its card.
export const UNITS = {
  usd: {amount: micro => Math.round(Number(micro) / 1e4) / 100, show: n => `$${n.toFixed(2)}`, word: 'USD'},   // counted in micro-USD
  neurons: {amount: n => Math.round(Number(n)), show: n => `${n} neurons`, word: 'neurons'},
  percent: {amount: n => Math.round(Number(n)), show: n => `${n}%`, word: '%'},
  calls: {amount: n => Math.round(Number(n)), show: n => `${n} calls`, word: 'calls'},
  reports: {amount: n => Math.round(Number(n)), show: n => `${n} reports`, word: 'reports'},
  bytes: {amount: n => Math.round(Number(n) / 1048576), show: n => `${n} MB`, word: 'MB'},
  containers: {amount: n => Math.round(Number(n)), show: n => `${n} containers`, word: 'containers'},
  share: {amount: n => Math.round(Number(n) * 10) / 10, show: n => `${n}%`, word: '%'},   // a share with one decimal (shared/cloud-health.js: 0.4% of replies failed)
};
const TTL = {day: 2, week: 9, month: 40};
const periodOf = (period, now) => now.toISOString().slice(0, period === 'month' ? 7 : 10);
const flagOf = (name, level, period) => `cap:${name}:${level}:${period}`;
// A store with no claim of its own (KV): read, then write with a TTL. -> the flags' earlier values, or null when the first is already set.
const claimLoose = async (store, flags, ttl) => {
  const before = await Promise.all(flags.map(flag => store.get(flag)));
  if (before[0]) return null;
  await Promise.all(flags.map(flag => store.put(flag, '1', {expirationTtl: ttl})));
  return before;
};

/**
 * Tells the owner about one cap. `cap` = {name, title, event, period: 'day' | 'week' | 'month', unit (a key of UNITS), line(env), approach(env) (in the counter's unit), sees, fix};
 * `used` in the counter's unit (it can only approach); `reached` = the line refused something now (the only 🔴); `period` overrides the UTC day or month key (a plan's own week: its reset time).
 * `store` = {get, put(key, value, {expirationTtl}), delete}, or {claim(flags, ttlSeconds) -> earlier values or null when the first is set, delete} where the store can claim atomically; `send(event, level, text)` -> true when the alert is done (sent, held on purpose, or nothing configured).
 * -> 'reached' | 'approaching' | null (what was sent). Never rejects.
 */
export async function checkCap(env, cap, used, {now = new Date(), reached = false, period = null, store, send}) {
  try {
    if (!cap || !store) return null;
    const line = cap.line(env), near = cap.approach(env), key = period ?? periodOf(cap.period, now);
    const level = reached ? 'reached' : used != null && used >= near ? 'approaching' : null;
    if (!level) return null;
    const flags = level === 'reached' ? [flagOf(cap.name, 'reached', key), flagOf(cap.name, 'approaching', key)] : [flagOf(cap.name, level, key)], ttl = (TTL[cap.period] || 2) * 86400;
    const before = await (store.claim ? store.claim(flags, ttl) : claimLoose(store, flags, ttl));
    if (!before) return null;
    const unit = UNITS[cap.unit], done = used == null ? null : unit.amount(used), total = Number.isFinite(line) ? unit.amount(line) : null;
    const text = capCard(level, {title: cap.title, used: done == null ? null : unit.show(done), line: total == null ? null : unit.show(total), done, total, word: unit.word, sees: cap.sees, fix: cap.fix, words: cap.words, link: cap.link, why: cap.why, whyTitle: cap.whyTitle}).text;
    if (!(await send(cap.event, level, text).catch(() => false))) await Promise.all(flags.filter((_, i) => !before[i]).map(flag => Promise.resolve(store.delete?.(flag)).catch(() => {})));
    return level;
  } catch { return null; }
}
