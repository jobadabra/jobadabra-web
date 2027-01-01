// Gmail on Always on, through Truto only (owner, 15 Dec 2026: "Yes, ON by default"; "Build it as designed (Recommended)"; plan in the public repo
// docs/superpowers/specs/2026-12-15-always-on-gmail-design.md). The Mac's "Read your Gmail" switch (Settings → Always on, on by default) hands this Worker the Truto tenant
// and account of its own Gmail connection; they are kept sealed (AES-GCM, the per-account key from HOSTED_KEK: shared/hosted-storage.js) as `gmail.json` beside the person's
// hosted state, only while the switch is on: the switch off, Gmail disconnected or Always on off DELETEs it at once (and "Delete everything" wipes it: api/hosted-state.js).
// The cloud run reads mail only through POST /api/hosted/gmail/read with its run token: this Worker opens the seal and hands the read to the app's own relay
// (api/gmail-truto.js read: the same allow-list of reads, the same tenant check, Truto's key never leaves the Worker). Nothing is kept: no mail, no log of mail, no cache.
// So that nothing is read twice, the Mac also hands over the Gmail ids it already handled (ids only, `seen`), which the cloud run may read back (GET, run token: never
// the tenant). What the cloud run decided about each new mail comes back as decisions only (kind, company, role, a ≤120-character summary, an interview time, a lead's
// fields: never a mail's text), each kept sealed as its own object `gmail-decisions/<when>-<gmail id>` until the Mac takes them (GET, then DELETE of the ids it applied):
// one object per decision, so two writers (two cloud runs, a run and the Mac's DELETE) never overwrite each other's list (review on #753). The keys sort by age: past
// DECISIONS_MAX the oldest go, so a Mac that stays off long never lets them grow without end.
// The tenant is the credential: never in a log, an error or an answer. Guard: test/unit/api/hosted-gmail.test.js.
import {read as readSealed, write, keyOf} from '../shared/hosted-storage.js';
import {accountOf} from '../shared/pro.js';
import {hostedOn, installOf, runOf} from '../shared/hosted.js';
import {STATE} from '../shared/oauth-handoff.js';
import {read as relay} from './gmail-truto.js';
import {movedWrite} from '../shared/store/only-copy.js';

export const NAME = 'gmail.json', DECISIONS = 'gmail-decisions/', LEGACY = 'gmail-decisions.json';   // LEGACY: the one-list shape of this PR's first version; removed wherever it is
export const SEEN_MAX = 3000, DECISIONS_MAX = 500;
// A decision no Mac has collected is removed after this many days: the daily sweep and every read drop one a day early, so none is ever kept or handed over past the 30 days /privacy says.
export const DECISION_DAYS = 30;
const stampOf = date => date.toISOString().replace(/[^0-9]/g, '');   // sorts by age
const expired = (key, now) => key.slice(key.lastIndexOf('/') + 1) < stampOf(new Date(now.getTime() - (DECISION_DAYS - 1) * 86400000));
const GMAIL_ID = /^[0-9a-f]{8,32}$/i;   // Gmail's own message ids (16 hex)
const ACCOUNT = /^[A-Za-z0-9-]{8,64}$/;   // api/gmail-truto.js's own shape of a Truto account id
const notFound = () => new Response('Not found', {status: 404});
const deny = () => Response.json({ok: false, error: 'unauthorized'}, {status: 401});

/** PUT /api/hosted/gmail {tenant, account} (install key): keep the sealed connection. DELETE: forget it. -> {ok} | 400/401/404/405. Never answers with the tenant. */
export async function connection(request, env) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return deny();
  const moved = ['PUT', 'DELETE'].includes(request.method) && await movedWrite(request, env, account.id);
  if (moved) return moved;
  if (request.method === 'DELETE') {   // the switch off: the connection and every decision not yet taken go at once
    await forget(env, account.id);
    return Response.json({ok: true});
  }
  if (request.method !== 'PUT') return Response.json({ok: false, error: 'Use PUT or DELETE'}, {status: 405});
  const given = await request.json().catch(() => null);
  if (!given || typeof given !== 'object' || !STATE.test(given.tenant || '') || !ACCOUNT.test(given.account || '')) return Response.json({ok: false, error: 'Not a Gmail connection.'}, {status: 400});
  const seen = (Array.isArray(given.seen) ? given.seen : []).filter(id => GMAIL_ID.test(String(id))).slice(-SEEN_MAX);
  await write(env, account.id, NAME, new TextEncoder().encode(JSON.stringify({tenant: given.tenant, account: given.account, seen})));
  return Response.json({ok: true});
}

