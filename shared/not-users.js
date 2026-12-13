// The computers that are not users: the owner's own and test ones, marked with "Not a user" on /admin/growth/app and left out of App usage (shared/app-usage.js) and the Monday message.
// Why (12 Dec 2026, owner: "Add the button (Recommended)"): with so few installs, the owner's own use was a large part of every number, and nothing on the site could tell it from a user's.
// Nothing is deleted: the mark is one row (D1 not_users), and "Count again" removes it. The app reports and sends its usage steps under the same random id (desktop/lib/app-feedback.js installId).
// Guard: test/unit/shared/not-users.test.js.
/** A version that was never released, as a pattern that reads the same in JavaScript and in PostHog: the number in the app's source (0.9.0, 0.4.0-alpha; a release counts the last part up, public RELEASE.md) or a test package's 0.0.1. */
export const UNRELEASED = '^[0-9]+[.][0-9]+[.]0$|^0[.]0[.]1$|-alpha$';
export const unreleased = version => new RegExp(UNRELEASED).test(String(version));
/** A PostHog question without the computers that only ever ran such a build: our own tests and runs from source (13 Dec 2026: 4 of them counted as "started setup"). One that also ran a release stays. (A function as the replacement: the pattern holds $', which replaceAll reads as "the rest of the text".) */
export const released = query => query.replaceAll('FROM events WHERE ', () => `FROM events WHERE distinct_id IN (SELECT distinct_id FROM events WHERE NOT match(toString(properties.app_version), '${UNRELEASED}')) AND `);

const ID = /^[\w-]{8,64}$/, SHORT = 12;

/** What a page shows and sends back in place of a whole id. */
export const short = install => String(install).slice(0, SHORT);

/** The marked ids, sorted. Throws when they can't be read: numbers that silently count the owner again would look right. */
export async function notUsers(env) {
  if (!env.STATS) return [];
  return ((await env.STATS.prepare('SELECT install FROM not_users ORDER BY install').all()).results || []).map(row => row.install);
}

/** Marks or unmarks the computer whose short id this is. False when no such computer reported (to mark) or is marked (to unmark: its reports may be gone after 90 days). */
export async function setCounted(env, computer, counted, now = new Date()) {
  const found = (await env.STATS.prepare(counted ? 'SELECT install FROM not_users WHERE substr(install, 1, ?) = ?' : 'SELECT DISTINCT install FROM telemetry WHERE substr(install, 1, ?) = ?').bind(SHORT, String(computer)).all()).results || [];
  if (found.length !== 1) return false;
  if (counted) await env.STATS.prepare('DELETE FROM not_users WHERE install = ?').bind(found[0].install).run();
  else await env.STATS.prepare('INSERT INTO not_users (install, at) VALUES (?, ?) ON CONFLICT(install) DO NOTHING').bind(found[0].install, now.toISOString()).run();
  return true;
}

/** A PostHog question without these computers: each of its reads of events skips them. A question's conditions are joined with AND only (guarded by the test). */
export function without(query, installs) {
  const ids = installs.filter(id => ID.test(id));
  if (!ids.length) return query;
  if (/FROM events\b(?! WHERE )/.test(query)) throw new Error('a read of events without WHERE');
  return query.replaceAll('FROM events WHERE ', `FROM events WHERE distinct_id NOT IN (${ids.map(id => `'${id}'`).join(', ')}) AND `);
}
