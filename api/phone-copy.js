// The iPhone app's three lists (Focus, Jobs, Applying): the computer locks a copy of them and leaves it here for the phones its person allowed. This server passes on what it cannot open.
// Beside the copy, an allowed phone may read what Always on itself found (api/phone-live.js).
// Owner, 24 Dec 2026: "Locked copy (Recommended)", then "i approve" to the design. PHONE_COPY = the switch: off, owner or on. The steps, the limits and what deletes what: docs/superpowers/specs/2026-12-24-phone-copy-design.md.
// Invariants: no key that opens the copy ever comes here; a phone nobody allowed gets nothing but its own request; one copy per computer, replaced each time; every way of deleting also works while the switch is off, and may be asked again;
//   the computer's calls take only the computer that registered its secret (the key alone opens none of them), whatever PROOF_GATE says; deleting needs the key alone, so nobody is ever kept from it;
//   no body, secret, model or key in a log or an error. Guard: test/unit/api/phone-copy.test.js.
import {equal} from '../shared/guard.js';
import {installOf} from '../shared/hosted.js';
import {mustProve} from '../shared/proof-gate.js';
import {live} from './phone-live.js';
import {isOwnInstall} from './ready-consent.js';

export const WORDS_VERSION = 1, MAX_PHONES = 3;   // WORDS_VERSION: of the question the person said yes to on the computer (the app keeps the same number)
const MINUTE = 60_000, DAY = 86400_000, LINK_MS = 10 * MINUTE, COPY_DAYS = 30, PRESS_DAYS = 14, UNSEEN_DAYS = 90, SEEN_MS = 5 * MINUTE;
const MAX_COPY = 1_500_000, MAX_PRESSES = 500, MAX_BODY = MAX_COPY + 20_000, SMALL = 8_000;
const SECRET = /^[\w-]{43}$/, ID = /^[\w-]{22}$/, NAME = /^[\w-]{8,64}$/, LOCKED = /^[\w+/=-]+$/;
/** Is it on for this computer? "owner": for the owner's own install only (READY_OWNER, a secret), to try it before everybody gets it. */
export const copyOn = (env, install) => env.PHONE_COPY === 'on' || (env.PHONE_COPY === 'owner' && isOwnInstall(env, install));
const open = env => ['on', 'owner'].includes(env.PHONE_COPY);   // a phone's first call names no install yet: its link does, and only a computer it is on for can make one

const json = (data, status = 200) => Response.json(data, {status, headers: {'cache-control': 'no-store'}});
const no = (error, status) => json({ok: false, error}, status);
const random = bytes => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
const before = (now, ms) => new Date(now.getTime() - ms).toISOString(), after = (now, ms) => before(now, -ms);
const locked = (text, max) => typeof text === 'string' && text.length > 0 && text.length <= max && LOCKED.test(text);
const run = async (env, sql, ...args) => (await env.STATS.prepare(sql).bind(...args).run()).meta?.changes || 0;
const all = async (env, sql, ...args) => (await env.STATS.prepare(sql).bind(...args).all()).results;
const first = (env, sql, ...args) => env.STATS.prepare(sql).bind(...args).first();

/** The request's JSON, or null: too long, or not JSON. The parser's own error quotes the text, so it is dropped here. */
async function given(request, max = SMALL) {
  if (Number(request.headers.get('content-length')) > max) return null;
  const text = await request.text().catch(() => '');
  if (text.length > max) return null;
  try { const body = JSON.parse(text); return body && typeof body === 'object' ? body : null; } catch { return null; }
}

// ---- What deletes it

