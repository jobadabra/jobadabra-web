// "I have Pro" on another computer (Pro spec PR 5, owner 16 Oct 2026): the person gives the e-mail of their Pro account, we mail a 6-digit code (10 minutes, 5 tries, bound to the asking install,
// rate-limited per address by shared/mail.js), and the code adds that install to pro_devices (max 3; a 4th asks which device to remove). It moves Pro only, never data (export/import does that).
// The same code also joins an address another install already uses (joinStart, joinVerify: Settings → Notifications), open whatever PRO_PLAN says. Guard: test/unit/api/account-join.test.js.
// The answer to "start" is the same whether or not the address has Pro, so it cannot be used to look addresses up. Hidden (404) while PRO_PLAN is off. Guard: test/unit/api/pro-signin.test.js.
import {NOTIFICATION_LANGUAGES} from '../shared/notification-language.js';
import {authorize, digestOf, equal} from '../shared/guard.js';
import {addrOf, clean, send, validAddress} from '../shared/mail.js';
import {DEVICES_PER_ACCOUNT, accountOf, link, planOn} from '../shared/pro.js';
import {remember} from '../shared/address-history.js';
import {installHit} from '../shared/install-caps.js';
import {dropInstall, forgetNames, keepNames, markRemoved, otherInstalls} from '../shared/install-names.js';

export const CODE_MINUTES = 10, MAX_TRIES = 5;
const parseKey = key => { const [tag, install, token] = String(key || '').split('.'); return tag === 'JPF1' && install && token ? {install, token} : null; };
const json = (status, body) => Response.json(body, {status});
const codeHash = async (env, hash, code) => digestOf(`${env.STATS_SALT || env.STATS_KEY || 'dev'}:${hash}:${code}`);
const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');

async function who(request, env, join = false) {
  if (!(join || planOn(env)) || !env.STATS) return {response: new Response('Not found', {status: 404})};
  const given = parseKey(request.headers.get('x-api-key'));
  const access = given && await authorize(env, given.install, given.token, 'ai');
  if (!access?.ok) return {response: json(401, {ok: false, error: 'unauthorized'})};
  const body = await request.json().catch(() => ({}));
  return {install: given.install, body};
}
const proAccount = (env, hash) => env.STATS.prepare("SELECT * FROM pro_accounts WHERE email_hash = ? AND plan = 'pro' AND status = 'active'").bind(hash).first();

// Any account of the address: a join is about its mail, so the plan does not matter.
const heldAccount = (env, hash) => env.STATS.prepare('SELECT * FROM pro_accounts WHERE email_hash = ?').bind(hash).first();

const dayBefore = now => new Date(now.getTime() - 24 * 3600000).toISOString();

// A code mailed for a restore is held by another name than a join's, so neither opens the other: the mail said what its code gives away.
const holderOf = (install, restore) => (restore ? `restore:${install}` : install);

