// Hosted Always on, server side part 1 (spec docs/superpowers/specs/2026-10-16-hosted-always-on.md): the schedule an install sets, the run token a container gets,
// the one result post, and the inbox the app pulls. The cron tick, Queue and container start are the next PR. Guard: test/unit/shared/hosted/hosted-schedule.test.js.
// Switch: env.HOSTED_ALWAYS_ON = off | on (off: every route answers 404). The container holds no long-lived secret: a run token is bound to one run, lives 30 minutes, posts once.
import {PAUSE_AFTER_DAYS} from '../app-core/src/always-on.js';
import {authorize, digestOf, equal, tokenFor} from './guard.js';
import {accountOf, newAccount, link, readAccount} from './pro.js';
import {MIN_FREQ_HOURS, TRIAL_FREQ_HOURS, hoursNow, proNow, scheduleHours} from './pro-now.js';
export {MIN_FREQ_HOURS, TRIAL_FREQ_HOURS};
import {chargeCompute} from './hosted-budget.js';
import {digest} from './hosted-notify.js';
import {wasHere} from './hosted-away.js';
import {claim, forgetOwner, liftDeleted, ownerOf, seen, wasDeleted} from './hosted-owner.js';
import {PHONE_TELEGRAM, drop, keyOf} from './hosted-storage.js';
import {movedWrite} from './store/only-copy.js';
import {recordNews} from './mail-lists.js';
import {scrub} from './telemetry.js';

export const hostedOn = env => env.HOSTED_ALWAYS_ON === 'on';
export const INACTIVE_DAYS = PAUSE_AFTER_DAYS;   // one number with the desktop app's words ("Open Jobadabra at least every N days"), kept in the public repo
export const RUN_TOKEN_MINUTES = 30, INBOX_MAX = 200, INBOX_KEEP = 1000;   // INBOX_MAX: jobs of one run, and of one answer to the app (it asks again for the rest)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MINUTE = 60 * 1000, HOUR = 60 * MINUTE;
const iso = ms => new Date(ms).toISOString();
const slotOf = ms => iso(ms).slice(0, 13);
const parseKey = key => { const [tag, install, token] = String(key || '').split('.'); return tag === 'JPF1' && install && token ? {install, token} : null; };
const notFound = () => new Response('Not found', {status: 404});
const deny = () => Response.json({ok: false, error: 'unauthorized'}, {status: 401});
export const DELETED = 'You deleted your data from our servers. Turn on Always on again to send it.';
export const gone = () => Response.json({ok: false, code: 'deleted', error: DELETED}, {status: 410});

export async function installOf(request, env) {
  const given = parseKey(request.headers.get('x-api-key'));
  const access = given && await authorize(env, given.install, given.token, 'ai');
  return access?.ok ? given.install : null;
}

// A run token: `HR1.<run id>.<hmac>`; good only while its run row is unfinished and unexpired.
export const runToken = async (env, id) => `HR1.${id}.${await tokenFor(id, env, 'hosted-run')}`;
export async function runOf(env, bearer, now = new Date()) {
  const [tag, id, token] = String(bearer || '').replace(/^Bearer /, '').split('.');
  if (tag !== 'HR1' || !id || !token || !equal(token, await tokenFor(id, env, 'hosted-run'))) return null;
  const run = await env.STATS.prepare('SELECT * FROM hosted_runs WHERE id = ?').bind(id).first();
  return run && !run.finished_at && Date.parse(run.expires_at) > now.getTime() ? run : null;
}

