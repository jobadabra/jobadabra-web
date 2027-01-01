// Hosted Always on, the person's data at rest (spec docs/superpowers/specs/2026-10-16-hosted-always-on.md §2): the run's state (tar of data/) and the profile/search/CV the app pushes live encrypted in R2
// (env.HOSTED_STATE) under a key per account derived from the Worker secret HOSTED_KEK. Routes: GET/PUT /api/hosted/state and GET /api/hosted/config (the run token, for the container);
// PUT /api/hosted/config, DELETE /api/hosted/data (the install key, for the person; also the account's server store). Guard: test/unit/api/hosted-state.test.js.
import {heldThere, movedWrite} from '../shared/store/only-copy.js';
import {hostOf} from '../shared/added-boards.js';
import {dropKept, keepPrevious} from '../shared/hosted-kept.js';
import {claim, forgetOwner, markDeleted, seen, wasDeleted} from '../shared/hosted-owner.js';
import {PHONE_TELEGRAM, drop, keyOf, read, write} from '../shared/hosted-storage.js';
export {open, seal} from '../shared/hosted-storage.js';
import {accountOf, readAccount} from '../shared/pro.js';
import {gone, hostedOn, installOf, runOf} from '../shared/hosted.js';
import {forget as forgetGmail} from './hosted-gmail.js';
import {EXPORT_PAUSED, oldDownload} from './hosted-export.js';
export {EXPORT_PAUSED};
import {agreedAfter, withdrawAccount} from './ready-consent.js';
import {agreedSince, answered, askedAt, badAge, withdraw} from '../shared/store/consent.js';
import {proofOf} from '../shared/install-proof.js';
import {hasStore, storeOf} from '../shared/store/place.js';

export const STATE_MAX = 50 * 1024 * 1024, CONFIG_MAX = 2 * 1024 * 1024;
const notFound = () => new Response('Not found', {status: 404});
const deny = () => Response.json({ok: false, error: 'unauthorized'}, {status: 401});
export const OTHER_COMPUTER = 'Another of your computers keeps your profile on our servers. Your changes here stay on this computer.';


// The container: GET gives back its state (404 on the first run), PUT keeps the new one. Only while its run is open.
export async function state(request, env, now = new Date()) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  const run = await runOf(env, request.headers.get('authorization'), now);
  if (!run) return deny();
  if (request.method === 'GET') {
    const bytes = await read(env, run.account, 'state.tgz');
    return bytes ? new Response(bytes, {headers: {'content-type': 'application/gzip'}}) : new Response('No state yet', {status: 404});
  }
  if (request.method !== 'PUT') return Response.json({ok: false, error: 'Use GET or PUT'}, {status: 405});
  const body = new Uint8Array(await request.arrayBuffer());
  if (!body.length || body.length > STATE_MAX) return Response.json({ok: false, error: 'bad size'}, {status: 413});
  await write(env, run.account, 'state.tgz', body);
  return Response.json({ok: true});
}

// The job boards the person added, with the address they pasted, so the search on our servers reads them too.
// Why (15 Dec 2026, owner via the coordinator, "Yes, while on"): kept only inside config.json, so it is encrypted with the rest and wipe() deletes it when Always on goes off.
const MAX_BOARDS = 10;
export function boardsOf(list) {
  const out = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    let url;
    try { url = new URL(String(item?.url)); } catch { continue; }
    const host = hostOf(url.hostname);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !host || url.href.length > 1000 || out.size >= MAX_BOARDS) continue;
    out.set(url.href, {url: url.href, name: String(item.name || host).slice(0, 80)});
  }
  return [...out.values()];
}

