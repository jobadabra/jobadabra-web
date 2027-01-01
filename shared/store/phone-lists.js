// Focus, Jobs and Applying for an allowed phone (spec "The phone's read path"): Jobs and Applying are built here from the store's records, so they are right with the computer off;
// Focus, and where each application stands before Send, only the computer can say, and it pushes those into the `lists` table.
// Invariants: every field of an item is picked by name and is one the owner approved for the phone's locked copy (24 Dec 2026; jobadabra desktop/lib/phone-lists.js), so no
// CV, answer, Profile, note or message can ride along; a `lists` record with any other field is refused on the way in. Guard: test/unit/api/store-phone.test.js.
import {phoneFocus} from './phone-focus.js';

export const LIMITS = {focus: 20, jobs: 100, applying: 100, about: 4000, line: 300, sentDays: 7};
const PUSHED = {focus: ['kind', 'title', 'company', 'line', 'due', 'tone', 'button', 'link', 'job'], applying: ['urlKey', 'step', 'section', 'mark', 'form'], meta: ['made', 'language', 'version']};
const SAVED = ['Saved', 'Kit ready', 'Recruiter lead'], OUT = ['Dismissed', 'Closed'], META = 'lists:meta', DAY = 86400_000;
const STEPS = ['filling', 'needs', 'ready', 'sent'];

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
const hex = async (algorithm, words) => [...new Uint8Array(await crypto.subtle.digest(algorithm, new TextEncoder().encode(words)))].map(b => b.toString(16).padStart(2, '0')).join('');
/** The app's short code of a job (jobadabra src/notion/client.py job_code): the same id the locked copy gives it. */
export const jobCode = async url => (await hex('SHA-1', String(url).trim())).slice(0, 8);

// The live records of a table with their link's hash, which joins a job's match to its application.
async function held(store, table, where = '') {
  const rows = store.rows(`SELECT * FROM ${table} WHERE deleted = 0${where}`);
  return Promise.all(rows.map(async row => ({id: row.id, hash: row.url_hash, data: await store.unseal(table, row)})));
}

async function jobsOf(matches, applications, found) {
  const applied = new Map(applications.map(one => [one.hash, one])), matched = new Map(matches.map(one => [one.hash, one]));
  const rows = [];
  const add = (url, data, saved) => rows.push({url, saved, found: day(data.first_seen), fit: number(data.fit), item: {role: text(data.title), company: text(data.company), place: text(data.location), mode: text(data.work_mode, 40),
    fit: number(data.fit), reason: text(data.reason), fits: parts(data.fit_detail?.strengths), check: parts(data.fit_detail?.gaps), found: day(data.first_seen), posted: day(data.posted), link: web(url), about: text(data.about, LIMITS.about), saved}});
  for (const one of matches) {
    if (one.data.status !== 'Open') continue;
    const stage = applied.get(one.hash)?.data.stage ?? '';
    if (stage === '' || SAVED.includes(stage)) add(one.data.url, one.data, stage !== '');
  }
  for (const one of applications) {   // a job added by hand has an application and no match
    const match = matched.get(one.hash);
    if (SAVED.includes(one.data.stage) && !match) add(one.data.url, one.data, true);
  }
  // Why (PR 952): a find saved then unsaved on the phone has an undecided application and no match yet; it stays listed as Always on's find until the computer syncs the match.
  const known = new Set([...matches, ...applications.filter(one => one.data.stage || matched.has(one.hash))].map(one => String(one.data.url || '').trim()));
  for (const job of found) if (job.link && !known.has(job.link)) add(job.link, {title: job.title, company: job.company, location: job.place, work_mode: job.mode, fit: job.fit, first_seen: job.at}, false);
  rows.sort((a, b) => b.saved - a.saved || b.found.localeCompare(a.found) || (b.fit ?? -1) - (a.fit ?? -1));
  return Promise.all(rows.filter(row => row.url).slice(0, LIMITS.jobs).map(async (row, order) => ({list: 'jobs', id: await jobCode(row.url), order, ...row.item})));
}

// A computer's row names its job by the link key it sends with that job's record (`urlKey`), never by its own id for the row (a browser session, a job code): the record it joins is
// the application with that link, or, before there is one, the open match. A row that joins neither shows nothing.
async function applyingOf(store, applications, matches, records, now) {
  const states = new Map(await Promise.all(records.filter(one => one.id.startsWith('applying:') && one.data.urlKey).map(async one => [await store.codec.hash(one.data.urlKey), one.data])));
  const applied = new Set(applications.map(one => one.hash));
  const ahead = matches.filter(one => !applied.has(one.hash) && states.has(one.hash)).map(one => ({...one, data: {...one.data, stage: ''}}));
  const rows = [];
  for (const {id, hash, data} of [...applications, ...ahead]) {
    const state = states.get(hash), stage = data.stage ?? '';
    if (OUT.includes(stage)) continue;
    const gone = !!data.applied_on || ![...SAVED, '', 'Applying'].includes(stage), recent = !!data.applied_on && now - Date.parse(data.applied_on) <= LIMITS.sentDays * DAY;
    // Once sent, the record says so and the computer's older step no longer counts.
    const step = gone ? (recent ? 'sent' : '') : STEPS.includes(state?.step) && state.step !== 'sent' ? state.step : '';
    if (!step) continue;
    rows.push({url: data.url, at: state?.order ?? LIMITS.applying, item: {id: text(id, 60), role: text(data.title), company: text(data.company), place: text(data.location), fit: number(data.fit), step,
      section: gone ? '' : text(state?.section, 20), mark: gone ? '' : text(state?.mark), sent: step === 'sent' ? day(data.applied_on) : '', form: gone ? '' : text(state?.form, 60)}});
  }
  rows.sort((a, b) => a.at - b.at || b.item.sent.localeCompare(a.item.sent));
  // The id is the job's code, as the locked copy gives its sent and not-started applications, so the phone can match the two.
  return Promise.all(rows.slice(0, LIMITS.applying).map(async (row, order) => ({list: 'applying', order, ...row.item, id: row.url ? await jobCode(row.url) : row.item.id})));
}

/** -> {rev, made, language, items}. `found`: Always on's finds no record may hold yet. `rev` names this exact answer, so an unchanged one is not sent again. */
export async function phoneLists(store, found = [], now = Date.now()) {
  // GET /api/store/focus asks through the same read (api/store-phone.js): Focus alone, worked out here from the records.
  if (found.focus) return {...await phoneFocus(store, found.focus), made: '', language: ''};
  const [matches, applications, records] = [await held(store, 'matches', " AND status = 'Open'"), await held(store, 'applications'), await held(store, 'lists')];
  const pushed = new Map(records.map(one => [one.id, one.data])), header = pushed.get(META);
  const focus = records.filter(one => one.id.startsWith('focus:')).sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0)).slice(0, LIMITS.focus)
    .map((one, order) => ({list: 'focus', id: one.data.rowId, ...Object.fromEntries(PUSHED.focus.map(field => [field, ['link', 'job'].includes(field) ? web(one.data[field]) : text(one.data[field])])), order}));
  const out = {made: text(header?.made, 40), language: text(header?.language, 10), items: [...focus, ...await jobsOf(matches, applications, found), ...await applyingOf(store, applications, matches, records, now)]};
  return {rev: (await hex('SHA-256', JSON.stringify(out))).slice(0, 12), ...out};
}