// Mails a fresh code bound to the asking install and keeps its digest; a refused mail leaves the older code the live one. -> send()'s answer, or {ok: false, reason: 'locked'}.
// Why (Gitar on #716): the wrong tries belong to the address for a day, not to one code: with a fresh count per code, whoever can ask for codes gets 5 more guesses with each. A locked address is mailed no code it could not use.
async function mailCode(env, {email, hash, install, locale, restore = false}, now) {
  const last = await env.STATS.prepare('SELECT tries FROM pro_codes WHERE email_hash = ? AND created_at > ?').bind(hash, dayBefore(now)).first(), tries = last?.tries || 0;
  if (tries >= MAX_TRIES) return {ok: false, reason: 'locked'};
  const code = newCode(), sent = await send(env, restore ? 'restore-code' : 'account-code', email, {code}, {now, locale});
  if (sent.ok) {
    await env.STATS.prepare('INSERT OR REPLACE INTO pro_codes (email_hash, code_hash, install, expires_at, tries, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(hash, await codeHash(env, hash, code), holderOf(install, restore), new Date(now.getTime() + CODE_MINUTES * 60000).toISOString(), tries, now.toISOString()).run();
  }
  return sent;
}

// POST /api/pro/signin/start {email} -> {ok: true, minutes} always (a code is mailed only when the address has an active Pro account).
export async function start(request, env, now = new Date()) {
  if (request.method !== 'POST') return json(405, {ok: false});
  const asked = await who(request, env);
  if (asked.response) return asked.response;
  // Why (7 Nov 2026, approved notification-language contract): use only validated delivery context; requesting a code never changes the target account's preference.
  if (asked.body.language !== undefined && !NOTIFICATION_LANGUAGES.includes(asked.body.language)) return json(400, {ok: false, error: 'unsupported_language'});
  const email = clean(asked.body.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(400, {ok: false, error: 'Enter the email address you bought Pro with.'});
  const hash = await addrOf(email), account = await proAccount(env, hash);
  if (account) await mailCode(env, {email, hash, install: asked.install, locale: asked.body.language}, now);
  return json(200, {ok: true, minutes: CODE_MINUTES});
}

// POST /api/account/email/join {email}: the code for an address another install already uses (PUT /api/account/email answered 'taken', so nothing new is told here).
// Why (13 Dec 2026, owner): one address is one account, and his new install was refused his own address because an older install of his held it, with no way on: the Pro sign-in is hidden while paying is off.
// -> {ok, minutes} or {ok: false, error: 'wait' (too many today, to this address or from this install) | 'locked' (too many wrong codes today) | 'not_sent'}.
export const JOINS_PER_DAY = 5, JOIN_ADDRESSES_PER_DAY = 3;
export async function joinStart(request, env, now = new Date()) {
  if (request.method !== 'POST') return json(405, {ok: false});
  const asked = await who(request, env, true);
  if (asked.response) return asked.response;
  if (asked.body.language !== undefined && !NOTIFICATION_LANGUAGES.includes(asked.body.language)) return json(400, {ok: false, error: 'unsupported_language'});
  const email = clean(asked.body.email), hash = await addrOf(email);
  if (!await heldAccount(env, hash)) return json(200, {ok: false, error: 'not_sent'});   // nobody holds it any more: the app saves it the normal way
  if (!await mayAsk(env, asked.install, hash, now)) return json(200, {ok: false, error: 'wait'});
  const sent = await codeWithinDay(env, {email, hash, install: asked.install, locale: asked.body.language}, now);
  return json(200, sent.ok ? {ok: true, minutes: CODE_MINUTES} : {ok: false, error: {rate: 'wait', locked: 'locked'}[sent.reason] || 'not_sent'});
}

// May this install ask for a code to this address today? Counts it.
async function mayAsk(env, install, hash, now) {
  const since = dayBefore(now);
  // One install never mails a list of people. Its own table, written before the mail: pro_codes holds one row per address, which the next install to ask takes over (Gitar on #717).
  await env.STATS.prepare('DELETE FROM join_asks WHERE at <= ?').bind(since).run();
  return !!await env.STATS.prepare('INSERT INTO join_asks (install, email_hash, at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM join_asks WHERE install = ?1 AND email_hash != ?2) < ?4 ON CONFLICT (install, email_hash) DO UPDATE SET at = excluded.at RETURNING at')
    .bind(install, hash, now.toISOString(), JOIN_ADDRESSES_PER_DAY).first();
}

// Mails the code unless the address had its JOINS_PER_DAY, both kinds together. -> mailCode's answer, or {ok: false, reason: 'rate'}.
async function codeWithinDay(env, given, now) {
  const {n} = await env.STATS.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE addr = ? AND template IN ('account-code', 'restore-code') AND status = 'sent' AND at >= ?").bind(given.hash, dayBefore(now)).first();
  return n >= JOINS_PER_DAY ? {ok: false, reason: 'rate'} : mailCode(env, given, now);
}

/** The code for a restore (api/hosted-restore.js start). The answer never says whether the address is known, nor that its codes are used up; `wait` is about this install alone. */
export async function restoreStart(request, env, now = new Date()) {
  if (request.method !== 'POST') return json(405, {ok: false});
  const asked = await who(request, env, true);
  if (asked.response) return asked.response;
  if (asked.body.language !== undefined && !NOTIFICATION_LANGUAGES.includes(asked.body.language)) return json(400, {ok: false, error: 'unsupported_language'});
  const email = clean(asked.body.email), hash = await addrOf(email);
  if (!validAddress(email)) return json(400, {ok: false, error: 'bad_address'});
  if (!await mayAsk(env, asked.install, hash, now)) return json(200, {ok: false, error: 'wait'});
  if (await heldAccount(env, hash)) {
    const sent = await codeWithinDay(env, {email, hash, install: asked.install, locale: asked.body.language, restore: true}, now);
    if (!sent.ok) console.error(`restore code not sent: ${sent.reason}`);
  }
  return json(200, {ok: true, minutes: CODE_MINUTES});
}

// The device of a full account that reported longest ago (its health reports; one that never reported counts from when it was added).
// Why (13 Dec 2026): people reinstall, and nobody can tell their old installs apart, so a join asks nothing; a Pro account still asks, because a device there carries its credit.
async function longestUnseen(env, account) {
  return (await env.STATS.prepare(`SELECT d.install AS install FROM pro_devices d LEFT JOIN telemetry t ON t.install = d.install AND t.kind = 'health'
    WHERE d.account = ? GROUP BY d.install ORDER BY COALESCE(MAX(t.at), d.added_at) LIMIT 1`).bind(account).first())?.install;
}

// The account's devices as the window may see them: a short id (a digest, never the raw install id), when it was added and last seen.
async function devicesOf(env, account) {
  const rows = (await env.STATS.prepare('SELECT install, added_at, last_seen FROM pro_devices WHERE account = ? ORDER BY added_at').bind(account).all()).results || [];
  return Promise.all(rows.map(async row => ({id: await digestOf(row.install), added: row.added_at, lastSeen: row.last_seen, install: row.install})));
}

// POST /api/pro/signin/verify {email, code, remove?} -> {ok: true}, or {ok: false, error: 'expired' | 'wrong' | 'locked' | 'devices' | 'other', ...}.
// With 3 devices already, the first answer is 409 {error: 'devices', devices: [{id, added, lastSeen}]} (the code is kept); the same call with remove: <id> replaces that device.
export const verify = (request, env, now = new Date()) => check(request, env, now, false);

// POST /api/account/email/join/verify {email, code, ask?, stop?, profile?, computer?}: the same check for a join; the code read from the inbox also confirms the address.
// `ask: true` (an app that can ask): when the address has other installs the first answer is 409 {error: 'choose', full, installs: [{id, profile, computer, lastSeen}]} and nothing changes; the same call with
// `stop: []` uses both, with `stop: [id, …]` takes those installs off the address. Why (13 Dec 2026, owner): "unsubscribing from the previous email should be secure. The user should prove that he has access": the
// code travels with the choice, so a press alone stops nobody. A full address must stop one; an app that does not ask keeps the old way (longestUnseen). A Pro account keeps `remove`: a computer there carries its credit.
export const joinVerify = (request, env, now = new Date()) => check(request, env, now, true);

/** The same check for a restore's own code: it asks which computer to take off only when the account is full, and never drops one unasked. `granted(account, install)` runs once the install is on the account; its answer joins {ok: true}. */
export const restoreVerify = (request, env, now, granted) => check(request, env, now, true, granted);

async function check(request, env, now, join, restore = null) {
  if (request.method !== 'POST') return json(405, {ok: false});
  const asked = await who(request, env, join);
  if (asked.response) return asked.response;
  const email = clean(asked.body.email), code = String(asked.body.code || '').replace(/\s+/g, '');
  const hash = await addrOf(email), row = await env.STATS.prepare('SELECT * FROM pro_codes WHERE email_hash = ?').bind(hash).first();
  if (!row || row.install !== holderOf(asked.install, !!restore) || Date.parse(row.expires_at) < now.getTime()) return json(400, {ok: false, error: 'expired'});
  // The try is taken before the code is compared, in one statement: guesses sent at the same moment cannot share one. A right code gives it back (a full Pro account sends the same code again with `remove`).
  const taken = await env.STATS.prepare('UPDATE pro_codes SET tries = tries + 1 WHERE email_hash = ? AND tries < ? RETURNING tries').bind(hash, MAX_TRIES).first(), full = !taken;
  await installHit(env, 'signin-tries', asked.install, taken?.tries ?? MAX_TRIES, MAX_TRIES, {now, reached: full});   // 🟠 at 80%, 🔴 when refused: the hourly card (shared/install-caps.js; owner 13 Nov 2026, "Grouped hourly (Recommended)")
  if (full) return json(429, {ok: false, error: 'locked'});
  if (!equal(await codeHash(env, hash, code), row.code_hash)) {
    return json(400, {ok: false, error: 'wrong', left: MAX_TRIES - taken.tries});
  }
  await env.STATS.prepare('UPDATE pro_codes SET tries = tries - 1 WHERE email_hash = ?').bind(hash).run();
  const account = await (join ? heldAccount : proAccount)(env, hash);
  if (!account) return json(400, {ok: false, error: 'expired'});
  const mine = await accountOf(env, asked.install);
  if (mine && mine.id !== account.id && mine.plan === 'pro') return json(409, {ok: false, error: 'other'});   // this computer already belongs to another Pro account
  let stop = [];
  const others = join && (restore || asked.body.ask === true) && account.plan !== 'pro' ? await otherInstalls(env, account.id, asked.install) : [];
  if (others.length && (!restore || others.length >= DEVICES_PER_ACCOUNT)) {
    stop = Array.isArray(asked.body.stop) ? others.filter(other => asked.body.stop.includes(other.id)) : null;
    const noRoom = others.length >= DEVICES_PER_ACCOUNT;
    if (!stop || stop.length !== asked.body.stop.length || (noRoom && !stop.length)) return json(409, {ok: false, error: 'choose', full: noRoom, installs: others.map(({id, profile, computer, lastSeen}) => ({id, profile, computer, lastSeen}))});
  }
  // Why (Gitar on #721): the refusals a person can meet (code, Pro computer, the choice itself) come before this line, so such a join has stopped nobody. The stop makes the room the checks below
  // count, so after it only another install joining in the same moment can still be refused by them.
  for (const other of stop) await dropInstall(env, account.id, other.install);
  if (mine && mine.id !== account.id) await remember(env, mine.id, now, [asked.install]);   // the address it had (shared/address-history.js)
  if (mine && mine.id !== account.id) await env.STATS.prepare('DELETE FROM pro_devices WHERE install = ?').bind(asked.install).run();   // its trial identity gives way to this account
  const devices = await devicesOf(env, account.id);
  if (!devices.some(device => device.install === asked.install) && devices.length >= DEVICES_PER_ACCOUNT) {
    const oldest = join && !restore && account.plan !== 'pro' ? await longestUnseen(env, account.id) : '';
    const gone = devices.find(device => (oldest ? device.install === oldest : device.id === asked.body.remove));
    if (!gone) return json(409, {ok: false, error: 'devices', devices: devices.map(({id, added, lastSeen}) => ({id, added, lastSeen}))});
    await env.STATS.prepare('DELETE FROM pro_devices WHERE account = ? AND install = ?').bind(account.id, gone.install).run();   // nobody chose this one, so its waiting mails still go out
    await forgetNames(env, gone.install);
    await markRemoved(env, account.id, gone.install, now);
  }
  const linked = await link(env, account.id, asked.install, now);
  if (!linked.ok) return json(409, {ok: false, error: 'devices', message: linked.error});
  await env.STATS.prepare('DELETE FROM pro_codes WHERE email_hash = ?').bind(hash).run();
  await keepNames(env, asked.install, asked.body, now);
  if (join) {   // as the confirm link does (api/account-email.js confirm)
    await env.STATS.prepare('UPDATE pro_accounts SET email_confirmed_at = ? WHERE id = ? AND email_confirmed_at IS NULL').bind(now.toISOString(), account.id).run();
    await env.STATS.prepare("DELETE FROM mail_off WHERE addr = ? AND list = 'service' AND reason = 'unconfirmed'").bind(hash).run();
  }
  return json(200, {ok: true, ...await restore?.(account, asked.install)});
}
