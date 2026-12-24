// The one gate that asks for a computer's own secret (shared/install-proof.js), in front of the Worker's routes (workers/www/index.js route()), so no route has a check of its own.
// PROOF_GATE in workers/www/wrangler.toml: "off" (or not set) = asks nothing; "count" = one log line for what it would refuse, nobody is refused; "on" = refuses. "on" only on the owner's word.
// Design: `servers` routes take a registered computer only; `personal` ones want the secret once the computer has one, so an app that never registered goes on as before.
// Invariants: a request without an installation's key goes on (a run's token, a link's code and a provider's call have checks of their own); turning something off is never refused; in "count" nothing here can
// change an answer; no key, secret or whole installation id is ever logged. Guard: test/unit/shared/proof-gate.test.js.
import {proofOf} from './install-proof.js';

const SERVERS = ['/api/ready/'];
// lock and takeback keep one job from being sent twice, also for a person who only applies on their own computer: an app that never registered must not lose that.
const PERSONAL = ['/api/ready/lock', '/api/ready/takeback', '/api/hosted/', '/api/account/', '/api/pro/', '/api/mail/', '/api/feedback/replies', '/api/gmail/push', '/api/notify/daily'];
const OFF = new Set(['DELETE /api/ready/consent', 'POST /api/ready/stop', 'DELETE /api/hosted/gmail', 'DELETE /api/hosted/phone-telegram', 'DELETE /api/gmail/push', 'DELETE /api/notify/daily']);

/** Which kind an address is: 'servers', 'personal' or '' (the gate does not ask). Pure. */
export function kindOf(pathname) {
  const within = list => list.some(one => pathname === one || pathname.startsWith(one.endsWith('/') ? one : `${one}/`));
  return within(PERSONAL) ? 'personal' : within(SERVERS) ? 'servers' : '';
}

/** Always on's switch, and the no to the 7-day copy, come with a body, not as a DELETE. */
async function turnsOff(request, pathname) {
  if (OFF.has(`${request.method} ${pathname}`)) return true;
  if (request.method !== 'PUT' || !['/api/hosted/schedule', '/api/ready/consent'].includes(pathname)) return false;
  const said = await request.clone().json().catch(() => null);
  return pathname === '/api/hosted/schedule' ? said?.on === false && Object.keys(said).length === 1 : said?.copy === 'no' && said.version === undefined;   // off alone: nothing else may come along with it
}

const WORDS = {
  register: 'This needs a newer Jobadabra. Update the app and try again.',
  other: "This Jobadabra is registered on another computer. Write to us with Send feedback and we'll help you.",
  later: 'We could not check this computer just now. Try again in a minute.'};
// missing: one is registered and this app sent none, as after a move to a new computer without the keys; the app still tries to register once (code), and an update would not help (words).
const REFUSALS = {unregistered: [403, 'register', WORDS.register], missing: [403, 'register', WORDS.other], wrong: [403, 'other-computer', WORDS.other], unknown: [503, 'later', WORDS.later]};

/** What a route answers that takes only the computer that registered: null when it is proven, else {status, code, error}. Any other state is refused, also one this list does not know. */
export async function mustProve(request, env) {
  const {state} = await proofOf(request, env);
  if (state === 'proven') return null;
  const [status, code, error] = REFUSALS[state] || REFUSALS.unknown;
  return {status, code, error};
}

/** What the gate says about one request: null (go on), or {state, kind, status, code, error}. */
export async function judge(request, env) {
  const {pathname} = new URL(request.url), kind = kindOf(pathname);
  if (!kind || !request.headers.get('x-api-key')) return null;
  const {state} = await proofOf(request, env), no = REFUSALS[state];
  if (!no || (state === 'unregistered' && kind === 'personal') || await turnsOff(request, pathname)) return null;
  return {state, kind, status: no[0], code: no[1], error: no[2]};
}

/** -> the refusal to answer with, or null: go on. */
export async function gate(request, env, log = console.log) {
  if (env.PROOF_GATE !== 'on' && env.PROOF_GATE !== 'count') return null;
  try {
    const no = await judge(request, env);
    if (!no) return null;
    log(JSON.stringify({kind: 'proof', method: request.method, route: new URL(request.url).pathname.split('/').slice(0, 4).join('/'), group: no.kind, state: no.state, refused: env.PROOF_GATE === 'on'}));
    return env.PROOF_GATE === 'on' ? Response.json({ok: false, code: no.code, error: no.error}, {status: no.status}) : null;
  } catch (error) {
    log(JSON.stringify({kind: 'proof', failed: error.name}));
    return env.PROOF_GATE === 'on' ? Response.json({ok: false, code: 'later', error: WORDS.later}, {status: 503}) : null;
  }
}
