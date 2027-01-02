// Focus, Jobs and Applying for an allowed phone (spec "The phone's read path"): Jobs and Applying are built here from the store's records, so they are right with the computer off;
// Focus, and where each application stands before Send, only the computer can say, and it pushes those into the `lists` table.
// Invariants: every field of an item is picked by name and is one the owner approved for the phone's locked copy (24 Dec 2026; jobadabra desktop/lib/phone-lists.js), so no
// CV, answer, Profile, note or message can ride along; a `lists` record with any other field is refused on the way in. Guard: test/unit/api/store-phone.test.js.
import {phoneAsks} from './phone-apply.js';
import {phoneFocus} from './phone-focus.js';
import {asMatched} from './company-names.js';
import {shownNames} from './shown-names.js';

export const LIMITS = {focus: 20, jobs: 100, newJobs: 30, applying: 100, about: 12_000, line: 300, sentDays: 7};
const PUSHED = {focus: ['kind', 'title', 'company', 'line', 'due', 'tone', 'button', 'link', 'job'], applying: ['urlKey', 'step', 'section', 'mark', 'form'], meta: ['made', 'language', 'version']};
const SAVED = ['Saved', 'Kit ready', 'Recruiter lead'], OUT = ['Dismissed', 'Closed'], META = 'lists:meta', DAY = 86400_000;
const STEPS = ['filling', 'needs', 'ready', 'sent'];
const STRONG = 50;   // the digest's own default minimum, as the computer's builder takes it; the store does not hold the person's setting

/** True when this is a record the computer may push for the phone, under this id. */
export function listItem(id, data) {
  const list = id === META ? 'meta' : /^(focus|applying):.{1,60}$/.exec(String(id))?.[1];
  return !!list && Object.entries(data).every(([field, value]) => (field === 'order' && list !== 'meta' ? Number.isInteger(value)
    : PUSHED[list].includes(field) && (value === null || Number.isFinite(value) || (typeof value === 'string' && value.length <= (['link', 'job', 'urlKey'].includes(field) ? 2000 : LIMITS.line)))));
}

