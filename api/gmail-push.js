// Gmail push: Google tells Truto, and Truto tells this Worker, that a mailbox changed; the open app asks here every 30 seconds and then reads the new mail as it always did.
// Why (owner, 23 Dec 2026, relayed by the coordinator: "we got an email from Truto that they enabled push emails.. Pleas let's implement it"): a reply shows in about a minute instead of at the next check.
// This Worker reads no mail for it. Invariants:
// - kept per mailbox: Truto's connection id, Gmail's change number and times. Never an address, a subject or a mail, here or in a log; gone when Gmail is disconnected (the words are on /privacy).
// - an event counts only with Truto's signature (HMAC of the raw body); an unknown mailbox is answered like a known one, and nothing is kept.
// - nothing is called at Truto for a mailbox until the owner pressed Set up (admin/gmail-push.js), and only for an installation that may have push: GMAIL_PUSH "off" = nobody, "owner" = READY_OWNER only, "on" = everyone.
// - each history read is charged ($0.00035): at most READS_A_DAY per mailbox.
// Truto's own steps (their mail of 23 Dec 2026): install the Emails model once, a webhook for record:updated, run-post-install-actions for a connection made earlier, then one watch per mailbox, again at least every 7 days.
// Guard: test/unit/api/gmail-push.test.js.
import {installOf} from '../shared/hosted.js';
import {MAIN_HOST} from '../shared/hosts.js';
import {open, seal} from '../shared/notify-vault.js';
import {alertOwner} from '../shared/notify-send.js';
import {STATE} from '../shared/oauth-handoff.js';
import {ACCOUNT, askTruto, ownedBy} from './gmail-truto.js';
import {isOwnInstall} from './ready-consent.js';

export {isOwnInstall};   // for the admin page, which gets this module from the router

export const EVENTS = '/api/gmail/push/event';
export const ASK_EVERY_S = 30, READS_A_DAY = 60;
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const RENEW_MS = 23 * HOUR, QUIET_MS = 10 * MINUTE, RETRY_MS = HOUR, UNSEEN_MS = 14 * DAY, MODEL_WAIT_MS = 5 * MINUTE, READY_WAIT_MS = 2 * MINUTE;
const A_TICK = 20, BODY_MAX = 256 * 1024;
// Ids, not secrets: Truto's topic, our Production environment there, and its Emails model (Truto's mail of 23 Dec 2026).
const TOPIC = 'projects/crack-fold-474117-s0/topics/gmail-push', ENVIRONMENT = '6aec1524-614c-4178-888b-8130e139b15b', MODEL = '30882964-167f-4e5c-91a2-a8221b8c955e';
const HISTORY = /^[1-9]\d{0,19}$/;

const json = (status, body) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}});
const NEWER = '(LENGTH(?2) > LENGTH(history) OR (LENGTH(?2) = LENGTH(history) AND ?2 > history))';   // change numbers are up to 20 digits: compared as text, never as a rounded number
const run = async (env, sql, ...values) => (await env.STATS.prepare(sql).bind(...values).run()).meta?.changes || 0;
const first = (env, sql, ...values) => env.STATS.prepare(sql).bind(...values).first();

/** May this installation have push? */
export const pushOn = (env, install) => !!env.TRUTO_API_TOKEN && !!install && (env.GMAIL_PUSH === 'on' || (env.GMAIL_PUSH === 'owner' && isOwnInstall(env, install)));
/** Pushes arrive for this mailbox: watched, and the watch's own first push came (or is not late yet). Pure. */
export function working(row, now) {
  if (!row?.watched_at || now - Date.parse(row.watched_at) > RENEW_MS + 2 * HOUR) return false;
  return !quiet(row, now);
}
const quiet = (row, now) => !!row.watched_at && (row.pushed_at || '') < row.watched_at && now - Date.parse(row.watched_at) > QUIET_MS;