// Starts a run for a schedule: the row that dedupes the slot, and the token the container gets. -> {id, token} or null when the slot already has a run (or, with `exclusive`, when a run is open).
// `slot` names a run that is not the schedule's own (the person's Test press: `test-<minute>`); omitted, it is the hour the schedule was due.
// `exclusive`: one run at a time per account, decided by the insert itself (a double press or a tick beside a Test cannot start two; review of hr 4/6, 5 Nov 2026).
export async function startRun(env, schedule, now = new Date(), slot = slotOf(Date.parse(schedule.next_run_at)), exclusive = false) {
  const id = `run_${(await digestOf(`${schedule.account}:${slot}`))}`;
  const values = [id, schedule.account, slot, now.toISOString(), iso(now.getTime() + RUN_TOKEN_MINUTES * MINUTE)];
  const made = await env.STATS.prepare(exclusive
    ? "INSERT OR IGNORE INTO hosted_runs (id, account, slot, started_at, expires_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM hosted_runs WHERE account = ? AND finished_at IS NULL AND expires_at > ?)"
    : 'INSERT OR IGNORE INTO hosted_runs (id, account, slot, started_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(...values, ...(exclusive ? [schedule.account, now.toISOString()] : [])).run();
  if ((made.meta?.changes ?? made.changes) === 0) return null;
  return {id, token: await runToken(env, id)};
}

// PUT /api/hosted/schedule {on, email?, marketing?}  and  GET: the install's schedule. A trial install needs an e-mail to switch on (no address, no hosted).
// The first PUT makes the trial account (plan 'trial') and links the install; the account's own freq is fixed at once a day until Pro.
// Shown as it is by every app version (desktop/lib/hosted-search.js call); the code field is there already (desktop/lib/email-join.js).
export const TAKEN = 'Another install already uses that address. Enter it in Settings → Notifications: we send it a code. Then turn Always on on again.';
export async function schedule(request, env, now = new Date()) {
  if (!hostedOn(env)) return notFound();
  const install = await installOf(request, env);
  if (!install) return deny();
  // Why (1 Jan 2027): a database that did not answer is not "no account": that would say there is no copy, and that "off" was done when nothing was.
  let account;
  try { account = await readAccount(env, install); } catch { return Response.json({ok: false, code: 'later'}, {status: 503}); }
  const moved = account && request.method === 'PUT' && await movedWrite(request, env, account.id, now);
  if (moved) return moved;
  if (account) await seen(env, install, now);
  if (request.method === 'GET') {
    const copy = Boolean(account && await env.HOSTED_STATE?.head?.(keyOf(account.id, 'config.json')));
    const owner = account && await ownerOf(env, account.id);   // `yours` is left out when nobody can say
    const row = account && await env.STATS.prepare('SELECT state, pause_reason, freq_hours, next_run_at, email_channel, last_seen_at FROM hosted_schedules WHERE account = ?').bind(account.id).first();
    const hours = row ? await scheduleHours(env, account.id, now) : 0;   // what applies today; asked_hours is what the person chose
    return Response.json({ok: true, copy, ...(owner && {yours: owner.install === install}), schedule: row ? {...row, freq_hours: hours, asked_hours: row.freq_hours, next_run_at: hours > 0 ? row.next_run_at : null} : null});
  }
  if (request.method !== 'PUT') return Response.json({ok: false, error: 'Use GET or PUT'}, {status: 405});
  let body;
  try { body = await request.json(); } catch { return Response.json({ok: false, error: 'Send JSON'}, {status: 400}); }
  if (!body.on) {   // off: the row stays as 'off' (deleting the data is PR 3's export/delete)
    if (account) {
      await env.STATS.prepare("UPDATE hosted_schedules SET state = 'off', pause_reason = NULL WHERE account = ?").bind(account.id).run();
      await drop(env, account.id, PHONE_TELEGRAM);   // the consent words: the person's Telegram key is deleted when Always on goes off, also when the app could not ask for the rest
    }
    return Response.json({ok: true, state: 'off'});
  }
  // Why (1 Jan 2027): an app's own start sends its hours without the e-mail; only a person switching it on sends that, and only that stores anything again after a delete.
  const turnOn = Boolean(String(body.email || '').trim()) || body.replace === true;
  if (account && !turnOn && await wasDeleted(env, account.id)) return gone();
  if (!account) {
    const email = String(body.email || '').trim().toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) return Response.json({ok: false, error: 'Enter an email address like you@example.com.'}, {status: 400});
    const id = await newAccount(env, email, now);
    if (!id) return Response.json({ok: false, code: 'taken', error: TAKEN}, {status: 409});   // joined with the code we mail to it, never by typing it
    const linked = await link(env, id, install, now);
    if (!linked.ok) return Response.json({ok: false, error: linked.error}, {status: 409});
    account = await accountOf(env, install);
  }
  // Why (owner, 5 Nov 2026): a ticked wizard box is the person's own press and must reach the site (shared/mail-lists.js recordNews); an unticked one takes nothing back. The app's copy of the box can be stale (a stop made through a mail link), so this never lifts a stop.
  if (body.marketing === true) await recordNews(env, account.id, {marketing: true}, now, {lift: false});
  // Why (owner, 13 Dec 2026, asked via AskUserQuestion: "Yes, stop them there too (Recommended)"): "Only when I ask" is 0 hours and means no scheduled search here too; Always on itself stays on. Only a real 0: an app that sends no hours keeps the daily search.
  const onlyAsked = body.freqHours === 0;
  const asked = onlyAsked ? 0 : Math.max(MIN_FREQ_HOURS, Math.min(24, Math.floor(Number(body.freqHours)) || TRIAL_FREQ_HOURS));   // kept as chosen, whatever the plan (shared/pro-now.js)
  const freq = hoursNow(await proNow(env, {plan: account.plan, payment: account.status, install}, now), asked);
  const next = iso(now.getTime() + HOUR);   // first run within the hour of switching on
  if (turnOn) await liftDeleted(env, account.id);
  // Hours are the person's setting, so any of their computers may change them; whose copy it is changes only as shared/hosted-owner.js says.
  const yours = await claim(env, account.id, install, {turnOn, aware: typeof body.replace === 'boolean', replace: body.replace === true}, now);
  const keeper = yours ? install : (await ownerOf(env, account.id))?.install;
  if (!keeper) return gone();   // the other computer's copy was deleted just now
  const was = await env.STATS.prepare('SELECT state FROM hosted_schedules WHERE account = ?').bind(account.id).first();
  await env.STATS.prepare(`INSERT INTO hosted_schedules (account, install, freq_hours, next_run_at, state, last_seen_at, created_at) VALUES (?, ?, ?, ?, 'on', ?, ?)
    ON CONFLICT (account) DO UPDATE SET install = excluded.install, freq_hours = excluded.freq_hours, state = 'on', pause_reason = NULL, last_seen_at = excluded.last_seen_at,
    next_run_at = CASE WHEN hosted_schedules.state = 'on' AND hosted_schedules.freq_hours > 0 THEN hosted_schedules.next_run_at ELSE excluded.next_run_at END`)
    .bind(account.id, keeper, asked, next, now.toISOString(), now.toISOString()).run();
  if (!turnOn && await wasDeleted(env, account.id)) {   // deleted while this was being written
    await env.STATS.prepare('DELETE FROM hosted_schedules WHERE account = ?').bind(account.id).run();
    await forgetOwner(env, account.id);
    return gone();
  }
  // The person turning it on, not the app's own update of the hours: it sends the address only then. A delete asked before this leaves Always on alone (api/hosted-state.js).
  if (body.email || !was || was.state === 'off') {
    await env.STATS.prepare('UPDATE hosted_schedules SET turned_on_at = ? WHERE account = ?').bind(now.toISOString(), account.id).run()
      .catch(error => { if (!/no such column/i.test(error.message)) throw error; });   // the migration not applied yet
  }
  return Response.json({ok: true, ...(!yours && {yours}), state: 'on', freqHours: freq, ...(asked !== freq && {askedHours: asked}), nextRunAt: freq ? next : null});
}

