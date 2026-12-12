// "A job source stopped working" as an alert to the owner, never to a person using the app (owner, 12 Dec 2026, after SwissDevJobs closed and only a run's warning showed it: "can we get alerts when one of our
// sources become unavailable?"; asked via AskUserQuestion: "Daily check + installs (Recommended)"). Once a day our server reads each fixed source of the engine once, and the day's failed reads of
// people's apps count too (board_reads and finder_reads, api/pool.js). Two bad days in a row: one 🔴 message; the first good day after it: one 🟢.
// A day is bad when our read failed (an error, no answer, another site answering, a page without its jobs) and no app read the source that day, or when MIN_INSTALLS apps failed and none read it.
// Why MIN_INSTALLS (12 Dec 2026, session fh): an app's `failed` is one bit; one person may only be offline.
// Invariants: one read per source per day (the day is saved before the reads, so a crash cannot repeat them); a 401/403/429 is never "down" (the site may refuse only our server) and that site is left alone
// for WAIT days; a message nobody could deliver is tried again at a later tick; no install id in a message.
// It checks that a source answers with its usual content, not that the engine's own queries finish. Guard: test/unit/shared/source-alert.test.js.
import {alertOwner} from './notify-send.js';
import {sourceBackCard, sourceDownCard} from './owner-cards.js';

const DAY = 86400_000, STATE = 'source:alerts', BAD_DAYS = 2, MIN_INSTALLS = 2, FROM_HOUR = 18, TIMEOUT_MS = 25_000;   // from 18:00 UTC: most of the day's apps have reported
const WAIT = {401: 30, 403: 30, 429: 2};   // the next read of a site that refused, in days (the engine's plain reader also looks again after 30)
const AGENT = 'Jobadabra/0.1 (daily source check)';

/** The fixed sources (jobadabra src/sources/boards.py, aggregators.py, src/scout_candidates.py): {id, label, url, has: words its answer always holds, board: its id in board_reads when apps report it}. */
export const SOURCES = [
  {id: 'jobsch', label: 'jobs.ch', url: 'https://www.jobs.ch/en/vacancies/?term=nurse&page=1', has: '/en/vacancies/detail/', board: 'jobsch'},
  {id: 'techtree', label: 'TechTree', url: 'https://jobs.techtree.dev/', has: 'href="/job/', list: 'techtree'},
  {id: 'arbeitnow', label: 'Arbeitnow', url: 'https://www.arbeitnow.com/api/job-board-api', has: '"company_name"', board: 'arbeitnow'},
  {id: 'himalayas', label: 'Himalayas', url: 'https://himalayas.app/jobs/api?limit=1', has: '"companyName"', board: 'himalayas'},
  {id: 'jobicy', label: 'Jobicy', url: 'https://jobicy.com/api/v2/remote-jobs?count=1', has: '"jobTitle"', board: 'jobicy'},
  {id: 'hn', label: 'Hacker News "Who is hiring?"', url: 'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&query=hiring&hitsPerPage=1', has: '"objectID"', list: 'hn'},
  {id: 'whiteboards', label: 'Hiring without whiteboards', url: 'https://raw.githubusercontent.com/poteto/hiring-without-whiteboards/main/README.md', has: '- [', list: 'whiteboards'},
  {id: 'wikidata', label: 'Wikidata', url: `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent('SELECT ?site WHERE { wd:Q39 wdt:P856 ?site } LIMIT 1')}`, has: '"site"', list: 'wikidata'},
];

// What an app's employer finder uses beside the job boards (its `finder` words, jobadabra src/contribute.py finder_reads): {id, label, list}; our server's own read of the same list is its SOURCES entry.
// Why (12 Dec 2026, owner: the finder runs quietly inside Find jobs, so its warnings go "into the source-down alert"): nobody using the app is shown them any more.
// `ai` has no address to read: only people's apps can say that the finder's AI checks fail. An app whose own AI limit or key ended the checks says nothing.
const AI_CHECKS = {id: 'finder-ai', label: 'The AI checks of new employers', list: 'ai'};
const WATCHED = [...SOURCES, AI_CHECKS];
/** The words an app may send about its employer finder. */
export const FINDER_LISTS = WATCHED.map(source => source.list).filter(Boolean);