// --- Truto's event ---------------------------------------------------------------------------------------------------------------------------------------
async function signed(secret, header, bytes) {
  const given = /(?:^|,)\s*v=([\w-]+)/.exec(header || '')?.[1];
  if (!secret || !given) return false;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
    const mac = Uint8Array.from(atob(given.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
    return await crypto.subtle.verify('HMAC', key, mac, bytes);   // compares in constant time
  } catch { return false; }
}

/** The change number in Truto's event, '' when it has none. */
export function historyIn(payload) {
  const records = [payload?.records].flat().filter(each => each && typeof each === 'object');
  for (const record of records) {
    const found = String(record.history_id ?? record.remote_data?.historyId ?? record.remote_data?.history_id ?? '');
    if (HISTORY.test(found)) return found;
  }
  return '';
}

/** POST EVENTS, from Truto. A repeated or late event changes nothing: only a newer number counts as a change. */
export async function event(request, env, now = new Date()) {
  if (request.method !== 'POST') return json(405, {ok: false});
  if (!env.STATS) return json(503, {ok: false});
  if (Number(request.headers.get('content-length')) > BODY_MAX) return json(413, {ok: false});
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > BODY_MAX) return json(413, {ok: false});
  const kept = await first(env, "SELECT secret FROM gmail_push_setup WHERE name = 'webhook'");
  if (!(await signed(kept?.secret && await open(env, kept.secret), request.headers.get('x-truto-signature'), bytes))) return json(401, {ok: false});
  let said = null;
  try { said = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* a signed body that is no JSON: nothing to keep */ }
  const account = said?.payload?.integrated_account_id, history = historyIn(said?.payload), at = now.toISOString();
  if (said?.event === 'record:updated' && ACCOUNT.test(account || '') && history) {
    await run(env, `UPDATE gmail_push SET pushed_at = ?3, changed_at = CASE WHEN ${NEWER} THEN ?3 ELSE changed_at END, history = CASE WHEN ${NEWER} THEN ?2 ELSE history END WHERE account = ?1`, account, history, at);
  }
  return json(200, {ok: true});   // the same answer for an unknown mailbox; Truto turns off a webhook that keeps failing
}

// --- The app ---------------------------------------------------------------------------------------------------------------------------------------------
const mine = (env, install) => first(env, 'SELECT * FROM gmail_push WHERE install = ? ORDER BY seen_at DESC LIMIT 1', install);

/** Stop the watch at Truto (when there is one) and forget the mailbox, whatever Truto answers: an event for it is then nobody's. */
async function drop(env, row, fetcher) {
  if (row.watched_at) await askTruto(env, `/proxy/watch/stop?integrated_account_id=${row.account}`, {}, fetcher);
  await run(env, 'DELETE FROM gmail_push WHERE account = ?', row.account);
}

/**
 * /api/gmail/push, with the app's own key.
 * GET -> {on, working, history, at, every}: has my mailbox changed? POST {tenant, account}: this is my mailbox (checked at Truto). DELETE: Gmail is disconnected; also while the switch is off.
 */
export async function app(request, env, fetcher = fetch, now = new Date()) {
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) return json(405, {ok: false, error: 'Use GET, POST or DELETE'});
  const install = env.STATS && await installOf(request, env);
  if (!install) return json(401, {ok: false, error: 'unauthorized'});
  if (request.method === 'DELETE') {
    const {results} = await env.STATS.prepare('SELECT * FROM gmail_push WHERE install = ?').bind(install).all();
    for (const row of results) await drop(env, row, fetcher);
    return json(200, {ok: true, removed: results.length});
  }
  if (!pushOn(env, install)) return json(200, {ok: true, on: false});
  const at = now.toISOString();
  if (request.method === 'GET') {
    const row = await mine(env, install);
    if (!row) return json(200, {ok: true, on: true, known: false, working: false, every: ASK_EVERY_S});
    if (now - Date.parse(row.seen_at) > DAY) await run(env, 'UPDATE gmail_push SET seen_at = ? WHERE account = ?', at, row.account);
    return json(200, {ok: true, on: true, known: true, working: working(row, now), history: row.history, at: row.changed_at || '', every: ASK_EVERY_S});
  }
  const {tenant, account} = await request.json().catch(() => null) || {};
  if (!STATE.test(tenant || '') || !ACCOUNT.test(account || '')) return json(400, {ok: false, error: 'Not a Gmail connection.'});
  const owned = await ownedBy(env, account, tenant, fetcher, now.getTime());
  if (owned === null) return json(502, {ok: false, error: 'Truto did not answer. Try again in a minute.'});
  if (!owned) return json(404, {ok: false, error: 'This Gmail connection is not on this computer.'});
  const {results} = await env.STATS.prepare('SELECT * FROM gmail_push WHERE install = ? AND account <> ?').bind(install, account).all();
  for (const row of results) await drop(env, row, fetcher);   // Gmail was connected again: the connection before goes
  await run(env, 'INSERT INTO gmail_push (account, install, seen_at) VALUES (?, ?, ?) ON CONFLICT (account) DO UPDATE SET install = excluded.install, seen_at = excluded.seen_at', account, install, at);
  return json(200, {ok: true, on: true});
}