// POST /api/hosted/result (Bearer run token) {status, error?, matches: [{job, title, company, url, fit, line}], computeSeconds?}: the container's one post. The token stops working with it.
// Why (14 Nov 2026, owner, asked via AskUserQuestion: "Yes, both PRs (Recommended)"): a cloud-found job reached the app with title, company and fit only, so its
// drawer said "no saved description" and every fact "Not stated"; the posting the run read now travels with it. Named fields only, each capped; the
// description cap is the engine's own (src/sources/ats.py DESCRIPTION_LIMIT).
const POSTING_MAX = {location: 200, work_mode: 40, posted: 40, salary: 120, contract: 60, seniority: 60, languages: 120, apply_route: 40, source: 80, source_kind: 40, description: 12000};

/** The posting facts of one match the inbox keeps: the named string fields that are not empty, each cut to its cap; anything else is dropped. */
function posting(m) {
  const out = {};
  for (const [k, max] of Object.entries(POSTING_MAX)) if (typeof m[k] === 'string' && m[k].trim()) out[k] = m[k].slice(0, max);
  return out;
}

// A match's score, or null when it has none (not scored yet): never 0 in its place.
// Why (#4375, the owner's screenshot): `Number(m.fit) || 0` kept every unscored match as fit 0, and the Mac's merge showed it as a score of 0.
export const scoreOf = fit => (fit == null || fit === '' || !Number.isFinite(Number(fit)) ? null : Number(fit));