const prefix = install => `phone/${install}/`;
/** The stored files of one computer; `below`: only copies with a lower number, so a newer one that is arriving is left alone. */
async function dropFiles(env, install, below = Infinity) {
  let cursor;
  do {
    const page = await env.HOSTED_STATE.list({prefix: prefix(install), cursor}), keys = page.objects.map(object => object.key).filter(key => !(parseInt(key.slice(prefix(install).length), 10) >= below));
    if (keys.length) await env.HOSTED_STATE.delete(keys);
    cursor = page.truncated ? page.cursor : '';
  } while (cursor);
}
/** The copy and what waited for the computer. The row goes first, so a copy arriving now finds it cannot stay (putCopy). */
async function dropCopy(env, install) {
  await run(env, 'DELETE FROM phone_copies WHERE install = ?', install);
  await dropFiles(env, install);
}
/** Everything held for this computer's phones, gone now. Throws when something could not be deleted: a second call finishes it, and nobody is told "deleted" too early. */
export async function forgetPhones(env, install) {
  for (const table of ['phone_links', 'phones', 'phone_presses', 'phone_yes']) await run(env, `DELETE FROM ${table} WHERE install = ?`, install);
  await dropCopy(env, install);
}
/** One phone out. With the last allowed one goes the copy. */
async function disconnect(env, install, id) {
  await run(env, 'DELETE FROM phones WHERE install = ? AND id = ?', install, id);
  await run(env, 'DELETE FROM phone_presses WHERE install = ? AND phone = ?', install, id);
  if (!await first(env, 'SELECT 1 AS x FROM phones WHERE install = ? AND allowed_at IS NOT NULL', install)) await dropCopy(env, install);
}
/** The daily clean-up (workers/www/index.js): what is past its age, and any file no row names. Works while the switch is off. */
export async function sweepPhones(env, now = new Date()) {
  if (!env.STATS || !env.HOSTED_STATE) return;
  await run(env, 'DELETE FROM phone_links WHERE ends_at <= ?', now.toISOString());
  await run(env, 'DELETE FROM phone_presses WHERE at < ?', before(now, PRESS_DAYS * DAY));
  await run(env, 'DELETE FROM phones WHERE allowed_at IS NULL AND ends_at <= ?', now.toISOString());
  for (const {install, id} of await all(env, 'SELECT install, id FROM phones WHERE allowed_at IS NOT NULL AND seen_at < ?', before(now, UNSEEN_DAYS * DAY))) await disconnect(env, install, id);
  for (const {install} of await all(env, 'SELECT install FROM phone_copies WHERE at < ?', before(now, COPY_DAYS * DAY))) await dropCopy(env, install);
  const named = new Set((await all(env, 'SELECT install, name FROM phone_copies')).map(row => prefix(row.install) + row.name));
  let cursor;
  do {   // an hour's grace: a copy is stored just before its row
    const page = await env.HOSTED_STATE.list({prefix: 'phone/', cursor}), lost = page.objects.filter(object => !named.has(object.key) && now.getTime() - new Date(object.uploaded).getTime() > 3600_000).map(object => object.key);
    if (lost.length) await env.HOSTED_STATE.delete(lost);
    cursor = page.truncated ? page.cursor : '';
  } while (cursor);
}

// ---- The computer (its install key)

const allowedCount = '(SELECT COUNT(*) FROM phones WHERE install = ?1 AND allowed_at IS NOT NULL)';

// POST link {agreed}: the secret for the QR code. A new one ends the one before.
async function makeLink(env, install, body, now) {
  if (body?.agreed !== WORDS_VERSION) return no('consent', 403);
  const {n} = await first(env, `SELECT ${allowedCount} AS n`, install);
  if (n >= MAX_PHONES) return no('too_many', 409);
  await run(env, 'INSERT INTO phone_yes (install, version, at) VALUES (?, ?, ?) ON CONFLICT (install) DO UPDATE SET version = excluded.version, at = excluded.at WHERE version != excluded.version', install, WORDS_VERSION, now.toISOString());
  const link = random(32), ends = after(now, LINK_MS);
  await run(env, 'INSERT INTO phone_links (install, link, ends_at) VALUES (?, ?, ?) ON CONFLICT (install) DO UPDATE SET link = excluded.link, ends_at = excluded.ends_at', install, await hash(link), ends);
  return json({ok: true, link, ends});
}