/** POST /api/gmail/push/changes {tenant, account, start, page?} -> Gmail's own list of what arrived in the inbox since `start` (ids and labels, no content); 429 past the day's reads. */
export async function changes(request, env, fetcher = fetch, now = new Date()) {
  if (request.method !== 'POST') return json(405, {ok: false, error: 'Use POST'});
  const install = env.STATS && await installOf(request, env);
  if (!install) return json(401, {ok: false, error: 'unauthorized'});
  if (!pushOn(env, install)) return json(404, {ok: false, off: true});
  const {tenant, account, start, page} = await request.json().catch(() => null) || {};
  if (!STATE.test(tenant || '') || !ACCOUNT.test(account || '') || !HISTORY.test(String(start ?? '')) || (page !== undefined && !/^[\w=.+/-]{1,512}$/.test(page))) return json(400, {ok: false, error: 'Not a Gmail read Jobadabra makes.'});
  const owned = await ownedBy(env, account, tenant, fetcher, now.getTime());
  if (owned === null) return json(502, {ok: false, error: 'Truto did not answer. Try again in a minute.'});
  if (!owned) return json(404, {ok: false, error: 'This Gmail connection is not on this computer.'});
  const day = now.toISOString().slice(0, 10);
  // Counted before the call and never given back: this is a cap on what we may spend at Truto, and a call that failed may be billed too. Past it the app's usual Gmail checks go on.
  const counted = await run(env, `UPDATE gmail_push SET reads = CASE WHEN day = ?3 THEN reads + 1 ELSE 1 END, day = ?3 WHERE account = ?1 AND install = ?2 AND (day IS NOT ?3 OR reads < ${READS_A_DAY})`, account, install, day);
  if (!counted) return json(429, {ok: false, limit: true, error: 'The new-mail reads of today are used up; the usual Gmail checks go on.'});
  const query = new URLSearchParams({integrated_account_id: account, startHistoryId: String(start), historyTypes: 'messageAdded', labelId: 'INBOX', ...(page ? {next_cursor: page} : {})});
  const truto = await askTruto(env, `/proxy/history?${query}`, undefined, fetcher, 'GET');
  return truto.status === 'no answer' ? json(502, {ok: false, error: 'Truto did not answer. Try again in a minute.'}) : json(truto.status, truto.data);
}

// --- The setup at Truto, and its upkeep ------------------------------------------------------------------------------------------------------------------
const step = (env, name) => first(env, 'SELECT value, at FROM gmail_push_setup WHERE name = ?', name);
const why = truto => `${truto.status}`.slice(0, 20);   // a status only: Truto's words could name a mailbox

/** Step 1, the owner's press: the Emails model in our environment. A second press changes nothing at Truto (it answers with the one there is). -> {ok, why} */
export async function setUp(env, fetcher = fetch, now = new Date()) {
  if (!env.TRUTO_API_TOKEN || !env.NOTIFY_SECRET) return {ok: false, why: 'a Worker secret is missing'};
  if (await step(env, 'model')) return {ok: true};
  const truto = await askTruto(env, '/environment-unified-model', {environment_id: ENVIRONMENT, unified_model_id: MODEL}, fetcher);
  if (!truto.ok) return {ok: false, why: `Truto answered ${why(truto)}`};
  await run(env, "INSERT OR IGNORE INTO gmail_push_setup (name, value, at) VALUES ('model', ?, ?)", String(truto.data.id || ''), now.toISOString());
  return {ok: true};
}

/** Step 2, by itself 5 minutes after step 1: the one webhook. Its secret is shown once, so a webhook whose secret could not be kept is deleted again. */
async function makeWebhook(env, fetcher, now) {
  const at = now.toISOString();
  // One at a time: a try that never ended (no secret after an hour) gives way.
  if (!await run(env, `INSERT INTO gmail_push_setup (name, at) VALUES ('webhook', ?1) ON CONFLICT (name) DO UPDATE SET at = ?1 WHERE secret IS NULL AND at < ?2`, at, new Date(now - RETRY_MS).toISOString())) return false;
  const truto = await askTruto(env, '/webhook', {target_url: `https://${MAIN_HOST}${EVENTS}`, is_active: true, event_types: ['record:updated']}, fetcher);
  if (!truto.ok || !truto.data.secret) { console.error(`gmail push: webhook not made (${why(truto)})`); return false; }
  try {
    await run(env, "UPDATE gmail_push_setup SET value = ?, secret = ? WHERE name = 'webhook'", String(truto.data.id || ''), await seal(env, truto.data.secret));
    return true;
  } catch (error) {
    await askTruto(env, `/webhook/${encodeURIComponent(truto.data.id)}`, undefined, fetcher, 'DELETE');
    throw error;
  }
}

