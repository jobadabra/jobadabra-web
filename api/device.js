// Signing a device in to its account with a mailed code, and the list of signed-in devices (ONE-DATABASE contract, 1 Jan 2027).
// POST /api/device/start {email, language?} -> {ok, minutes, ask}; POST /api/device/verify {email, code, ask, kind: 'mac'|'iphone', name} -> {ok, token, device, account (opaque, stays when the address changes)};
// GET /api/device -> {ok, devices}, without a token 401 {offered}; DELETE /api/device {id} -> {ok}. DEVICE_SIGNIN = "off" (no such routes) or "owner" (the owner's account only).
// A device that signed in is told to the account's proven address (`new-device` mail), with no link that signs anything out.
// Design: the code goes only to the account's proven address, never one a recent change brought (shared/address-history.js). A code opens the data, never the vault.
// Invariants: "start" and a wrong code answer the same for any address (one that may not sign in gets a row no code matches), so nobody learns who has an account; `ask` ties the code to who asked, so nobody else can use up its tries; per address 5 codes and 5 wrong tries a day
// (shared/address-codes.js), and HOURLY per address and per network; a database that does not answer is "later", never "signed out". Guard: test/unit/api/device.test.js.
import {issue, redeem, CODE_MINUTES} from '../shared/address-codes.js';
import {provenAddress} from '../shared/address-history.js';
import {proofOf} from '../shared/install-proof.js';
import {readAccount} from '../shared/pro.js';
import {deviceOf, secretHash} from '../shared/device-token.js';
import {digestOf} from '../shared/guard.js';
import {addrOf, clean, send, validAddress} from '../shared/mail.js';
import {zoneOf} from '../shared/daily-mail.js';
import {mayUseStore} from '../shared/store/gate.js';

