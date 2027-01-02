// Our own runner's way into one account's copy while it prepares one job: POST /api/store/prepare {action: "read" | "ai" | "keep" | "end"} (a preparing or a filling run), with the run's token in x-run-token (off).
// "ai" is the run's only way to a model: our built-in AI (never a key of anyone's), under the account's own install, asked only after the object said the yes still stands and the day's limit allows it.
// The token names the account and the run and is signed by us, so no made-up name ever reaches an account's object; what the run may do is decided there (shared/store/prepare-run.js).
// Invariants: STORE off = no route; nothing of the body is logged. `startRun` is for our own code only, no route reaches it. Guard: test/unit/api/store-prepare.test.js.
import {freeAi} from '../shared/free-ai.js';
import {equal, tokenFor} from '../shared/guard.js';
import {MAIN_HOST} from '../shared/hosts.js';
import {VERSIONS} from '../shared/store/consent.js';
import {hasStore, storeOf} from '../shared/store/place.js';

export const BODY_MAX = 16 * 1024 * 1024;
const ACTIONS = ['read', 'ai', 'keep', 'end'];
export const STEPS = ['kit', 'tailor', 'job_cover_letter', 'ready-night'];   // the last: a fill's answers and page reading   // the app's own step names: a Pro account's model is picked by them (shared/pro-claude.js)
export const MAX_TOKENS = 16000;
const SITE = `https://${MAIN_HOST}`;   // the one origin our container accepts (ops/hosted/prepare/main.mjs)
const no = (status, error) => Response.json({ok: false, error}, {status, headers: {'cache-control': 'no-store'}});

const on = (env, account) => env.STORE === 'owner' && !!env.STORE_OWNER_ACCOUNT && account === env.STORE_OWNER_ACCOUNT && hasStore(env) && !!(env.STATS_SALT || env.STATS_KEY);
const ask = (env, account, versions, prepare) => storeOf(env, account).fetch('https://store/prepare', {method: 'POST', body: JSON.stringify({account, versions, prepare})});

/** Opens a run for one job of this account. -> {ok: true, state: 'started', token} | {ok: true, state, reason} (nothing to start) | {ok: false, error}. */
export async function startRun(env, account, job, versions = VERSIONS, run = crypto.randomUUID(), action = 'start', answers = undefined) {
  if (!on(env, account)) return {ok: false, error: 'off'};
  const answer = await (await ask(env, account, versions, {action, run, job, answers})).json();
  return answer.ok && answer.state === 'started' ? {...answer, token: `${account}~${run}~${await tokenFor(`${account}~${run}`, env, 'prepare')}`} : answer;
}

/** Where the job's preparation stands, starting nothing. */
export async function jobState(env, account, job, versions = VERSIONS, action = 'state') {
  return on(env, account) ? (await ask(env, account, versions, {action, job})).json() : {ok: false, error: 'off'};
}

/** One model call of a run. Only the messages, the system text and the output format come from the runner; the model is the site's. */
async function answer(env, account, versions, run, {step, params}) {
  if (!STEPS.includes(step) || !Array.isArray(params?.messages) || !params.messages.length) return no(400, 'bad body');
  const install = (await env.STATS.prepare('SELECT install FROM pro_devices WHERE account = ? ORDER BY last_seen DESC LIMIT 1').bind(account).first())?.install;
  if (!install) return no(409, 'no install');
  const spent = await ask(env, account, versions, {action: 'spend', run});
  if (!spent.ok) return spent;
  const body = {max_tokens: Math.min(Number(params.max_tokens) || MAX_TOKENS, MAX_TOKENS), system: params.system, messages: params.messages, ...(params.output_config ? {output_config: params.output_config} : {})};
  // The call stays counted if it fails: it may have been paid for.
  const reply = await freeAi(new Request('https://x/api/ai/v1/messages', {method: 'POST', body: JSON.stringify(body),
    headers: {'x-api-key': `JPF1.${install}.${await tokenFor(install, env, 'ai')}`, 'content-type': 'application/json', 'x-jp-action': step}}), env).catch(error => (console.error(`the AI call failed: ${error.name}`), {ok: false, status: 'failed'}));
  return reply.ok ? Response.json({ok: true, message: await reply.json()}) : no(502, `ai ${reply.status}`);
}

/** Opens a run for one job and hands it to the runner's container, which answers at once and works on. -> as startRun, without the token. */
export async function prepareJob(env, account, job, versions = VERSIONS, kind = 'prepare', answers = undefined) {
  if (!env.PREPARE_RUNNER) return {ok: false, error: 'off'};
  const {token, run, ...started} = await startRun(env, account, job, versions, crypto.randomUUID(), answers ? 'fill-answer' : kind === 'fill' ? 'fill-start' : 'start', answers);
  if (!token) return started;
  let sent;
  try { sent = await env.PREPARE_RUNNER.fetch('https://runner/run', {method: 'POST', body: JSON.stringify({token, site: env.SITE || SITE, ...(kind === 'fill' && run !== 'apply' ? {kind} : {})})}); } catch { sent = null; }
  if (sent?.ok) return started;
  await ask(env, account, versions, {action: 'end', run: token.split('~')[1]}).catch(error => console.error(`a run stayed open: ${error.name}`));   // nothing is running: pressing again starts it
  return {ok: false, error: 'runner'};
}

export async function prepareRoute(request, env, versions = VERSIONS) {
  const [account, run, signed] = String(request.headers.get('x-run-token') || '').split('~');
  if (!on(env, account)) return no(404, 'not found');
  if (request.method !== 'POST') return no(405, 'method');
  if (!run || !equal(String(signed || ''), await tokenFor(`${account}~${run}`, env, 'prepare'))) return no(401, 'unauthorized');
  if (Number(request.headers.get('content-length')) > BODY_MAX) return no(413, 'too large');
  let body;
  try { const bytes = await request.arrayBuffer(); if (bytes.byteLength > BODY_MAX) return no(413, 'too large'); body = JSON.parse(new TextDecoder().decode(bytes)); } catch { return no(400, 'bad body'); }
  if (!ACTIONS.includes(body?.action)) return no(400, 'bad body');
  const {action, prepared, cv, letter, kit, fill} = body;
  if (action === 'ai') return answer(env, account, versions, run, body);
  return ask(env, account, versions, {action, run, prepared, cv, letter, kit, fill});
}