// PUT (install key): the app pushes {search, profile, boards?} when hosted goes on and whenever they change. GET (run token): the container reads them as JSON.
// Why (5 Nov 2026, Gitar on #407): no CV is kept. The app has sent cv '' since 16 Oct, and the privacy page says the CV is not sent; a cv field is dropped, not stored.
export async function config(request, env, now = new Date()) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  if (request.method === 'GET') {
    const run = await runOf(env, request.headers.get('authorization'), now);
    if (!run) return deny();
    // The Test's "Our server started and read your profile" (api/hosted-test.js): the first read with this run's token. A failed stamp (site.yml's
    // migration step may fail without stopping the deploy) costs the Test its step, never the run its profile.
    await env.STATS.prepare('UPDATE hosted_runs SET read_at = COALESCE(read_at, ?) WHERE id = ?').bind(now.toISOString(), run.id).run()
      .catch(error => console.error(`hosted read_at not stamped for ${run.id}: ${error.message}`));
    const bytes = await read(env, run.account, 'config.json');
    return bytes ? new Response(bytes, {headers: {'content-type': 'application/json'}}) : new Response('No config yet', {status: 404});
  }
  if (request.method !== 'PUT') return Response.json({ok: false, error: 'Use GET or PUT'}, {status: 405});
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return deny();
  const moved = await movedWrite(request, env, account.id, now);
  if (moved) return moved;
  const text = await request.text();
  let given;
  try { given = JSON.parse(text); } catch { return Response.json({ok: false, error: 'Send JSON'}, {status: 400}); }
  if (text.length > CONFIG_MAX || typeof given.search !== 'object' || !given.search) return Response.json({ok: false, error: 'bad config'}, {status: 413});
  const boards = boardsOf(given.boards);
  const kept = JSON.stringify({search: given.search, profile: String(given.profile || ''), ...(boards.length ? {boards} : {})});
  // Why (1 Jan 2027): installed apps send their profile at start without asking what is stored, so a delete must hold and another computer's start must not replace this one's.
  if (await wasDeleted(env, account.id)) return gone();
  await seen(env, install, now);
  if (!await claim(env, account.id, install, {replace: given.replace === true}, now)) return Response.json({ok: false, code: 'other_computer', error: OTHER_COMPUTER}, {status: 409});
  await env.STATS.prepare('UPDATE hosted_schedules SET install = ? WHERE account = ?').bind(install, account.id).run();
  await keepPrevious(env, account.id, install, now);
  await write(env, account.id, 'config.json', new TextEncoder().encode(kept), {by: install});
  // A delete that ran while this was being written: its marker is put before it removes anything, so it is seen here and this write goes too.
  if (await wasDeleted(env, account.id)) {
    await env.HOSTED_STATE.delete(keyOf(account.id, 'config.json'));
    await dropKept(env, account.id);
    await forgetOwner(env, account.id);   // claim() may have noted this computer after the delete forgot the owner
    return gone();
  }
  return Response.json({ok: true});
}

// Everything we hold for an account, gone: R2 objects, schedule, runs, inbox. -> a receipt of what was removed. (The account stays: "Delete my account" is separate.)
export async function wipe(env, account, now = new Date(), {keepTelegram = false} = {}) {
  await markDeleted(env, account, now);   // first: an upload on its way sees it and takes itself back
  await forgetOwner(env, account);
  let objects = 0;
  for (const name of ['state.tgz', 'config.json']) if (await env.HOSTED_STATE?.head?.(keyOf(account, name))) { await env.HOSTED_STATE.delete(keyOf(account, name)); objects++; }
  objects += await dropKept(env, account);   // the profile another computer replaced (shared/hosted-kept.js)
  objects += keepTelegram ? 0 : await drop(env, account, PHONE_TELEGRAM);   // the person's Telegram bot key (shared/phone-telegram.js)
  objects += await forgetGmail(env, account);   // the sealed Gmail connection and its decisions (api/hosted-gmail.js)
  const gone = async table => (await env.STATS.prepare(`DELETE FROM ${table} WHERE account = ?`).bind(account).run()).meta?.changes ?? 0;
  const inbox = await gone('hosted_inbox'), runs = await gone('hosted_runs'), schedules = await gone('hosted_schedules');
  await gone('hosted_restores').catch(error => { if (!/no such table/i.test(error.message)) throw error; });   // which computers restored it, and a permit not used yet (api/hosted-restore.js)
  return {objects, inbox, runs, schedules};
}

