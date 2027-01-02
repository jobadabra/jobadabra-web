// Everything our server reads of one account to prepare and fill a job, and whether it may: one place, so that what the database holds, or which yes allows it, changes here only.
// A job is one link: a record of the database, or an Always on find not collected yet. It is asked for by the app's short code of that link.
// Invariants: nothing is read without the yes (mayRead); a job the computer has taken on (documents made or being applied there), applied to or closed is left to it. Guard: test/unit/api/prepare-job.test.js.
import {readFile} from './account-files.js';
import {AccountStore} from './account-store.js';
import {agreed} from './consent.js';
import {codecOf, loadKey} from './keys.js';
import {urlKey} from './url-key.js';

/** The account's data, opened only after the yes: the yes to the database and, today, the person's own yes to preparing ('prepare'). -> {codec, store} or null. */
export async function mayRead(env, storage, account, versions) {
  if (!(await agreed(env, account, 'prepare', versions))) return null;
  if (!(await loadKey(env, account, 'data', env.STORE_KEK))) return null;   // never made here: with none there is nothing to read
  const codec = await codecOf(env, account, {prepare: true});
  return {codec, store: new AccountStore(storage, codec)};
}

const ON_COMPUTER = ['Kit ready', 'Applying'];
const BEFORE_SEND = ['', 'Saved', 'Recruiter lead'];
const OUT = ['Dismissed', 'Closed', 'dismissed'];

export const MIN_FIT = 70;   // ops/hosted/prepare/prepare.mjs MIN_FIT

/** '' or why this job is never prepared here: said before a run starts, so nothing is paid for it. */
export function neverPrepared(job) {
  let host = '';
  try { host = new URL(job.data.url).hostname.toLowerCase(); } catch { /* not a link: the steps say so */ }
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'linkedin';
  return (job.data.fit ?? -1) >= MIN_FIT ? '' : 'fit';
}

/** The job's name in everything a run writes: from its link alone, so an Always on find and the computer's own record of it are one job, and the computer can work the name out itself. */
export const keyOf = async url => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(String(url).trim())))].map(byte => byte.toString(16).padStart(2, '0')).join('');

// The live records of a table, a few at a time: the object has 128 MB and an account's jobs, opened all at once, take more (as shared/store/phone-lists.js held()). Only what a caller picks is kept.
export const BATCH = 50;
async function picked(store, table, pick) {
  const out = [];
  for (let last = 0; ;) {
    const rows = store.rows(`SELECT rowid AS n, * FROM ${table} WHERE deleted = 0 AND rowid > ? ORDER BY rowid LIMIT ${BATCH}`, last);
    for (const row of rows) { const one = {id: row.id, data: await store.unseal(table, row)}; if (await pick(one)) out.push(one); }
    if (rows.length < BATCH) return out;
    last = rows.at(-1).n;
  }
}
// By the store's own link key: the same job with a tracking parameter, another host case or a trailing slash is this job.
const linked = (store, table, url) => picked(store, table, row => urlKey(row.data.url) === urlKey(url));

/** 'applied' | 'closed' | 'on-computer' | null: why the job is no longer ours to prepare, by what the computer's records of the same link and its Applying list say. `applying_here` never runs out. */
export async function takenElsewhere(store, url) {
  const applications = await linked(store, 'applications', url), matches = await linked(store, 'matches', url);
  const stages = applications.map(one => one.data.stage ?? '');
  if (applications.some(one => one.data.applied_on)) return 'applied';
  if (stages.some(stage => OUT.includes(stage)) || matches.some(one => OUT.includes(one.data.status))) return 'closed';
  // `applying_here`: the computer's mark from its Apply press, cleared only by the computer. It is the one trace that lasts after a move, and age proves nothing: a lost computer may have sent.
  if (stages.some(stage => ON_COMPUTER.includes(stage)) || [...applications, ...matches].some(one => one.data.applying_here)) return 'on-computer';
  // A Background or Full automation Apply leaves the record's stage as it was while it waits: on a copy not yet moved, the computer's Applying list (lists, as the app pushes it) names it too.
  const key = urlKey(url);
  if ((await picked(store, 'lists', row => row.id.startsWith('applying:') && row.data.urlKey === key)).length) return 'on-computer';
  return stages.every(stage => BEFORE_SEND.includes(stage)) ? null : 'applied';
}