const site = url => new URL(url).hostname.replace(/^www\./, '');
const sameSite = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/** One read of a source by our server: {ok: true}, {why} when it does not work, or {refused: status}. */
async function read(source, fetcher) {
  try {
    const response = await fetcher(source.url, {headers: {'User-Agent': AGENT}, signal: AbortSignal.timeout(TIMEOUT_MS)});
    const landed = site(response.url || source.url);
    if (!sameSite(landed, site(source.url))) return {why: `it now leads to ${landed}`};
    if (WAIT[response.status]) return {refused: response.status};
    if (!response.ok) return {why: `it answers with an error (HTTP ${response.status})`};
    return (await response.text()).includes(source.has) ? {ok: true} : {why: 'it answers, but without its usual list'};
  } catch {
    return {why: 'it does not answer'};
  }
}

/** The day's reads by people's apps: {board id, or "list:" and the finder's word: {ok, failed}} installs. */
async function appReads(db, day) {
  const of = async (table, name) => (await db.prepare(`SELECT ${name} AS name, SUM(failed) AS failed, SUM(1 - failed) AS ok FROM ${table} WHERE day = ? GROUP BY ${name}`).bind(day).all()).results;
  const [boards, lists] = await Promise.all([of('board_reads', 'board'), of('finder_reads', 'list')]);
  return Object.fromEntries([...boards, ...lists.map(row => ({...row, name: `list:${row.name}`}))].map(row => [row.name, row]));
}

/** One source's day: {ok: true}, {why}, or null when nobody can say. `ours` = read() or null when our server left the site alone today. */
export function dayOf(ours, apps = {ok: 0, failed: 0}) {
  if (apps.ok > 0) return {ok: true};
  if (ours?.why) return {why: ours.why};
  if (apps.failed >= MIN_INSTALLS) return {why: `it failed for ${apps.failed} people and worked for nobody`};
  return ours?.ok ? {ok: true} : null;
}

/** The five-minute tick: once a day the reads, at every tick the messages still owed. Returns the messages told: [{id, down}]. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.STATS || !env.WAITLIST) return [];
  const saved = await env.WAITLIST.get(STATE) || '{}', state = {day: '', sources: {}, ...JSON.parse(saved)}, day = now.toISOString().slice(0, 10);
  const keep = () => env.WAITLIST.put(STATE, JSON.stringify(state));
  if (now.getUTCHours() >= FROM_HOUR && state.day !== day) {
    state.day = day;
    await keep();
    const apps = await appReads(env.STATS, day);
    await Promise.all(WATCHED.map(async source => {
      const entry = state.sources[source.id] ||= {bad: 0, why: '', told: false, wait: ''};
      const ours = !source.url || entry.wait > day ? null : await read(source, fetcher);
      if (ours?.refused) entry.wait = new Date(now.getTime() + WAIT[ours.refused] * DAY).toISOString().slice(0, 10);
      const verdict = dayOf(ours, apps[source.board || `list:${source.list}`]);
      if (verdict) Object.assign(entry, verdict.ok ? {bad: 0, why: ''} : {bad: entry.bad + 1, why: verdict.why});
    }));
    await keep();
  }
  const told = [];
  for (const source of WATCHED) {
    const entry = state.sources[source.id], down = entry?.bad >= BAD_DAYS;
    if (!entry || down === entry.told || (entry.told && entry.bad)) continue;
    const text = (down ? sourceDownCard : sourceBackCard)({label: source.label, why: entry.why, days: entry.bad}).text;
    const sent = await alertOwner(env, 'source-down', {text, html: true, level: down ? 'problem' : 'ok', state: `${source.id} ${down ? 'down' : 'up'}`, fetcher, now}).catch(() => null);
    if (sent && (sent.sent || sent.via === 'switchboard')) { entry.told = down; told.push({id: source.id, down}); }
  }
  if (told.length) await keep();
  return told;
}
