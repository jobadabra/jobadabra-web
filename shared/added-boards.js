// Job boards people add themselves: what may be said about one (a site's name and fixed words, never the pasted address), who asked for support, and what the owner decided.
// Used by api/board-asks.js (the app), api/employers.js (what every install gets) and admin/added-boards.js (the owner's list). Tables: migration 0178.
// Why (15 Dec 2026, owner via the coordinator: "Accept all 7"): an added board reaches everyone after 3 installs or the owner's approval; boards our own AI found stay at 1 install.
import {COUNTRIES} from './pool-tags.js';

/** Why a board could not be added, as the app says it. 'refuses' is the site's no (401/403, a check): only a public feed or the site agreeing changes it. The others are our reader's. */
export const WHYS = {refuses: 'refuses us', unreadable: 'our reader failed', no_jobs: 'our reader found no jobs', search_lost: 'our reader lost the search'};
export const RULINGS = ['supported', 'declined', 'shared'];
/** Installs that must have added a board before everyone gets it (the pool's k, api/employers.js SITES_K): the one number for the list and the sharing. */
export const SHARED_AT = 3;
export const KEEP_DAYS = 365;   // an ask waits this long for support, then it is deleted

const day = date => date.toISOString().slice(0, 10);
/** A public site's name ("jobs.example.com"), or null: no address, port, number address or name of a home network. */
export function hostOf(value) {
  const host = typeof value === 'string' ? value.trim().toLowerCase().replace(/^www\./, '') : '';
  return host.length <= 100 && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host) && !/\.(?:local|localhost|internal|lan|home|test|invalid|arpa)$/.test(host) ? host : null;
}
const list = text => { try { return JSON.parse(text)?.countries || []; } catch { return []; } };

/** The added boards every install gets: k installs added it, or the owner shared it. A country goes out only when k installs gave it (all of them once shared).
 *  -> [{host, kind: 'board_host', recipe: {countries}, installs}] */
export async function sharedBoards(db, k = SHARED_AT) {
  const rows = (await db.prepare(`SELECT install, host, body FROM sitefacts WHERE kind = 'board_host'`).all().catch(() => ({results: []}))).results || [];
  if (!rows.length) return [];
  const approved = new Set(((await db.prepare(`SELECT host FROM board_rulings WHERE ruling = 'shared'`).all().catch(() => ({results: []}))).results || []).map(row => row.host));
  const hosts = new Map();
  for (const row of rows) {
    const known = hosts.get(row.host) || {installs: new Set(), countries: new Map()};
    known.installs.add(row.install);
    for (const country of list(row.body)) known.countries.set(country, (known.countries.get(country) || 0) + 1);
    hosts.set(row.host, known);
  }
  return [...hosts].flatMap(([host, {installs, countries}]) => {
    const kept = [...countries].filter(([, n]) => approved.has(host) || n >= k).map(([country]) => country).sort();
    return kept.length ? [{host, kind: 'board_host', recipe: {countries: kept}, installs: installs.size}] : [];
  });
}

/** What the owner's list shows: {asks: [{host, asked, whys, countries, last, supported, declined}], added: [{host, installs, countries, shared}]}, most wanted first. */
export async function gatherAdded(db, k = SHARED_AT) {
  const all = async sql => (await db.prepare(sql).all()).results || [];
  const rulings = await all('SELECT host, ruling FROM board_rulings');
  const ruled = word => new Set(rulings.filter(row => row.ruling === word).map(row => row.host));
  const supported = ruled('supported'), declined = ruled('declined'), shared = ruled('shared');
  const asks = new Map(), added = new Map();
  for (const row of await all('SELECT host, why, country, day, told FROM board_asks')) {
    const ask = asks.get(row.host) || {host: row.host, asked: 0, told: 0, whys: {}, countries: new Set(), last: '', supported: supported.has(row.host), declined: declined.has(row.host)};
    ask.asked++; ask.told += row.told ? 1 : 0; ask.whys[row.why] = (ask.whys[row.why] || 0) + 1;
    if (row.country) ask.countries.add(row.country);
    if (row.day > ask.last) ask.last = row.day;
    asks.set(row.host, ask);
  }
  for (const row of await all(`SELECT host, body FROM sitefacts WHERE kind = 'board_host'`)) {
    const board = added.get(row.host) || {host: row.host, installs: 0, countries: new Set()};
    board.installs++; list(row.body).forEach(country => board.countries.add(country));
    added.set(row.host, board);
  }
  const plain = item => ({...item, countries: [...item.countries].sort()});
  return {asks: [...asks.values()].map(plain).sort((a, b) => Number(a.supported || a.declined) - Number(b.supported || b.declined) || b.asked - a.asked || a.host.localeCompare(b.host)),
    added: [...added.values()].map(board => ({...plain(board), shared: shared.has(board.host) ? 'owner' : board.installs >= k ? 'installs' : ''})).sort((a, b) => b.installs - a.installs || a.host.localeCompare(b.host))};
}

/** The owner's press. `on` false takes the ruling back. 'supported' and 'declined' replace each other. -> {ok} or {ok: false, error} */
export async function rule(db, input, now = new Date()) {
  const host = hostOf(input?.host), ruling = RULINGS.includes(input?.ruling) ? input.ruling : null;
  if (!host || !ruling) return {ok: false, error: 'Send a site and a ruling.'};
  // A new answer is told again: someone told "can't be done" hears when it works.
  if (ruling !== 'shared' && input.on !== false) await db.prepare('UPDATE board_asks SET told = 0 WHERE host = ? AND NOT EXISTS (SELECT 1 FROM board_rulings WHERE host = ? AND ruling = ?)').bind(host, host, ruling).run();
  const other = {supported: 'declined', declined: 'supported'}[ruling];
  if (input.on === false) await db.prepare('DELETE FROM board_rulings WHERE host = ? AND ruling = ?').bind(host, ruling).run();
  else {
    if (other) await db.prepare('DELETE FROM board_rulings WHERE host = ? AND ruling = ?').bind(host, other).run();
    await db.prepare('INSERT INTO board_rulings (host, ruling, at) VALUES (?, ?, ?) ON CONFLICT (host, ruling) DO NOTHING').bind(host, ruling, now.toISOString()).run();
  }
  return {ok: true};
}

/** Daily: asks older than KEEP_DAYS go. */
export const pruneAsks = (db, now = new Date()) => db.prepare('DELETE FROM board_asks WHERE day < ?').bind(day(new Date(now.getTime() - KEEP_DAYS * 86400000))).run();
export const countryOf = value => (COUNTRIES.includes(value) ? value : '');
export {day as dayOf};