// Always on turned on after the delete was asked stays, with what it runs on (profile, search memory, connections: their files carry no date to judge by). What it found and ran before `asked` has one, and goes.
async function wipeOlder(env, account, asked) {
  const gone = async (table, dated) => (await env.STATS.prepare(`DELETE FROM ${table} WHERE account = ? AND ${dated} < ?`).bind(account, asked.toISOString()).run()).meta?.changes ?? 0;
  return {objects: 0, inbox: await gone('hosted_inbox', 'at'), runs: await gone('hosted_runs', 'started_at'), schedules: 0};
}

/** Whether Always on was turned on by the person after `asked` and is still on (turned_on_at, shared/hosted.js). */
async function turnedOnSince(env, account, asked) {
  if (!asked) return false;
  const row = await env.STATS.prepare('SELECT state, turned_on_at FROM hosted_schedules WHERE account = ?').bind(account).first()
    .catch(error => { if (/no such (table|column)/i.test(error.message)) return null; throw error; });   // the migration not applied yet: nothing was kept, so as before
  return !!row && row.state !== 'off' && row.turned_on_at > asked.toISOString();
}

const storeAnswer = (env, account) => answered(env, account, 'store').catch(error => { if (/no such table/i.test(error.message)) return {ever: false}; throw error; });

// Why (1 Jan 2027, found by a read and reproduced): two computers can carry one install number (copied app data), and an old app on the second knows nothing of the account's copy: its "Turn off Always on" deleted all of it
// with the key alone. So while a yes to the copy stands, a delete is done only for the computer that proves its own secret, as taking the yes back is (api/store-consent.js), whatever PROOF_GATE says. Without proof NOTHING
// is deleted, Always on included: apps 0.9.122 and later repeat a refused delete at every start, and it would wipe again what the person had turned back on. A computer that lost its secret keeps its number and the site
// keeps the first secret, so it deletes from another computer of the account. No standing yes = no proof asked.
// -> the refusal, or null to go on.
async function unprovenDelete(request, env, account) {
  if (!env.RECORDS) return null;
  try { if (!(await storeAnswer(env, account)).since || (await proofOf(request, env)).state === 'proven') return null; } catch (error) {
    console.error(`nothing deleted: ${error.message}`);   // whether there is a copy cannot be read: later
    return Response.json({ok: false, error: DELETE_LATER}, {status: 503});
  }
  return Response.json({ok: false, error: DELETE_LATER, reason: 'proof'}, {status: 503});   // an error is the one answer every released app shows truthfully: before 0.9.122 any ok read as "deleted", a 401 as "nothing held"
}

// The account's server store (shared/store/object.js), with the same erase as taking the yes back (api/store-consent.js). Every DELETE /api/hosted/data does it, which is what the app calls for "Delete everything" and for turning Always on off (design 2026-12-30: both delete everything stored; the sent-jobs record and the consent record stay). PUT /api/hosted/schedule {on: false} alone erases nothing yet.
// No yes ever given = nothing was ever stored. Whenever there was one, only the store's own "ok" counts: anything else throws, and nobody is told "deleted". -> whether it was emptied, or 'kept' when agreed to after `asked`.
async function eraseAccountStore(env, account, install, asked, now) {
  if (!env.RECORDS) return false;
  const {ever} = await storeAnswer(env, account);
  if (!ever) return false;
  await withdraw(env, account, 'store', now, asked);   // first, so nothing is stored again while it is emptied
  if (await agreedSince(env, account, asked)) return 'kept';
  if (!hasStore(env) || !env.STORE_KEYS || !env.STORE_FILES) throw new Error('the store cannot be reached');
  const answer = await storeOf(env, account).fetch('https://store/consent', {method: 'POST', body: JSON.stringify({account, install, close: true})});
  if (!answer.ok) throw new Error('the store did not remove');
  return true;
}