export const HOURLY = {startAddress: 3, startNetwork: 10, verifyNetwork: 20}, DEVICES_MAX = 10;
const KINDS = ['mac', 'windows', 'linux', 'iphone'];
const json = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const no = (status, error) => json(status, {ok: false, error});
const hex = bytes => [...crypto.getRandomValues(new Uint8Array(bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');

/** Counts one ask of `key` this hour in one statement. -> false when the hour's share is used up. */
async function within(env, key, most, now) {
  const hour = now.toISOString().slice(0, 13);
  await env.STATS.prepare('DELETE FROM device_asks WHERE hour < ?').bind(hour).run();
  return !!await env.STATS.prepare('INSERT INTO device_asks (key, hour, n) VALUES (?, ?, 1) ON CONFLICT (key, hour) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n').bind(key, hour, most).first();
}
const network = async (request, env) => digestOf(`${env.STATS_SALT || 'dev'}:${request.headers.get('cf-connecting-ip') || ''}`);

// DEVICE_SIGNIN "owner": the owner, and with STORE "list" the accounts listed (shared/store/gate.js). The owner's sign-in does not depend on STORE.
const signsIn = (env, account) => !!account && (account === env.STORE_OWNER_ACCOUNT || mayUseStore(env, account));

/** The account that may get a code at `email`: -> {account, addr, email} or null. */
async function holder(env, email, now) {
  const account = await env.STATS.prepare('SELECT * FROM pro_accounts WHERE email_hash = ?').bind(await addrOf(email)).first();
  if (!account || (env.DEVICE_SIGNIN === 'owner' && !signsIn(env, account.id))) return null;
  const to = await provenAddress(env, account, now);
  return !to.none && to.addr === await addrOf(email) ? {account, ...to} : null;
}

/**
 * Drops sign-in code rows bound to no account once their day is over and their code has run out, so no address someone merely typed stays with us.
 * Never sooner: until then the row's count and answer are what make such an address look like the real one.
 */
const forget = (env, now) => env.STATS.prepare("DELETE FROM address_codes WHERE purpose = 'device' AND bound = '' AND day < ? AND expires_at < ?")
  .bind(now.toISOString().slice(0, 10), now.toISOString()).run();

async function start(request, env, body, now, ctx) {
  const email = clean(body.email);
  if (!validAddress(email)) return no(400, 'bad_address');
  if (!await within(env, `n:${await network(request, env)}`, HOURLY.startNetwork, now) || !await within(env, `a:${await addrOf(email)}`, HOURLY.startAddress, now)) return no(429, 'wait');
  const ask = hex(16);
  // Why (#945): looked up and mailed after the answer, so the time it takes tells nobody whether the address has an account.
  const mail = (async () => {
    await forget(env, now).catch(error => console.error(`old code rows not removed: ${error.message}`));
    const found = await holder(env, email, now);
    if (!found) { await issue(env, {addr: await addrOf(email), purpose: 'device', install: ask, silent: true}, now); return; }
    const sent = await issue(env, {addr: found.addr, email: found.email, purpose: 'device', install: ask, bound: found.account.id, template: 'account-code', locale: body.language}, now);
    if (!sent.ok) console.error(`device code not sent: ${sent.reason}`);
  })().catch(error => console.error(`device code not sent: ${error.message}`));
  if (ctx?.waitUntil) ctx.waitUntil(mail); else await mail;
  return json(200, {ok: true, minutes: CODE_MINUTES, ask});
}

/** Tells the account's proven address that a device signed in. The time zone is the one the account's computers last reported (daily_lists), else UTC. Never throws. */
async function tell(env, found, device, now) {
  try {
    const held = await env.STATS.prepare('SELECT l.tz FROM daily_lists l JOIN pro_devices d ON d.install = l.install WHERE d.account = ? ORDER BY l.at DESC LIMIT 1').bind(found.account.id).first().catch(() => null);
    const sent = await send(env, 'new-device', found.email, {...device, at: now.toISOString(), timeZone: zoneOf(held?.tz)}, {now});
    if (!sent.ok) console.error(`new device mail not sent: ${sent.reason}`);
  } catch (error) { console.error(`new device mail not sent: ${error.message}`); }
}

async function verify(request, env, body, now, ctx) {
  if (!await within(env, `v:${await network(request, env)}`, HOURLY.verifyNetwork, now)) return no(429, 'wait');
  const email = clean(body.email), name = String(body.name || '').replace(/[\p{Cc}]/gu, '').trim().slice(0, 60);
  if (!validAddress(email) || !KINDS.includes(body.kind) || !name || !/^[0-9a-f]{32}$/.test(body.ask || '')) return no(400, 'bad body');
  const found = await holder(env, email, now);
  const said = await redeem(env, {addr: found?.addr || await addrOf(email), purpose: 'device', install: body.ask, bound: found?.account.id || '', code: body.code}, now);
  if (said !== 'ok' || !found) return no(said === 'locked' ? 429 : 400, said === 'ok' ? 'expired' : said);
  const id = `dev_${hex(16)}`, secret = hex(32);
  // The most is counted in the insert itself, so two signing in at once cannot pass it. Told only after the code: a stranger learns nothing about the account.
  const made = await env.STATS.prepare('INSERT INTO devices (id, account, hash, kind, name, created_at, seen_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM devices WHERE account = ?) < ?')
    .bind(id, found.account.id, await secretHash(secret), body.kind, name, now.toISOString(), now.toISOString(), found.account.id, DEVICES_MAX).run();
  if (made.meta?.changes) {
    // Only here: a device row is made once per redeemed code, so one device is told of once. The sign-in neither waits for the mail nor fails with it.
    const mail = tell(env, found, {name, kind: body.kind}, now);
    if (ctx?.waitUntil) ctx.waitUntil(mail); else await mail;
    return json(200, {ok: true, token: `DT1.${id}.${secret}`, device: id, account: found.account.id});
  }
  // Told only after the right code: which devices hold the places.
  const held = (await env.STATS.prepare('SELECT name, seen_at AS seen FROM devices WHERE account = ? ORDER BY seen_at DESC').bind(found.account.id).all()).results || [];
  return json(409, {ok: false, error: 'devices', devices: held.map(row => ({name: row.name, seen: row.seen}))});
}

/** Whether the app shows sign-in to whoever asks without a token: everyone once it is on; while only the owner may, a computer that proves its install (x-api-key, x-device-secret) of that account. */
async function offered(request, env) {
  if (env.DEVICE_SIGNIN !== 'owner') return true;
  const {install, state} = await proofOf(request, env);
  if (state === 'unknown') throw new Error('the proof could not be checked');   // "later", never "not offered"
  return state === 'proven' && signsIn(env, (await readAccount(env, install))?.id);
}

async function devices(request, env, body, now) {
  const me = await deviceOf(request, env, now);
  if (me.state === 'unknown') return no(503, 'later');
  if (me.state === 'out') {
    if (request.method !== 'GET') return no(401, 'signed out');
    try { return json(401, {ok: false, error: 'signed out', offered: await offered(request, env)}); } catch (error) {
      console.error(`sign-in offer not answered: ${error.message}`);
      return no(503, 'later');
    }
  }
  if (request.method === 'DELETE') {
    const gone = await env.STATS.prepare('DELETE FROM devices WHERE id = ? AND account = ?').bind(String(body.id || ''), me.account).run();
    return gone.meta?.changes ? json(200, {ok: true}) : no(404, 'gone');
  }
  const rows = (await env.STATS.prepare('SELECT id, kind, name, created_at, seen_at FROM devices WHERE account = ? ORDER BY created_at').bind(me.account).all()).results || [];
  return json(200, {ok: true, devices: rows.map(row => ({id: row.id, kind: row.kind, name: row.name, added: row.created_at, seen: row.seen_at, this: row.id === me.device}))});
}

const ROUTES = {'/api/device/start': {POST: start}, '/api/device/verify': {POST: verify}, '/api/device': {GET: devices, DELETE: devices}};

export async function device(request, env, now = new Date(), ctx) {
  if (env.DEVICE_SIGNIN !== 'owner' || !env.STATS) return new Response('Not found', {status: 404});
  const run = ROUTES[new URL(request.url).pathname]?.[request.method];
  if (!run) return no(405, 'method');
  const body = request.method === 'GET' ? {} : await request.json().catch(() => ({})) || {};
  try { return await run(request, env, body, now, ctx); } catch (error) { console.error(`device not answered: ${error.message}`); return no(503, 'later'); }
}