const text = (value, most = LIMITS.line) => { const said = String(value ?? '').trim(); return said.length > most ? `${said.slice(0, most - 1).trimEnd()}…` : said; };
const web = value => (/^https:\/\//.test(value || '') ? text(value, 2000) : '');
const day = value => String(value || '').slice(0, 10);
const number = value => (Number.isFinite(value) ? value : null);
const parts = value => String(value || '').split(/;\s+/).map(one => text(one)).filter(Boolean).slice(0, 8);
const lines = value => (Array.isArray(value) ? value : String(value || '').split(/\n+|;\s+/)).map(one => text(one)).filter(Boolean).slice(0, 12);
const joined = value => text((Array.isArray(value) ? value.join(', ') : String(value || '')).replace(/ \+(?=,|$)/g, ' (a plus)'));
/** What the search read from the posting, named as the computer's builder names it (jobadabra desktop/lib/phone-lists.js facts). */
const facts = data => ({salary: text(data.salary), contract: text(data.contract, 60), workload: text(data.workload, 60), seniority: text(data.seniority, 60), languages: joined(data.languages), technologies: joined(data.technologies),
  does: lines(data.responsibilities), remote: text(data.remote_scope), visa: text(data.visa), onCall: text(data.on_call), deadline: day(data.deadline)});
const hex = async (algorithm, words) => [...new Uint8Array(await crypto.subtle.digest(algorithm, new TextEncoder().encode(words)))].map(b => b.toString(16).padStart(2, '0')).join('');
/** The app's short code of a job (jobadabra src/notion/client.py job_code): the same id the locked copy gives it. */
export const jobCode = async url => (await hex('SHA-1', String(url).trim())).slice(0, 8);

// The live records of a table with their link's hash, which joins a job's match to its application. A few at a time, keeping only what `slim` returns: the object has 128 MB, and thousands of
// postings held at once took several times that. The posting's text is read again for the chosen jobs only (`full`).
const BATCH = 50;
async function held(store, table, slim = data => data, where = '') {
  const out = [];
  for (let last = 0; ;) {
    const rows = store.rows(`SELECT rowid AS n, * FROM ${table} WHERE deleted = 0 AND rowid > ?${where} ORDER BY rowid LIMIT ${BATCH}`, last);
    for (const row of rows) out.push({table, id: row.id, hash: row.url_hash, data: slim(await store.unseal(table, row))});
    if (rows.length < BATCH) return out;
    last = rows.at(-1).n;
  }
}
const full = (store, {table, id}) => store.unseal(table, store.rows(`SELECT * FROM ${table} WHERE id = ?`, id)[0]);
const ofMatch = ({url, status, first_seen, fit, title, company, location}) => ({url, status, first_seen, fit, title, company, location});
const ofApplication = ({posting_text, ...data}) => data;

/**
 * Saved jobs up to LIMITS.jobs, and new ones too: at least LIMITS.newJobs of them, more when the saved ones leave room, the strong ones first.
 * The phone keeps the first 100 by order, so the new ones' share comes before the last saved ones. Jobs of one day and score go by their code.
 * The same rule as jobadabra desktop/lib/phone-lists.js chosenJobs; one shared list tests both.
 */
function chosen(rows) {
  const newest = (a, b) => b.found.localeCompare(a.found) || (b.fit ?? -1) - (a.fit ?? -1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0), strong = row => (row.fit ?? -1) >= STRONG;
  const saved = rows.filter(row => row.saved).sort(newest).slice(0, LIMITS.jobs);
  const fresh = rows.filter(row => !row.saved).sort((a, b) => strong(b) - strong(a) || newest(a, b)).slice(0, Math.max(LIMITS.newJobs, LIMITS.jobs - saved.length));
  const first = LIMITS.jobs - Math.min(LIMITS.newJobs, fresh.length);
  return [...saved.slice(0, first), ...fresh, ...saved.slice(first)];
}

/** One job as the phone draws it: Jobs' rows, and an application's own page (phone-job.js). */
export const jobItem = (url, data, saved) => ({role: text(data.title), company: text(data.company), place: text(data.location), mode: text(data.work_mode, 40),
    fit: number(data.fit), reason: text(data.reason), fits: parts(data.fit_detail?.strengths), check: parts(data.fit_detail?.gaps), found: day(data.first_seen), posted: day(data.posted), link: web(url), about: text(data.posting_text, LIMITS.about), saved, ...facts(data)});

async function jobsOf(store, matches, applications, found, db, names) {
  const applied = new Map(applications.map(one => [one.hash, one])), matched = new Map(matches.map(one => [one.hash, one]));
  const rows = [];
  const add = (url, data, saved, from = null) => rows.push({url, saved, found: day(data.first_seen), fit: number(data.fit), data, from});
  for (const one of matches) {
    if (one.data.status !== 'Open') continue;
    const stage = applied.get(one.hash)?.data.stage ?? '';
    if (stage === '' || SAVED.includes(stage)) add(one.data.url, one.data, stage !== '', one);
  }
  for (const one of applications) {   // a job added by hand has an application and no match
    const match = matched.get(one.hash);
    if (SAVED.includes(one.data.stage) && !match) add(one.data.url, one.data, true, one);
  }
  // Why (PR 952): a find saved then unsaved on the phone has an undecided application and no match yet; it stays listed as Always on's find until the computer syncs the match.
  const known = new Set([...matches, ...applications.filter(one => one.data.stage || matched.has(one.hash))].map(one => String(one.data.url || '').trim()));
  for (const job of found) if (job.link && !known.has(job.link)) add(job.link, {title: job.title, company: job.company, location: job.place, work_mode: job.mode, fit: job.fit, first_seen: job.at}, false);
  // What Always on read of a posting fills what the record lacks, here only: nothing is written. A job saved on the phone has an application with none of it.
  const read = new Map(found.map(job => [job.link, job.posting]));
  const filled = (url, data) => ({...read.get(String(url).trim()), ...Object.fromEntries(Object.entries(data).filter(([, value]) => value !== '' && value !== null))});
  const coded = await Promise.all(rows.filter(row => row.url).map(async row => ({...row, id: await jobCode(row.url)})));
  const out = [], urls = [];   // the stored link, http or https: the name goes by it, as in Applying and Focus
  for (const [order, row] of chosen(coded).entries()) urls.push(row.url), out.push({list: 'jobs', id: row.id, order, ...jobItem(row.url, {...filled(row.url, row.from ? await full(store, row.from) : row.data), ...(row.data.company ? {company: row.data.company} : {})}, row.saved)});
  const shown = await shownNames(db, out.map((one, n) => ({company: one.company, url: urls[n]})), names);
  return out.map((one, n) => [one, shown(one.company, urls[n])]);
}

// A computer's row names its job by the link key it sends with that job's record (`urlKey`), never by its own id for the row (a browser session, a job code): the record it joins is
// the application with that link, or, before there is one, the open match. A row that joins neither shows nothing.
async function applyingOf(store, applications, matches, records, now, db, names) {
  const states = new Map(await Promise.all(records.filter(one => one.id.startsWith('applying:') && one.data.urlKey).map(async one => [await store.codec.hash(one.data.urlKey), one.data])));
  const applied = new Set(applications.map(one => one.hash)), fits = new Map(matches.map(one => [one.hash, number(one.data.fit)]));
  const ahead = matches.filter(one => !applied.has(one.hash) && states.has(one.hash)).map(one => ({...one, data: {...one.data, stage: ''}}));
  const rows = [];
  for (const {id, hash, data} of [...applications, ...ahead]) {
    const state = states.get(hash), stage = data.stage ?? '';
    if (OUT.includes(stage)) continue;
    const gone = !!data.applied_on || ![...SAVED, '', 'Applying'].includes(stage), recent = !!data.applied_on && now - Date.parse(data.applied_on) <= LIMITS.sentDays * DAY;
    // Once sent, the record says so and the computer's older step no longer counts.
    const step = gone ? (recent ? 'sent' : '') : STEPS.includes(state?.step) && state.step !== 'sent' ? state.step : '';
    if (!step) continue;
    rows.push({url: data.url, at: state?.order ?? LIMITS.applying, item: {id: text(id, 60), role: text(data.title), company: text(data.company), place: text(data.location), fit: fits.get(hash) ?? number(data.fit), step,
      section: gone ? '' : text(state?.section, 20), mark: gone ? '' : text(state?.mark), sent: step === 'sent' ? day(data.applied_on) : '', form: gone ? '' : text(state?.form, 60)}});
  }
  rows.sort((a, b) => a.at - b.at || b.item.sent.localeCompare(a.item.sent));
  // The id is the job's code, as the locked copy gives its sent and not-started applications, so the phone can match the two.
  const first = rows.slice(0, LIMITS.applying), shown = await shownNames(db, first.map(row => ({company: row.item.company, url: row.url})), names);
  return Promise.all(first.map(async (row, order) => [{list: 'applying', order, ...row.item, id: row.url ? await jobCode(row.url) : row.item.id}, shown(row.item.company, row.url)]));
}

// The iPhone matches a job to its application by title and company (jobadabra-phone lib/copy.mjs), so one title at one stored company is sent under one name, jobs and applications alike: a row at
// another address of the posting carries no real name. Only where every such row says the same one is it sent; otherwise all keep the stored one, and no row borrows a name. Another title has no say.
// `pairs`: [row with its stored company, the name its own link gives]. The same rule as the Mac's copy (jobadabra desktop/lib/phone-lists.js).
function alike(pairs) {
  const said = new Map(), posting = row => JSON.stringify([row.company, row.role]);
  for (const [row, name] of pairs) said.set(posting(row), said.has(posting(row)) && said.get(posting(row)) !== name ? row.company : name);
  return pairs.map(([row]) => ({...row, company: said.get(posting(row))}));
}

/**
 * -> {rev, made, language, items}. `found`: Always on's finds no record may hold yet. `rev` names this exact answer, so an unchanged one is not sent again.
 * `kept`: where the last answer built is held. It stands while the account's revision and store, the finds and the hour are the same (the hour: a sent job leaves Applying after some days).
 */
export async function phoneLists(store, found = [], now = Date.now(), kept = {}, db = null) {   // `db`: the published employer list
  // GET /api/store/focus asks through the same read (api/store-phone.js): Focus alone, worked out here from the records.
  const cache = kept.names ||= {};   // the names read, held with the account object's memory
  if (found.focus) return {...await phoneFocus(store, found.focus, db, cache), made: '', language: ''};
  const key = JSON.stringify([store.storeId(), store.rows("SELECT value FROM meta WHERE name = 'rev'")[0]?.value, Math.floor(now / 3_600_000), found]);
  if (kept.key === key) return kept.out;
  const matches = await held(store, 'matches', ofMatch, " AND status = 'Open'"), applications = await held(store, 'applications', ofApplication), records = await held(store, 'lists');
  const named = await asMatched(store, applications, (one, company) => ({...one, data: {...one.data, company}}));
  const pushed = new Map(records.map(one => [one.id, one.data])), header = pushed.get(META);
  const focus = records.filter(one => one.id.startsWith('focus:')).sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0)).slice(0, LIMITS.focus)
    .map((one, order) => ({list: 'focus', id: one.data.rowId, ...Object.fromEntries(PUSHED.focus.map(field => [field, ['link', 'job'].includes(field) ? web(one.data[field]) : text(one.data[field])])), order}));
  const seen = {}, names = {seen, cache, now};
  const {canAsk, asks} = await phoneAsks(store, now);
  const jobs = (await jobsOf(store, matches, named, found, db, names)).map(([one, name]) => [asks.has(one.id) ? {...one, ask: asks.get(one.id)} : one, name]);
  const out = {made: text(header?.made, 40), language: text(header?.language, 10), ...(canAsk && {canAsk: 1}), items: [...focus, ...alike([...jobs, ...await applyingOf(store, named, matches, records, now, db, names)])]};
  const answer = {rev: (await hex('SHA-256', JSON.stringify(out))).slice(0, 12), ...out};
  if (!seen.failed) Object.assign(kept, {key, out: answer});   // names that could not be read are asked again
  return answer;
}
