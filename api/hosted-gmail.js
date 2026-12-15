// Gmail on Always on, through Truto only (owner, 15 Dec 2026: "Yes, ON by default"; "Build it as designed (Recommended)"; plan in the public repo
// docs/superpowers/specs/2026-12-15-always-on-gmail-design.md). The Mac's "Read your Gmail" switch (Settings → Always on, on by default) hands this Worker the Truto tenant
// and account of its own Gmail connection; they are kept sealed (AES-GCM, the per-account key from HOSTED_KEK: shared/hosted-storage.js) as `gmail.json` beside the person's
// hosted state, only while the switch is on: the switch off, Gmail disconnected or Always on off DELETEs it at once (and "Delete everything" wipes it: api/hosted-state.js).
// The cloud run reads mail only through POST /api/hosted/gmail/read with its run token: this Worker opens the seal and hands the read to the app's own relay
// (api/gmail-truto.js read: the same allow-list of reads, the same tenant check, Truto's key never leaves the Worker). Nothing is kept: no mail, no log of mail, no cache.
// The tenant is the credential: never in a log, an error or an answer. Guard: test/unit/api/hosted-gmail.test.js.
import {read as readSealed, write, keyOf} from '../shared/hosted-storage.js';
import {accountOf} from '../shared/pro.js';
import {hostedOn, installOf, runOf} from '../shared/hosted.js';
import {STATE} from '../shared/oauth-handoff.js';
import {read as relay} from './gmail-truto.js';

export const NAME = 'gmail.json';
const ACCOUNT = /^[A-Za-z0-9-]{8,64}$/;   // api/gmail-truto.js's own shape of a Truto account id
const notFound = () => new Response('Not found', {status: 404});
const deny = () => Response.json({ok: false, error: 'unauthorized'}, {status: 401});

/** PUT /api/hosted/gmail {tenant, account} (install key): keep the sealed connection. DELETE: forget it. -> {ok} | 400/401/404/405. Never answers with the tenant. */
export async function connection(request, env) {
  if (!hostedOn(env) || !env.HOSTED_STATE) return notFound();
  const install = await installOf(request, env), account = install && await accountOf(env, install);
  if (!account) return deny();
  if (request.method === 'DELETE') { await env.HOSTED_STATE.delete(keyOf(account.id, NAME)); return Response.json({ok: true}); }
  if (request.method !== 'PUT') return Response.json({ok: false, error: 'Use PUT or DELETE'}, {status: 405});
  const given = await request.json().catch(() => null);
  if (!given || typeof given !== 'object' || !STATE.test(given.tenant || '') || !ACCOUNT.test(given.account || '')) return Response.json({ok: false, error: 'Not a Gmail connection.'}, {status: 400});
  await write(env, account.id, NAME, new TextEncoder().encode(JSON.stringify({tenant: given.tenant, account: given.account})));
  return Response.json({ok: true});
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
  const sealed = await readSealed(env, run.account, NAME).catch(() => null);
  if (!sealed) return Response.json({ok: false, off: true, error: 'Gmail is not read on our servers for this account.'}, {status: 404});
  const {tenant, account} = JSON.parse(new TextDecoder().decode(sealed));
  const asked = await request.json().catch(() => ({}));
  const body = JSON.stringify({tenant, account, path: asked?.path, params: asked?.params || {}});
  return relay(new Request('https://relay.internal/api/gmail/read', {method: 'POST', body, headers: {'content-type': 'application/json'}}), env, fetcher, now.getTime());
}
