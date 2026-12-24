// The one gate for all requests: the router calls nothing else to check one. Its parts: refusalOf (shared/proof-gate.js keeps those rules, test and switch) and watch.
// watch: who may ask an address (its class in admin/api-list/), how often, and whether the body has the row's shape. watch only RECORDS what it would refuse; it refuses, delays and changes nothing.
// Why (24 Dec 2026, owner: "Gate first, then rename"): refusing comes after some days of records and the owner's own yes.
// A limit is counted by the computer's proven key, else by the network address, never by an id the caller sends. One limit per class (workers/www/wrangler.toml GATE_*); handlers keep their finer ones.
// Cost: no D1 or KV write; a log line only for a request it would refuse; Cloudflare's rate limiting binding counts. Guard: test/unit/workers/www/gate.test.js.
import {ROWS} from '../../admin/api-list/index.js';
import {PAGES} from '../../admin/admin.js';
import {gate as proofGate} from '../../shared/proof-gate.js';
import {misfit} from '../../shared/shape.js';
import {installOfTrialKey} from '../../shared/trial-key.js';
import {routeOf} from './d1-meter.js';

const literal = text => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const pattern = path => new RegExp(`^${literal(path).replace(/\{(file|name)\}$/, '.+').replace(/\{\w+\}/g, '[^/]+')}$`);
const TABLE = [...ROWS.filter(one => one.path.startsWith('/')), ...PAGES.map(page => ({methods: ['GET'], path: page.path, cls: 'owner'}))]
  .map(one => ({...one, match: pattern(one.path)}))
  .sort((a, b) => a.path.includes('{') - b.path.includes('{'));   // a whole path wins over a pattern

export const limiterOf = cls => `GATE_${cls.toUpperCase()}`;
// The headers (and ?key=) a key or a signature travels in. Only their presence is looked at, except the computer's own x-api-key.
const CREDENTIALS = ['authorization', 'cookie', 'x-api-key', 'x-jp-license', 'x-report-key', 'x-ready-owner', 'stripe-signature', 'x-truto-signature', 'x-telegram-bot-api-secret-token'];

/** The address's row; `undefined` for an address the list lacks. */
export function rowOf(method, pathname) {
  const at = TABLE.filter(one => one.match.test(pathname));
  return at.find(one => one.methods.includes(method)) || at[0];
}

// what the request shows about its caller: {who} a proven key, else a word for what is missing or wrong. No key's value leaves this function.
async function caller(cls, request, env) {
  if (cls === 'public') return {};
  const key = cls === 'app' && request.headers.get('x-api-key');
  if (key) {
    const access = await installOfTrialKey(key, env);
    return access ? {who: access.who} : {would: 'bad-key'};
  }
  const seen = CREDENTIALS.some(name => request.headers.has(name)) || new URL(request.url).searchParams.has('key');
  return seen ? {} : {would: 'no-key'};   // the other kinds of key are checked by their handlers; which addresses of a kind are open by design is read from the records before anything is refused
}

const READ_MAX = 100_000;   // a longer body is not read a second time

/** A second copy of the body, when the row describes it. Must be taken before the handler reads the request, so nothing is awaited here. */
function copyOfBody(request, shape) {
  const length = Number(request.headers.get('content-length'));
  return shape && request.body && length > 0 && length <= READ_MAX ? request.clone() : null;
}

/** What the gate would refuse in this request, or null. */
export async function judge(request, env) {
  const {pathname} = new URL(request.url), row = rowOf(request.method, pathname);
  if (!row) return pathname.startsWith('/api/') ? {route: routeOf(pathname), method: request.method, would: ['no-row']} : null;   // the website's own files are not addresses of the list
  const shape = row.shape?.[request.method]?.in, body = copyOfBody(request, shape);
  const {who, would} = await caller(row.cls, request, env);
  const found = would ? [would] : [];
  let field;
  if (body) {
    const bad = misfit(shape, await body.json().catch(() => undefined));
    if (bad !== null) { found.push('shape'); field = bad; }
  }
  const by = who || request.headers.get('cf-connecting-ip');
  if (by && env[limiterOf(row.cls)] && !(await env[limiterOf(row.cls)].limit({key: by})).success) found.push('over');
  return found.length ? {route: row.path, method: request.method, class: row.cls, would: found, ...(field !== undefined && {field})} : null;
}

/** The answer to give instead of the route's, or null: go on. Takes the request as it arrived, before any path is rewritten. */
export const refusalOf = (request, env) => proofGate(request, env);

/** Records, never decides: a failing check is a line of its own and the request goes on. */
export async function watch(request, env, log = console.log) {
  try {
    const found = await judge(request, env);
    if (found) log(JSON.stringify({kind: 'gate', ...found}));
  } catch (error) {
    log(JSON.stringify({kind: 'gate', failed: error.name}));
  }
}
