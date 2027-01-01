// The person's yes before any application data (CV, letters, answers) reaches our servers: stored with the version of the words they read and the time, and taken back when they turn Always on off.
// Owner, 13 Dec 2026 (relayed by the coordinator): "once the user wants to enable Always ON, we inform and ask for their confirmation. If they don't agree/confrim, the always on gets back to disabled state. If they agree. we go forward and we keep their consent".
// Invariants: no stored yes to the current words = no application data is taken (api/ready-scheduled.js asks here); a store that cannot answer counts as no. READY_CLOUD = the feature's switch, off by default: while off the app is told `open: false` and asks nobody.
// Guard: test/unit/api/ready/ready-scheduled.test.js.
import {installOf} from '../shared/hosted.js';
import {invited} from '../shared/ready-invited.js';
import {listed} from '../shared/ready-test.js';
import {erase} from './ready-erase.js';
import {answerCopy, copyRefused, copyState} from './ready-held-copy.js';
import {filledOnce, namedOnly} from './ready-named.js';

/** The version of the words the app shows (desktop/i18n/catalogs/pages/cloud-consent.js). Raise it when what leaves the computer, how long it is kept or who reads it changes: everyone is then asked again. */
export const CONSENT_VERSION = 1;
// The owner's own install (READY_OWNER), only when it is a whole install id: empty or malformed opens nobody. Why (23 Dec 2026, owner: "Only me first (Recommended)"): runs on our servers are tried on the owner's
// real jobs before anyone else is offered them. Everything else is asked of this install as of any: the stored yes, Pro with credit, the run and day limits, the one attempt.
export const isOwnInstall = (env, install) => typeof install === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(install) && install === env.READY_OWNER;
/** Is the switch on for this install for everyone's runs: READY_CLOUD (wrangler.toml), an invited install (shared/ready-invited.js), or a test install named in the secret list (shared/ready-test.js). The owner's own plain night goes by this one, as before. */
export const switchedOn = (env, install) => env.READY_CLOUD === 'on' || invited(env, install) || listed(env, install);
/** Scheduled runs on our servers for THIS install: the switch, or the owner's own install. Asked without an install it is the switch alone. */
export const cloudOn = (env, install) => switchedOn(env, install) || isOwnInstall(env, install);
/** Full automation from the cloud for THIS install: READY_AUTO (default off: a kill switch), an invited install, a test install named in the secret list, or the owner's own. */
export const autoOn = (env, install) => env.READY_AUTO === 'on' || invited(env, install) || listed(env, install) || isOwnInstall(env, install);

const json = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
const rowOf = (env, install) => env.STATS.prepare('SELECT version, agreed_at, withdrawn_at FROM ready_consents WHERE install = ?').bind(install).first();

/** True when this install agreed to the current words and has not taken it back. Never throws: unknown is no. */
export async function agreed(env, install) {
  const row = await rowOf(env, install).catch(() => null);
  return !!row && !row.withdrawn_at && row.version === CONSENT_VERSION;
}

/**
 * `refusedNow(env, install, now)` (api/ready-scheduled.js): why a scheduled run would not be taken now, '' = it would; told in a GET after a yes, so the app never promises a run that is refused when the computer is already off.
 * `auto`: whether Full automation from the cloud is on for this install (autoOn), so a quit never promises a send that is refused. Told only: it opens nothing.
 * GET (what the app needs to ask or not), PUT {version} (Agree), DELETE (take it back: everything of these runs is deleted at once), each with the install's own key.
 */
