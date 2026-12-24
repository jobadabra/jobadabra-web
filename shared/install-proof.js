// The one check of which installation a request comes from: its key (x-api-key) and the secret its computer made for itself (x-device-secret, registered once).
// Design: one function for the routes and for the router's gate, so there are never two answers. Today it only tells; no route refuses an app that has not registered.
// Invariants: proofOf writes nothing and asks the store once per Request; a store that cannot answer is 'unknown', never 'proven'; the first secret registered stays, another one is refused, counted
// and told to the owner; the secret itself is never stored, logged or put in an answer.
// Guard: test/unit/shared/install-proof.test.js.
import {authorize, digestOf, equal, flag} from './guard.js';
import {notify} from './notify.js';

export const SECRET_HEADER = 'x-device-secret';
const SECRET = /^[0-9a-f]{64}$/;   // 32 random bytes
const json = (status, body) => Response.json(body, {status});

async function hashOf(secret) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  return [...sum].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The installation whose AI key this request carries, or null (no key, a wrong one, a revoked one). */
async function keyOf(request, env) {
  const [tag, install, token] = String(request.headers.get('x-api-key') || '').split('.');
  if (tag !== 'JPF1' || !install || !token) return null;
  return (await authorize(env, install, token, 'ai')).ok ? install : null;
}

async function look(request, env) {
  const install = await keyOf(request, env);
  if (!install) return {install: null, state: 'none'};
  let row;
  try { row = await env.STATS.prepare('SELECT hash FROM install_proof WHERE install = ?').bind(install).first(); }
  catch (error) { return {install, state: /no such table/i.test(error.message) ? 'unregistered' : 'unknown'}; }
  if (!row) return {install, state: 'unregistered'};
  const secret = request.headers.get(SECRET_HEADER) || '';
  if (!secret) return {install, state: 'missing'};
  return {install, state: SECRET.test(secret) && equal(await hashOf(secret), row.hash) ? 'proven' : 'wrong'};
}

const asked = new WeakMap();
/**
 * -> {install, state}. state: 'none' (no valid key; install is null) | 'unregistered' (no secret on file) | 'missing' (one is on file, none was sent) | 'wrong' | 'proven' | 'unknown' (the store did not answer).
 */
export function proofOf(request, env) {
  if (!asked.has(request)) asked.set(request, look(request, env));
  return asked.get(request);
}

/** POST /api/install-proof with x-api-key and x-device-secret: registers this computer's secret, once. The same one again is fine; another one is refused (409). */
export async function register(request, env, now = new Date(), tell = notify) {
  if (request.method !== 'POST') return new Response('Method not allowed', {status: 405, headers: {Allow: 'POST'}});
  if (!env.STATS) return json(503, {ok: false, error: 'not configured'});
  const install = await keyOf(request, env);
  if (!install) return json(401, {ok: false, error: 'unauthorized'});
  const secret = request.headers.get(SECRET_HEADER) || '';
  if (!SECRET.test(secret)) return json(400, {ok: false, error: 'bad secret'});
  const hash = await hashOf(secret);
  let kept;
  try {
    await env.STATS.prepare('INSERT OR IGNORE INTO install_proof (install, hash, at) VALUES (?, ?, ?)').bind(install, hash, now.toISOString()).run();
    kept = await env.STATS.prepare('SELECT hash FROM install_proof WHERE install = ?').bind(install).first();
  } catch (error) { console.error(`install proof not registered: ${error.message}`); return json(503, {ok: false, error: 'try again later'}); }
  if (kept && equal(kept.hash, hash)) return json(200, {ok: true});
  await second(env, install, now, tell);
  return json(409, {ok: false, error: 'already registered'});
}

async function second(env, install, now, tell) {
  try {
    await flag(env, 'proof-second', await digestOf(install), '', now);
    await tell(env, {event: 'proof-second', text: `🔑 A second computer asked to register as installation ${install.slice(0, 8)} and was refused. The count is on /telemetry, "proof-second".`}, {now});
  } catch { /* an alert never changes the answer */ }
}