const DAMAGED = Symbol('damaged');
/** A sealed JSON object of the account: null when it is not there, DAMAGED when it is there but cannot be opened or is not JSON (a key change, an old format). */
async function sealedJson(env, account, name) {
  let bytes;
  try { bytes = await readSealed(env, account, name); } catch { return DAMAGED; }
  if (!bytes) return null;
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return DAMAGED; }
}
const idOfKey = key => key.slice(key.lastIndexOf('-') + 1);
/** Every key under the account's decisions, oldest first, page by page (R2 lists at most 1000 at a time, in key order). */
async function decisionKeys(env, account) {
  const keys = [];
  let cursor;
  do {
    const page = await env.HOSTED_STATE.list({prefix: keyOf(account, DECISIONS), ...(cursor ? {cursor} : {})});
    keys.push(...page.objects.map(object => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}
/** Once a day (workers/www): every account's decisions past their age are removed, whether or not a Mac or a cloud run ever comes back. -> objects removed. */
export async function sweepDecisions(env, now = new Date()) {
  if (!env.HOSTED_STATE?.list) return 0;
  let cursor, removed = 0;
  do {
    const page = await env.HOSTED_STATE.list({prefix: 'hosted/', ...(cursor ? {cursor} : {})});
    for (const {key} of page.objects) {
      const name = key.slice(key.indexOf('/', 'hosted/'.length) + 1);
      if (name === LEGACY || (name.startsWith(DECISIONS) && expired(key, now))) { await env.HOSTED_STATE.delete(key); removed += 1; }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return removed;
}
/** The connection and every decision not yet taken, gone. Also "Delete everything" (api/hosted-state.js wipe). -> objects removed. */
export async function forget(env, account) {
  const single = [];
  for (const name of [NAME, LEGACY]) if (await env.HOSTED_STATE.head(keyOf(account, name))) single.push(keyOf(account, name));
  const keys = [...single, ...await decisionKeys(env, account)];
  for (const key of keys) await env.HOSTED_STATE.delete(key);
  return keys.length;
}
const RECONNECT = 'The Gmail connection kept for Always on could not be read. Turn "Read your Gmail" off and on in Settings → Always on, or connect Gmail again.';
/** A damaged connection: removed at once, and the answer says how to bring it back (never a 500). */
const damaged = async (env, account) => { await env.HOSTED_STATE.delete(keyOf(account, NAME)); return Response.json({ok: false, reconnect: true, error: RECONNECT}, {status: 409}); };
const text = (value, max) => String(value ?? '').slice(0, max);
/** One decision as kept: only these fields, each cut to its size; null when it names no Gmail id. Never a mail's text. */
export function decisionOf(given) {
  if (!given || typeof given !== 'object' || !GMAIL_ID.test(String(given.id || ''))) return null;
  const lead = given.lead && typeof given.lead === 'object' ? Object.fromEntries(['title', 'company', 'client', 'location', 'work_mode', 'salary', 'contract', 'recruiter_name', 'recruiter_company', 'platform', 'job_url', 'summary']
    .map(key => [key, text(given.lead[key], 200)]).concat([['is_opportunity', given.lead.is_opportunity === true], ['in_house', given.lead.in_house === true]])) : null;
  return {id: String(given.id), from: text(given.from, 200), subject: text(given.subject, 200), date: text(given.date, 40), kind: text(given.kind, 40), relevant: given.relevant === true,
    not_hiring: given.not_hiring === true, company: text(given.company, 120), role: text(given.role, 200), summary: text(given.summary, 120), interview_at: text(given.interview_at, 40),
    interview_zone: text(given.interview_zone, 64), ...(lead ? {lead} : {})};
}

/**
 * GET /api/hosted/gmail/run (run token): {on: true, seen} while the switch is on, else 404 {off: true}. POST (run token) {decisions: [...]}: each kept sealed for the Mac
 * as its own object; then, past DECISIONS_MAX objects, the oldest are removed (the total never grows past it). Only while the run is open.
 */
export async function forRun(request, env, now = new Date()) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  const run = await runOf(env, request.headers.get('authorization'), now);
  if (!run) return deny();
  const kept = await sealedJson(env, run.account, NAME);
  if (kept === DAMAGED) return damaged(env, run.account);
  if (!kept) return Response.json({ok: false, off: true}, {status: 404});
  if (request.method === 'GET') return Response.json({ok: true, on: true, seen: kept.seen || []});
  if (request.method !== 'POST') return Response.json({ok: false, error: 'Use GET or POST'}, {status: 405});
  const given = await request.json().catch(() => null);
  const fresh = (Array.isArray(given?.decisions) ? given.decisions : []).map(decisionOf).filter(Boolean).slice(0, DECISIONS_MAX);
  const stamp = stampOf(now);
  const have = new Set((await decisionKeys(env, run.account)).map(idOfKey));
  for (const decision of fresh.filter(d => !have.has(d.id))) await write(env, run.account, `${DECISIONS}${stamp}-${decision.id}`, new TextEncoder().encode(JSON.stringify(decision)));   // its own object: no list is rewritten
  const all = await decisionKeys(env, run.account);
  for (const key of all.slice(0, Math.max(0, all.length - DECISIONS_MAX))) await env.HOSTED_STATE.delete(key);   // the oldest past the cap
  return Response.json({ok: true, kept: Math.min(all.length, DECISIONS_MAX)});
}

/** GET /api/hosted/gmail/decisions (install key): the decisions not yet taken. DELETE {ids}: the ones the Mac applied are gone. */
export async function decisions(request, env, now = new Date()) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return deny();
  const moved = request.method === 'DELETE' && await movedWrite(request, env, account.id, now);
  if (moved) return moved;
  if (request.method === 'DELETE') {   // only the ids named: a decision a cloud run wrote meanwhile stays
    const ids = new Set(((await request.json().catch(() => null))?.ids || []).map(String).filter(id => GMAIL_ID.test(id)));
    const gone = (await decisionKeys(env, account.id)).filter(key => ids.has(idOfKey(key)));
    for (const key of gone) await env.HOSTED_STATE.delete(key);
    return Response.json({ok: true, removed: gone.length});
  }
  if (request.method !== 'GET') return Response.json({ok: false, error: 'Use GET or DELETE'}, {status: 405});
  const all = [];
  for (const [key, one] of await openDecisions(env, account.id, now)) {
    if (one === DAMAGED) await env.HOSTED_STATE.delete(key);   // one that cannot be read is dropped, never handed over half
    else all.push(one);
  }
  return Response.json({ok: true, decisions: all});
}

/** The decisions not yet taken, oldest first, as [key, decision or DAMAGED]. */
async function openDecisions(env, account, now) {
  const all = [];
  for (const key of (await decisionKeys(env, account)).slice(0, DECISIONS_MAX)) {
    if (expired(key, now)) { await env.HOSTED_STATE.delete(key); continue; }   // past its age before the sweep came: never handed over
    const one = await sealedJson(env, account, key.slice(keyOf(account, '').length));
    if (one) all.push([key, one]);
  }
  return all;
}

/** For the person's phone (api/phone-live.js), reading only: the decisions not yet taken, oldest first; null while Gmail is not read on our servers. */
export async function waiting(env, account, now = new Date()) {
  const on = () => env.HOSTED_STATE.head(keyOf(account, NAME));
  if (!await on()) return null;
  const all = (await openDecisions(env, account, now)).map(([, one]) => one).filter(one => one !== DAMAGED);
  return await on() ? all : null;   // Gmail disconnected while they were read: nothing goes
}

/**
 * POST /api/hosted/gmail/read {path, params} (run token, only while its run is open): one Gmail read for this account's own connection through the app's relay.
 * -> the relay's answer as is; 404 {off: true} when the person's switch is off (nothing kept). `fetcher` reaches Truto (a test passes a fake).
 */
export async function cloudRead(request, env, fetcher = fetch, now = new Date()) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  if (request.method !== 'POST') return Response.json({ok: false, error: 'Use POST'}, {status: 405});
  const run = await runOf(env, request.headers.get('authorization'), now);
  if (!run) return deny();
  const kept = await sealedJson(env, run.account, NAME);
  if (kept === DAMAGED || (kept && (!kept.tenant || !kept.account))) return damaged(env, run.account);
  if (!kept) return Response.json({ok: false, off: true, error: 'Gmail is not read on our servers for this account.'}, {status: 404});
  const {tenant, account} = kept;
  const asked = await request.json().catch(() => ({}));
  const body = JSON.stringify({tenant, account, path: asked?.path, params: asked?.params || {}});
  return relay(new Request('https://relay.internal/api/gmail/read', {method: 'POST', body, headers: {'content-type': 'application/json'}}), env, fetcher, now.getTime());
}
