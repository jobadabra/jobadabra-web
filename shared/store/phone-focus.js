// The account's Focus for the phone, from the store's records (shared/focus.js is the rule; this reads the rows and picks the time zone).
// Invariants: the person's zone is the one the computer wrote to settings/preferences; the phone's own is used only when there is none, then UTC. Nothing is written. Guard: test/unit/api/store-phone.test.js.
import {focusLists} from '../focus-lists.js';
import {focusItems} from '../focus.js';
import {asMatched} from './company-names.js';
import {shownNames} from './shown-names.js';

const known = zone => { try { new Intl.DateTimeFormat('en-GB', {timeZone: zone}); return !!zone; } catch { return false; } };
const live = async (store, table) => Promise.all(store.rows(`SELECT * FROM ${table} WHERE deleted = 0`).map(async row => ({...await store.unseal(table, row), id: row.id, hash: row.url_hash})));

/** -> {rev, items, board?}. `items` is the list older apps draw; `board` the Mac's three lists. `rev` names this exact answer. */
export async function phoneFocus(store, {tz = '', now = Date.now()} = {}, db = null, cache = {}) {   // `cache`: the names already read
  const held = (await store.get('settings', 'preferences'))?.data?.time_zone;
  const timeZone = [held, tz].find(known) || 'UTC';
  const applications = await asMatched(store, await live(store, 'applications'), (one, company) => ({...one, company})), shown = await shownNames(db, applications, {cache, now});
  const records = {applications: applications.map(one => ({...one, company: shown(one.company, one.url)})), events: await live(store, 'events'), interviews: await live(store, 'interviews'), insights: await live(store, 'insights'), suggestions: [(await store.get('settings', 'suggestions'))?.data?.cards].flat().filter(Boolean)};
  const target = Number((await store.get('settings', 'search'))?.data?.preferences?.daily_applications_target) || 5;   // the Mac's own default
  const items = focusItems(records, {now, timeZone});
  let board;   // an odd row may cost the three lists, never the list older apps draw
  try { board = focusLists(records, {now, timeZone, target}); } catch (error) { console.error(`phone board not built: ${error.message}`); }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([items, board])));
  return {rev: [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 12), items, board};
}