// GET phones: who is connected and who asks. Its keys are there once the phone has shown them.
async function phonesOf(env, install, now) {
  const rows = await all(env, 'SELECT * FROM phones WHERE install = ? AND (allowed_at IS NOT NULL OR ends_at > ?) ORDER BY asked_at', install, now.toISOString());
  const copy = await first(env, 'SELECT n, lock_key AS key, at FROM phone_copies WHERE install = ?', install);
  return json({ok: true, copy: copy || null, phones: rows.map(row => ({id: row.id, model: row.model, pledge: row.pledge, hello: row.hello, keys: row.keys, key: row.lock_key, asked: row.asked_at, ends: row.allowed_at ? null : row.ends_at, allowed: row.allowed_at, seen: row.seen_at}))});
}

// PUT phones {id, hello} answers a request with the computer's key; {id, lock, key} is Allow. Each step only from the one before, once.
async function answer(env, install, body, now) {
  if (!ID.test(body?.id || '')) return no('bad request', 400);
  const at = now.toISOString();
  if (locked(body.hello, 1000)) {
    const done = await run(env, 'UPDATE phones SET hello = ? WHERE install = ? AND id = ? AND hello IS NULL AND allowed_at IS NULL AND ends_at > ?', body.hello, install, body.id, at);
    return done ? json({ok: true}) : no('not asked', 409);
  }
  if (!locked(body.lock, 2000) || !NAME.test(body.key || '')) return no('bad request', 400);
  const done = await run(env, `UPDATE phones SET lock = ?2, lock_key = ?3, allowed_at = ?4, seen_at = ?4 WHERE install = ?1 AND id = ?5 AND keys IS NOT NULL AND allowed_at IS NULL AND ends_at > ?4 AND ${allowedCount} < ${MAX_PHONES}`,
    install, body.lock, body.key, at, body.id);
  return done ? json({ok: true}) : no('not asked', 409);
}

// PUT copy {n, key, copy, locks: {phone: lock}}: replaces the one before. `locks` carries a new key to every phone that stays, in the same step, so none is left with a copy it cannot open.
async function putCopy(env, install, body, now) {
  const locks = Object.entries(body?.locks || {});
  if (!Number.isSafeInteger(body?.n) || body.n < 1 || !NAME.test(body.key || '') || !locked(body.copy, MAX_COPY) || locks.length > MAX_PHONES || !locks.every(([id, lock]) => ID.test(id) && locked(lock, 2000))) return no('bad request', 400);
  const name = `${body.n}-${random(12)}`;
  await env.HOSTED_STATE.put(prefix(install) + name, new TextEncoder().encode(body.copy));
  // Only while a phone is allowed: "Delete everything" may have come between the file and this row.
  const kept = env.STATS.prepare(`INSERT INTO phone_copies (install, n, lock_key, name, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${allowedCount} > 0
    ON CONFLICT (install) DO UPDATE SET n = excluded.n, lock_key = excluded.lock_key, name = excluded.name, at = excluded.at WHERE excluded.n > phone_copies.n`).bind(install, body.n, body.key, name, now.toISOString());
  const given = locks.map(([id, lock]) => env.STATS.prepare('UPDATE phones SET lock = ?, lock_key = ? WHERE install = ? AND id = ? AND allowed_at IS NOT NULL AND EXISTS (SELECT 1 FROM phone_copies WHERE install = ? AND name = ?)').bind(lock, body.key, install, id, install, name));
  const [row] = await env.STATS.batch([kept, ...given]);
  if (row.meta?.changes) { await dropFiles(env, install, body.n); return json({ok: true, at: now.toISOString()}); }
  await env.HOSTED_STATE.delete(prefix(install) + name);
  const last = await first(env, 'SELECT n FROM phone_copies WHERE install = ?', install);
  return last ? json({ok: false, error: 'older', n: last.n}, 409) : no('no phone', 409);
}

// GET presses: what the phones left. POST presses {done: [{phone, id}]}: the computer has written them.
const pressesOf = async (env, install, now) => json({ok: true, presses: (await all(env, 'SELECT phone, id, body, at FROM phone_presses WHERE install = ? AND at >= ? ORDER BY at, id', install, before(now, PRESS_DAYS * DAY)))});
async function pressesDone(env, install, body) {
  if (!Array.isArray(body?.done) || body.done.length > MAX_PRESSES) return no('bad request', 400);
  if (body.done.length) await env.STATS.batch(body.done.map(one => env.STATS.prepare('DELETE FROM phone_presses WHERE install = ? AND phone = ? AND id = ?').bind(install, String(one?.phone || ''), String(one?.id || ''))));
  return json({ok: true});
}