export async function consent(request, env, now = new Date(), {refusedNow = null} = {}) {
  const install = await installOf(request, env);
  if (!install) return json({ok: false, error: 'unauthorized'}, 401);
  if (request.method === 'DELETE') return json({ok: true, receipt: await withdraw(env, install, now)});
  if (request.method === 'PUT') {
    const given = await request.json().catch(() => null), alone = !!given && given.version === undefined && given.copy !== undefined, no = given?.copy === undefined ? '' : copyRefused(env, install, given);
    const answered = async () => { await answerCopy(env, install, given, now); return json({ok: true, copy: await copyState(env, install)}); };
    if (alone && given.copy === 'no') return answered();   // a no is taken whatever is switched off
    if (!cloudOn(env, install)) return json({ok: false, error: 'not available yet'}, 404);
    if (no) return json({ok: false, error: no}, no === 'bad answer' ? 400 : no === 'closed' ? 404 : 409);   // before anything is stored: a refused answer leaves no half of it
    if (alone) return answered();   // the question about 7 more days alone
    if (given?.version !== CONSENT_VERSION) return json({ok: false, error: 'other words', version: CONSENT_VERSION}, 409);   // an app with older words: its yes was to something else
    await env.STATS.prepare('INSERT INTO ready_consents (install, version, agreed_at) VALUES (?, ?, ?) ON CONFLICT (install) DO UPDATE SET version = excluded.version, agreed_at = excluded.agreed_at, withdrawn_at = NULL')
      .bind(install, CONSENT_VERSION, now.toISOString()).run();
    if (given.copy !== undefined) await answerCopy(env, install, given, now);   // the words they read said the 7 more days too
  } else if (request.method !== 'GET') return json({ok: false, error: 'Use GET, PUT or DELETE'}, 405);
  const row = await rowOf(env, install).catch(() => null);
  const yes = await agreed(env, install), tells = request.method === 'GET' && yes && refusedNow;
  return json({ok: true, open: cloudOn(env, install), version: CONSENT_VERSION, agreed: yes, agreedAt: row && !row.withdrawn_at ? row.agreed_at : null,
    only: namedOnly(env, install), one: isOwnInstall(env, install), auto: autoOn(env, install), copy: await copyState(env, install), ...(isOwnInstall(env, install) ? {filled: await filledOnce(env, install)} : {}), ...(tells ? {refused: await refusedNow(env, install, now)} : {})});
}

/** Takes the yes back first, so nothing new is accepted while the data goes, then deletes. Throws when something could not be deleted: the caller must not say "deleted". */
export async function withdraw(env, install, now = new Date(), keeping) {
  await env.STATS.prepare('UPDATE ready_consents SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE install = ?').bind(now.toISOString(), install).run();
  return erase(env, install, now, keeping);
}

/** Whether a computer of the account agreed after a delete asked at `asked`: what that yes runs on stays. */
export async function agreedAfter(env, account, install, asked) {
  if (!asked) return false;
  const row = await env.STATS.prepare('SELECT 1 AS yes FROM ready_consents WHERE (install = ? OR install IN (SELECT install FROM pro_devices WHERE account = ?)) AND withdrawn_at IS NULL AND agreed_at > ?').bind(install, account, asked.toISOString()).first()
    .catch(error => { if (/no such table: ready_consents\b/i.test(error.message)) return null; throw error; });   // any other fault fails the delete, so nothing is deleted and the key stays
  return !!row;
}

/**
 * "Turn off and delete" of Always on (api/hosted-state.js): the application data of every computer of the account that ever agreed, so the screen's "all of the above is deleted at once" is true.
 * Also one already withdrawn: a deletion that failed half way is finished by the next press. -> {objects, jobs}, or null when no computer of the account ever agreed.
 */
export async function withdrawAccount(env, account, install, now = new Date(), asked = null, {keepTelegram = false} = {}) {
  const found = await env.STATS.prepare('SELECT install, agreed_at, withdrawn_at FROM ready_consents WHERE install = ? OR install IN (SELECT install FROM pro_devices WHERE account = ?)').bind(install, account).all()
    .catch(error => { if (/no such table/i.test(error.message)) return {results: []}; throw error; });   // the migration not applied yet: nobody can have agreed
  if (!found.results.length) return null;
  // A yes given after a delete that was asked earlier stays (`asked`, shared/store/consent.js askedAt), and the answer says `newer`.
  const stays = row => !!asked && !row.withdrawn_at && row.agreed_at > asked.toISOString();
  const sum = {objects: 0, jobs: 0, ...(found.results.some(stays) && {newer: true})};
  for (const row of found.results.filter(row => !stays(row))) { const one = await withdraw(env, row.install, now, {keepTelegram: keepTelegram || !!sum.newer}); sum.objects += one.objects; sum.jobs += one.jobs; }
  return sum;
}