// What Always on found while the computer was away (D1, as the run posted it), with the posting text it read.
const found = row => {
  const {url, title, company, location, work_mode, fit, description} = JSON.parse(row.payload);
  return {data: {url, title, company, location, work_mode, fit, description: description ?? ''}};
};
const inbox = async (env, account) => (await env.STATS.prepare('SELECT job, payload FROM hosted_inbox WHERE account = ? ORDER BY id DESC').bind(account).all()).results;

/** The job a run names: a record of the copy (`table/id`) or an Always on find (`inbox/<job>`). -> {ref, data} or null. */
export async function jobAt(env, account, store, ref) {
  const table = ref.slice(0, ref.indexOf('/')), id = ref.slice(ref.indexOf('/') + 1);
  if (table !== 'inbox') { const held = await store.get(table, id); return held ? {ref, data: held.data} : null; }
  const row = (await inbox(env, account)).find(each => each.job === id);
  return row ? {ref, data: found(row).data} : null;
}

/** The job a short code names: the computer's own record first (match, else application), else Always on's find. -> {ref, data} | {error: 'no such job' | 'two jobs share this code'}. */
export async function byCode(env, account, store, code) {
  const named = new Map();   // link -> where it is; the first found wins, and the computer's records are looked at first
  const add = async (url, ref, data) => { if (url && (await keyOf(url)).startsWith(code) && !named.has(String(url).trim())) named.set(String(url).trim(), {ref, data}); };
  for (const table of ['matches', 'applications']) await picked(store, table, async row => { await add(row.data.url, `${table}/${row.id}`, row.data); return false; });
  for (const row of await inbox(env, account)) await add(found(row).data.url, `inbox/${row.job}`, found(row).data);
  if (named.size !== 1) return {error: named.size ? 'two jobs share this code' : 'no such job'};
  return [...named.values()][0];
}

/** The posting an Always on find of this link came with, or ''. */
export async function foundPosting(env, account, url) {
  const row = (await inbox(env, account)).map(found).find(each => String(each.data.url || '').trim() === String(url).trim());
  return row?.data.description ?? '';
}

const bytesJson = bytes => (bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null);

/** The one job of a run with everything it is made from, and the stamp of that: the same stamp means the same documents would be made. */
export async function sources(env, account, store, job) {
  const inputs = await inputsOf(store);
  const profile = (await store.get('texts', 'profile'))?.data.markdown ?? '', answers = (await store.get('texts', 'answers'))?.data.markdown ?? '';
  // The posting text is a record of its own beside the job, named by its link. None: the job is left ('no-posting'); nothing is guessed and no site is visited.
  const {id: postingId} = await store.place('sections', {data: {app_id: '', name: `posting:${job.data.url}`}});
  const posting = (await store.get('sections', postingId))?.data.text || job.data.description || await foundPosting(env, account, job.data.url);
  // The CV file itself, not only what was read from it: replaced or removed, nothing made from the old one stands.
  const cv = (await store.get('files', (await store.place('files', {data: {app_id: '', name: 'cv.pdf'}})).id))?.data.sha256 ?? '';
  const made = JSON.stringify([{...inputs, madeAt: undefined}, profile, answers, posting.replace(/\s+/g, ' ').trim().slice(0, 12000), cv]);
  const stamp = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(made))), byte => byte.toString(16).padStart(2, '0')).join('');
  return {inputs, profile, answers, posting, stamp};
}

/** A file a run or the computer keeps under this name, or null. */
export const keptBytes = async (env, account, codec, store, name) => {
  const bytes = await readFile(env, account, codec, store, (await store.place('files', {data: {app_id: '', name}})).id);
  return bytes ? new Uint8Array(bytes) : null;
};
export const kept = async (env, account, codec, store, name) => bytesJson(await keptBytes(env, account, codec, store, name));

/** The facts the computer wrote for a server (today a record of its own), or null. */
export const inputsOf = async store => (await store.get('settings', 'prepare_inputs'))?.data ?? null;