// ---- The phone (its own secret: "Bearer JPH1.<id>.<secret>")

/** The phone that asks, or null: unknown, disconnected, or its request has ended. */
export async function phoneOf(env, request, now) {
  const [tag, id = '', secret = ''] = (request.headers.get('authorization') || '').replace(/^Bearer /, '').split('.');
  if (tag !== 'JPH1' || !ID.test(id) || !SECRET.test(secret)) return null;
  const row = await first(env, 'SELECT * FROM phones WHERE id = ?', id);
  if (!row || !equal(row.secret, await hash(secret)) || (!row.allowed_at && row.ends_at <= now.toISOString())) return null;
  if (row.allowed_at && row.seen_at < before(now, SEEN_MS)) await run(env, 'UPDATE phones SET seen_at = ? WHERE id = ?', now.toISOString(), id);
  return row;
}

// POST ask {link, pledge, model}: a phone read the code. The code is used up here, whatever follows.
async function ask(env, body, now) {
  if (!SECRET.test(body?.link || '') || !locked(body.pledge, 100)) return no('link', 410);
  const at = now.toISOString(), used = await first(env, 'DELETE FROM phone_links WHERE link = ? RETURNING install, ends_at', await hash(body.link));
  if (!used || used.ends_at <= at) return no('link', 410);
  const id = random(16), secret = random(32), model = String(body.model || '').replace(/[^\w .,()-]/g, '').trim().slice(0, 40) || 'iPhone';
  await run(env, 'DELETE FROM phones WHERE install = ? AND allowed_at IS NULL', used.install);   // one request at a time: Allow is never about two phones
  await run(env, 'INSERT INTO phones (id, install, secret, model, pledge, asked_at, ends_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, used.install, await hash(secret), model, body.pledge, at, after(now, LINK_MS), at);
  return json({ok: true, id, phone: `JPH1.${id}.${secret}`, ends: after(now, LINK_MS)});
}

// GET me: where the request stands. Before Allow it holds the computer's public key and nothing else.
const me = row => json({ok: true, id: row.id, state: row.allowed_at ? 'allowed' : row.keys ? 'shown' : row.hello ? 'answered' : 'asked', hello: row.hello, ...(row.allowed_at ? {lock: row.lock, key: row.lock_key} : {ends: row.ends_at})});

// POST keys {keys}: the phone shows its keys, only after it holds the computer's: both screens can now make the same number.
async function show(env, row, body) {
  if (!locked(body?.keys, 2000)) return no('bad request', 400);
  const done = await run(env, 'UPDATE phones SET keys = ? WHERE id = ? AND hello IS NOT NULL AND keys IS NULL AND allowed_at IS NULL', body.keys, row.id);
  return done ? json({ok: true}) : no('not now', 409);
}

// GET live: what Always on holds (api/phone-live.js). The phone is looked up again after the reads: one disconnected meanwhile gets nothing.
async function liveNow(env, request, row, now) {
  const copy = await first(env, 'SELECT at FROM phone_copies WHERE install = ? AND at >= ?', row.install, before(now, COPY_DAYS * DAY));
  const found = await live(env, row.install, copy?.at || '', now);
  return await phoneOf(env, request, now) ? json({ok: true, ...found}) : no('disconnected', 410);
}

// GET lists[?after=n]: the locked copy, and the key's lock that belongs to it.
async function lists(env, row, url, now) {
  const copy = await first(env, 'SELECT * FROM phone_copies WHERE install = ? AND at >= ?', row.install, before(now, COPY_DAYS * DAY));
  if (!copy) return json({ok: true, n: 0});
  if (Number(url.searchParams.get('after')) === copy.n) return json({ok: true, n: copy.n, same: true});
  const file = await env.HOSTED_STATE.get(prefix(row.install) + copy.name);
  if (!file) return no('try again', 503);   // replaced between the two reads
  return json({ok: true, n: copy.n, key: copy.lock_key, at: copy.at, lock: row.lock_key === copy.lock_key ? row.lock : null, copy: new TextDecoder().decode(await file.arrayBuffer())});
}

// POST press {id, body}: one Save or Dismiss, locked and signed on the phone; the computer checks both. The same id again is the same press.
async function press(env, row, body, now) {
  if (!NAME.test(body?.id || '') || !locked(body.body, 2000)) return no('bad request', 400);
  const done = await run(env, `INSERT INTO phone_presses (phone, id, install, body, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM phone_presses WHERE install = ?3) < ${MAX_PRESSES} AND EXISTS (SELECT 1 FROM phones WHERE id = ?1) ON CONFLICT DO NOTHING`,
    row.id, body.id, row.install, body.body, now.toISOString());
  return done || await first(env, 'SELECT 1 AS x FROM phone_presses WHERE phone = ? AND id = ?', row.id, body.id) ? json({ok: true}) : no('full', 429);
}

const COMPUTER = {link: ['POST'], phones: ['GET', 'PUT', 'DELETE'], copy: ['PUT'], presses: ['GET', 'POST'], all: ['DELETE']}, PHONE = {ask: ['POST'], me: ['GET', 'DELETE'], keys: ['POST'], lists: ['GET'], live: ['GET'], press: ['POST']};

/** The computer: /api/app/phone/<link, phones, copy, presses, all>. The phone: /api/phone/<ask, me, keys, lists, live, press>. */
export async function phoneCopy(request, env, now = new Date()) {
  const url = new URL(request.url), computer = url.pathname.startsWith('/api/app/phone/'), sub = url.pathname.replace(computer ? '/api/app/phone/' : '/api/phone/', ''), table = computer ? COMPUTER : PHONE;
  const methods = Object.hasOwn(table, sub) ? table[sub] : null, deleting = request.method === 'DELETE';
  if (!methods || !env.STATS || !env.HOSTED_STATE || (!open(env) && !deleting)) return no('not found', 404);
  if (!methods.includes(request.method)) return no(`Use ${methods.join(' or ')}`, 405);
  if (computer) {
    const install = await installOf(request, env);
    if (!install) return no('unauthorized', 401);
    if (!deleting && !copyOn(env, install)) return no('not found', 404);   // the same answer as while it is off, so its app keeps the row hidden
    if (deleting && sub === 'all') { await forgetPhones(env, install); return json({ok: true}); }
    if (deleting) { const id = url.searchParams.get('id') || ''; if (!ID.test(id)) return no('bad request', 400); await disconnect(env, install, id); return json({ok: true}); }
    const refused = await mustProve(request, env);
    if (refused) return json({ok: false, code: refused.code, error: refused.error}, refused.status);
    if (sub === 'phones' && request.method === 'GET') return phonesOf(env, install, now);
    if (sub === 'presses' && request.method === 'GET') return pressesOf(env, install, now);
    const body = await given(request, sub === 'copy' ? MAX_BODY : sub === 'presses' ? 100_000 : SMALL);
    return {link: makeLink, phones: answer, copy: putCopy, presses: pressesDone}[sub](env, install, body, now);
  }
  if (sub === 'ask') return ask(env, await given(request), now);
  const row = await phoneOf(env, request, now);
  if (!row) return no('disconnected', 410);   // the app then deletes its key and its lists
  if (deleting) { await disconnect(env, row.install, row.id); return json({ok: true}); }
  if (!copyOn(env, row.install)) return no('not found', 404);   // switched off for this computer: the phone keeps what it has and asks again
  if (sub === 'me') return me(row);
  if (sub === 'keys') return show(env, row, await given(request));
  if (!row.allowed_at) return no('not allowed', 403);
  if (sub === 'live') return liveNow(env, request, row, now);
  return sub === 'lists' ? lists(env, row, url, now) : press(env, row, await given(request), now);
}
