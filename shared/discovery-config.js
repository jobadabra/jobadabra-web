// The feature-discovery pop-ups' settings, which the owner tunes on /admin/growth/pop-ups without an app release (owner, 15 Dec 2026: "so that we can fine tune our
// strategy in the future, based on these analytics/data"). Served to the app in the aliases pack (api/aliases.js, `discovery`); the app keeps its own built-in copy
// as the fallback and checks what it gets against the same rules (jobadabra desktop/lib/discovery-config.js). Plan: docs/superpowers/plans/2026-12-15-popups-discovery.md.
// Invariants: only the fixed FEATURES names; every number within its LIMITS; `version` only grows (each change is a new version, and every event carries it).
// Guard: test/unit/shared/discovery-config.test.js.

/** The features a pop-up may invite the person to turn on, most valuable first (the default order). The app knows each one's switch. */
export const FEATURES = ['linkedin', 'gmail', 'notifications', 'always_on', 'job_boards', 'built_in_ai'];
/** What each number may be: [lowest, highest]. */
export const LIMITS = {dailyCap: [0, 2], useMinutes: [10, 600], againDays: [1, 90], maxAsks: [1, 5]};
/** The built-in values (owner, 15 Dec 2026): one a day, after an hour of use, again 14 days after "Not now", at most twice each. */
export const DEFAULTS = Object.freeze({version: 1, order: FEATURES, off: [], dailyCap: 1, useMinutes: 60, againDays: 14, maxAsks: 2});
const KEY = 'discovery-config';

const within = (value, [low, high]) => Number.isInteger(value) && value >= low && value <= high;

/** A config as both ends accept it, or null: known names only, each once; numbers inside LIMITS. A feature missing from `order` goes last, in the default order. */
export function cleanConfig(given) {
  if (!given || typeof given !== 'object' || !Number.isInteger(given.version) || given.version < 1) return null;
  if (!Object.entries(LIMITS).every(([name, range]) => within(given[name], range))) return null;
  const listed = (Array.isArray(given.order) ? given.order : []).filter((name, i, all) => FEATURES.includes(name) && all.indexOf(name) === i);
  const off = (Array.isArray(given.off) ? given.off : []).filter((name, i, all) => FEATURES.includes(name) && all.indexOf(name) === i);
  return {version: given.version, order: [...listed, ...FEATURES.filter(name => !listed.includes(name))], off,
    dailyCap: given.dailyCap, useMinutes: given.useMinutes, againDays: given.againDays, maxAsks: given.maxAsks};
}

/** The config in force: the owner's last saved one, else DEFAULTS. Never throws. */
export async function discoveryConfig(env) {
  try { return cleanConfig(JSON.parse(await env.WAITLIST?.get(KEY) || 'null')) || {...DEFAULTS}; } catch { return {...DEFAULTS}; }
}

/** Saves the owner's change as the next version. -> {ok, config} or {ok: false, error}. */
export async function saveConfig(env, change) {
  const now = await discoveryConfig(env);
  const next = cleanConfig({...now, ...change, version: now.version + 1});
  if (!next) return {ok: false, error: 'A number is outside what the app accepts.'};
  await env.WAITLIST.put(KEY, JSON.stringify(next));
  return {ok: true, config: next};
}