/** Why a failed run failed, as its container said it: one line with run tokens, keys, e-mails, home folders, web addresses and quoted text masked (a job's words can be quoted in an error); null when it said nothing.
 * Why (14 Dec 2026, run_e7866acb): a person's search died on "database is locked" and the row held only "failed". */
export const reasonOf = said => scrub(String(said ?? '').replace(/HR1\.[\w.-]+/g, '<secret>')).replace(/https?:\/\/\S+/g, '<address>')
  .replace(/"[^"]*"|'[^']*'|“[^”]*”/g, '<text>').replace(/\s+/g, ' ').trim().slice(0, 200) || null;

// PUT /api/hosted/result (Bearer run token) {error}: the runner Worker's word when the container could not give its own (api/hosted-consume.js tell). It is kept on the open run and ends nothing.
async function ended(request, env, now) {
  const run = await runOf(env, request.headers.get('authorization'), now);
  if (!run) return deny();
  const body = await request.json().catch(() => ({}));
  await env.STATS.prepare('UPDATE hosted_runs SET error = ? WHERE id = ? AND finished_at IS NULL').bind(reasonOf(body?.error), run.id).run()
    .catch(error => console.error(`hosted run ${run.id}: its reason was not kept: ${error.message}`));
  return Response.json({ok: true});
}