/** Steps 3 and 4 for one mailbox, and the same watch again every day. A connection Truto no longer has is forgotten. */
async function keepWatched(env, row, fetcher, now) {
  const at = now.toISOString();
  if (!row.prepared_at) {
    const truto = await askTruto(env, '/integrated-account/run-post-install-actions', {id: row.account}, fetcher);
    if (truto.status === 404) return drop(env, row, fetcher);
    return run(env, 'UPDATE gmail_push SET prepared_at = ?, tried_at = ?, failed = ? WHERE account = ?', truto.ok ? at : null, at, truto.ok ? null : `setup ${why(truto)}`, row.account);
  }
  // `at` is from before the call: the watch's first push can arrive before Truto's answer, and it must count as this watch's.
  await run(env, 'UPDATE gmail_push SET tried_at = ? WHERE account = ?', at, row.account);
  const truto = await askTruto(env, `/proxy/watch?integrated_account_id=${row.account}`, {topicName: TOPIC, labelIds: ['INBOX'], labelFilterBehavior: 'INCLUDE'}, fetcher);
  if (truto.status === 404) return drop(env, row, fetcher);
  if (!truto.ok) return run(env, 'UPDATE gmail_push SET failed = ? WHERE account = ?', `watch ${why(truto)}`, row.account);
  const history = String(truto.data.historyId ?? truto.data.result?.historyId ?? '');
  await run(env, 'UPDATE gmail_push SET watched_at = ?, failed = NULL WHERE account = ?', at, row.account);
  if (HISTORY.test(history)) await run(env, `UPDATE gmail_push SET history = ?2 WHERE account = ?1 AND history = ''`, row.account, history);   // where the app starts from
}

/** Every 5 minutes: the webhook once, each mailbox's watch once a day, mailboxes whose app is gone given up, and the owner told when pushes stop or work again. */
export async function tick(env, {fetcher = fetch, now = new Date(), tell = alertOwner} = {}) {
  if (!['owner', 'on'].includes(env.GMAIL_PUSH) || !env.TRUTO_API_TOKEN || !env.STATS) return {off: true};
  const model = await step(env, 'model');
  if (!model) return {waiting: 'set up'};
  const hook = await first(env, "SELECT secret FROM gmail_push_setup WHERE name = 'webhook'");
  if (!hook?.secret) {
    if (now - Date.parse(model.at) < MODEL_WAIT_MS || !await makeWebhook(env, fetcher, now)) return {waiting: 'webhook'};
  }
  const {results} = await env.STATS.prepare('SELECT * FROM gmail_push ORDER BY COALESCE(tried_at, \'\') LIMIT 1000').all();
  const allowed = results.filter(row => pushOn(env, row.install)), ago = (time, ms) => !time || now - Date.parse(time) >= ms;
  let called = 0;
  for (const row of allowed) {
    if (called >= A_TICK) break;
    if (now - Date.parse(row.seen_at) > UNSEEN_MS) { called++; await drop(env, row, fetcher); continue; }
    const due = row.failed ? ago(row.tried_at, RETRY_MS) : !row.prepared_at || (!row.watched_at ? ago(row.prepared_at, READY_WAIT_MS) : ago(row.watched_at, RENEW_MS));
    if (due) { called++; await keepWatched(env, row, fetcher, now); }
  }
  return {called, broken: await tellBroken(env, tell, now)};
}

/** One alert when the first mailbox stops getting pushes, one when all work again. Numbers only. */
async function tellBroken(env, tell, now) {
  const rows = (await env.STATS.prepare('SELECT install, watched_at, pushed_at, failed FROM gmail_push').all()).results.filter(row => pushOn(env, row.install));
  const silent = rows.filter(row => quiet(row, now)).length, failed = rows.filter(row => row.failed).length, broken = rows.filter(row => row.failed || quiet(row, now)).length;
  const last = (await step(env, 'alert'))?.value || 'ok', state = broken ? 'broken' : 'ok';
  if (state === last || (state === 'ok' && rows.some(row => !row.watched_at))) return broken;
  const text = broken ? `📭 New-mail pushes stopped for ${broken} of ${rows.length} mailboxes (${silent} silent after a renewal, ${failed} not renewed). Their apps use the usual Gmail checks meanwhile.`
    : rows.length ? `📬 New-mail pushes work again for all ${rows.length} mailboxes.` : '📬 The mailboxes whose new-mail pushes had stopped are disconnected; none is waiting now.';
  const done = await tell(env, 'gmail-push', {text, link: '/admin/operations/gmail-push', state, level: broken ? 'problem' : 'ok'});
  if (done.sent || done.via === 'switchboard') await run(env, "INSERT INTO gmail_push_setup (name, value, at) VALUES ('alert', ?1, ?2) ON CONFLICT (name) DO UPDATE SET value = ?1, at = ?2", state, now.toISOString());
  return broken;
}