export const DELETE_LATER = 'Not everything is deleted yet. It is tried again; you can also press Delete again in a few minutes.';
// GET /api/hosted/export and DELETE /api/hosted/data (install key): "Download my hosted data" and "Delete everything".
export async function own(request, env, now = new Date()) {
  if (!hostedOn(env)) return notFound();
  const install = await installOf(request, env);
  // A delete says how long ago the person asked it (seconds): what was agreed to or turned on after that is left alone. Read by no other method.
  const age = request.method === 'DELETE' ? (await request.json().catch(() => null))?.age : undefined;
  if (badAge(age)) return Response.json({ok: false, error: 'bad age'}, {status: 400});
  const asked = askedAt(age, now);
  let unread = false;   // a lookup that failed is not "no account": nothing is then said to be gone
  const account = install && await readAccount(env, install).catch(() => { unread = true; return null; });
  if (!account) {   // Why (13 Dec 2026): the app reads a 401 as "nothing held": an install with no account (or one that could not be read) still gets its application data deleted
    const applications = install && request.method === 'DELETE' ? await withdrawAccount(env, '', install, now, asked) : null;
    // Why (1 Jan 2027): never ok and never a 401 while the account is unread, also when this computer's application data just went: installed apps read ok as "deleted" (they ignore `everything`)
    // and a 401 as "nothing held", while the account's data may be there. The next try deletes the rest.
    if (unread && request.method === 'DELETE') return Response.json({ok: false, error: DELETE_LATER}, {status: 503});
    if (!applications) return deny();
    const {newer, ...removed} = applications;
    return Response.json({ok: true, everything: !newer, ...(newer && {kept: ['applications']}), receipt: {objects: 0, inbox: 0, runs: 0, schedules: 0, applications: removed}});
  }
  if (request.method === 'DELETE') {
    const refused = await unprovenDelete(request, env, account.id);
    if (refused) return refused;
    // Why (1 Jan 2027): a moved account's data is only on our servers, so nothing of it is deleted and no yes is taken back (shared/store/only-copy.js).
    let held = null;
    try { if (env.RECORDS && (await storeAnswer(env, account.id)).ever) held = await heldThere(env, account.id); } catch (error) {
      console.error(`nothing deleted: ${error.message}`);
      return Response.json({ok: false, error: DELETE_LATER}, {status: 503});
    }
    if (held) return Response.json(held, {status: 409});
    // Why (owner, 13 Dec 2026): the consent screen says turning Always on off deletes all it names, at once; only the search's data went. A failure answers an error, never "deleted".
    const alwaysOn = await turnedOnSince(env, account.id, asked);
    // Why (1 Jan 2027, #937 review): the Telegram key is the account's, so it stays with whatever stays: Always on, or a newer yes to applications.
    const keepTelegram = alwaysOn || await agreedAfter(env, account.id, install, asked);
    const receipt = alwaysOn ? await wipeOlder(env, account.id, asked) : await wipe(env, account.id, now, {keepTelegram}), applications = await withdrawAccount(env, account.id, install, now, asked, {keepTelegram});   // also with Always on kept: what was agreed to before `asked` goes
    let store = false;
    try {
      store = await eraseAccountStore(env, account.id, install, asked, now);
      // With the account's data gone, its signed-in devices (api/device.js) are signed out: those signed in before the person asked.
      if (!alwaysOn && store !== 'kept') await env.STATS.prepare('DELETE FROM devices WHERE account = ? AND created_at <= ?').bind(account.id, (asked || now).toISOString()).run()
        .catch(error => { if (!/no such table/i.test(error.message)) throw error; });
    } catch (error) {
      console.error(`store not deleted: ${error.message}`);
      return Response.json({ok: false, error: DELETE_LATER}, {status: 503});
    }
    const {newer, ...removed} = applications || {};
    const kept = [...(store === 'kept' ? ['copy'] : []), ...(alwaysOn ? ['alwaysOn'] : []), ...(newer ? ['applications'] : [])];
    return Response.json({ok: true, everything: !kept.length, ...(kept.length ? {kept} : {}), receipt: {...receipt, ...(applications ? {applications: removed} : {}), ...(store === true ? {store: true} : {})}});
  }
  if (request.method !== 'GET') return Response.json({ok: false, error: 'Use GET or DELETE'}, {status: 405});
  return oldDownload(env, account);   // the download itself takes a mailed code now (api/hosted-export.js)
}