export async function result(request, env, now = new Date()) {
  if (!hostedOn(env)) return notFound();
  if (request.method === 'PUT') return ended(request, env, now);
  if (request.method !== 'POST') return Response.json({ok: false, error: 'Use POST'}, {status: 405});
  const run = await runOf(env, request.headers.get('authorization'), now);
  if (!run) return deny();
  let body;
  try { body = await request.json(); } catch { return Response.json({ok: false, error: 'Send JSON'}, {status: 400}); }
  const failed = body.status === 'failed';
  // A failed run's jobs are kept too: a search stopped at its limit found real ones and counts them as seen (1 Jan 2027).
  const matches = !Array.isArray(body.matches) ? [] : body.matches.slice(0, INBOX_MAX).filter(m => m && m.job && m.title);
  // The run closes first (finished_at is the one-post latch): a second post finds no open run.
  const closed = await env.STATS.prepare("UPDATE hosted_runs SET finished_at = ?, status = ?, new_count = ? WHERE id = ? AND finished_at IS NULL")
    .bind(now.toISOString(), failed ? 'failed' : 'ok', matches.length, run.id).run();
  if ((closed.meta?.changes ?? closed.changes) === 0) return deny();
  // Its own write: a site whose migration did not run yet loses the reason, never the run's end.
  // A run that ended well drops the note a lost connection left on it.
  if (failed || run.error) await env.STATS.prepare('UPDATE hosted_runs SET error = ? WHERE id = ?').bind(failed ? reasonOf(body.error) || run.error || 'The search ended as failed without saying why' : null, run.id).run()
    .catch(error => console.error(`hosted run ${run.id}: its reason was not kept: ${error.message}`));
  const added = [];   // not in the inbox before: a search whose state was not saved finds the same jobs again, and they are mailed once
  for (const m of matches) {
    const payload = JSON.stringify({title: String(m.title).slice(0, 200), company: String(m.company || '').slice(0, 120), url: String(m.url || '').slice(0, 500), fit: scoreOf(m.fit), line: String(m.line || '').slice(0, 300), ...posting(m)});
    const kept = await env.STATS.prepare('INSERT OR IGNORE INTO hosted_inbox (account, run, job, payload, at) VALUES (?, ?, ?, ?, ?)').bind(run.account, run.id, String(m.job).slice(0, 120), payload, now.toISOString()).run();
    if ((kept.meta?.changes ?? kept.changes) > 0) added.push(m);
  }
  if (added.length !== matches.length) await env.STATS.prepare('UPDATE hosted_runs SET new_count = ? WHERE id = ?').bind(added.length, run.id).run()
    .catch(error => console.error(`hosted run ${run.id}: its new count was not corrected: ${error.message}`));   // the run is closed: the digest still goes
  if (!failed) await chargeCompute(env, run, now);   // the run's compute comes out of the trial budget (a run that failed before the crawl costs the person nothing)
  // The inbox keeps INBOX_KEEP per account: first what came since the app was last here (the rest it has already), then the best scores; a job not scored yet counts as a middling one.
  // Why (23 Dec 2026): it kept the newest 200, and a daily search brings about 23, so after some 9 days away the older jobs were gone, good ones too.
  await env.STATS.prepare(`DELETE FROM hosted_inbox WHERE account = ?1 AND id NOT IN (SELECT id FROM hosted_inbox WHERE account = ?1
    ORDER BY at > COALESCE((SELECT last_seen_at FROM hosted_schedules WHERE account = ?1), '') DESC, COALESCE(json_extract(payload, '$.fit'), 50) DESC, id DESC LIMIT ?2)`).bind(run.account, INBOX_KEEP).run();
  // A test run (slot test-…) leaves the schedule's own time alone: pressing Test never moves tomorrow's run.
  if (!String(run.slot).startsWith('test-')) {
    const next = iso(now.getTime() + await scheduleHours(env, run.account, now) * HOUR);
    await env.STATS.prepare("UPDATE hosted_schedules SET next_run_at = ? WHERE account = ? AND state = 'on'").bind(next, run.account).run();
  }
  const mailed = await digest(env, run.account, added, now);   // one digest e-mail per run with new matches (shared/hosted-notify.js)
  return Response.json({ok: true, stored: added.length, mailed: mailed.sent});
}

// GET /api/hosted/inbox?after=<id> (install key): the matches that arrived while the app was closed. Also counts as app contact (resets the pause clock, INACTIVE_DAYS and resumes a pause that clock caused).
export async function inbox(request, env, now = new Date()) {
  if (!hostedOn(env)) return notFound();
  const install = await installOf(request, env);
  if (!install) return deny();
  // "Nothing new" only when that is known: the app fetches what was found before it deletes.
  let account;
  try { account = await readAccount(env, install); } catch { return Response.json({ok: false, code: 'later'}, {status: 503}); }
  if (!account) return Response.json({ok: true, matches: []});
  // Opening the app wakes a schedule that absence paused (the pause mail says so); a trial-over or guard pause stays.
  await wasHere(env, account.id, now);
  await seen(env, install, now);
  const after = Math.max(0, Math.floor(Number(new URL(request.url).searchParams.get('after'))) || 0);
  const {results} = await env.STATS.prepare('SELECT id, job, payload, at FROM hosted_inbox WHERE account = ? AND id > ? ORDER BY id LIMIT ?').bind(account.id, after, INBOX_MAX).all();
  return Response.json({ok: true, matches: results.map(r => ({id: r.id, job: r.job, at: r.at, ...JSON.parse(r.payload)}))});
}
