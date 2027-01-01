// The hosted e2e's Cloudflare, in one Node process: the real Worker (workers/www/index.js, routes and cron tick) over an in-memory D1 (every migration, in order), KV, R2, a Queue
// that is drained by the real consumer logic (api/hosted-consume.js), a fake sender for the e-mails and the fake AI. Served on a loopback port so the app's client and the engine
// (in Docker or not) talk to it over HTTP like they do to the live site. Nothing here reaches a real account.
import fs from 'node:fs';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import worker from '../../workers/www/index.js';
import {seal} from '../../api/hosted-state.js';
import {consume} from '../../api/hosted-consume.js';
import {fakeAi} from './fake-ai.mjs';

const MIGRATIONS = new URL('../../db/migrations/', import.meta.url);

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync(MIGRATIONS).filter(name => name.endsWith('.sql')).sort()) db.exec(fs.readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  const statement = (text, args = []) => ({bind: (...values) => statement(text, values),
    run: async () => { const done = db.prepare(text).run(...args); return {meta: {changes: Number(done.changes)}}; },
    all: async () => ({results: db.prepare(text).all(...args).map(row => ({...row}))}),
    first: async () => { const row = db.prepare(text).get(...args); return row ? {...row} : null; }});
  return {db, prepare: text => statement(text), batch: async list => Promise.all(list.map(item => item.run()))};
}
const kv = () => { const map = new Map(); return {map, get: async key => map.get(key) ?? null, put: async (key, value) => { map.set(key, String(value)); }, delete: async key => { map.delete(key); },
  list: async ({prefix = ''} = {}) => ({keys: [...map.keys()].filter(key => key.startsWith(prefix)).map(name => ({name}))})}; };
export const r2 = () => { const map = new Map(), notes = new Map(); const object = key => { const bytes = map.get(key); return {size: bytes.byteLength, customMetadata: notes.get(key), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)}; };
  return {map, get: async key => map.has(key) ? object(key) : null, head: async key => map.has(key) ? object(key) : null, delete: async key => { map.delete(key); notes.delete(key); },
    put: async (key, value, options) => { notes.set(key, options?.customMetadata); map.set(key, new Uint8Array(value instanceof Uint8Array ? value : await new Response(value).arrayBuffer())); },
    // R2's own list (HOSTED_STATE is an R2 bucket, workers/www/wrangler.toml): keys in order, at most `limit` a page, {objects: [{key}], truncated, cursor}. Why (web#753,
    // 15 Dec 2026): api/hosted-gmail.js lists gmail-decisions/* on "Delete everything", and this fake had no list, so the hosted e2e's DELETE /api/hosted/data answered 500.
    list: async ({prefix = '', cursor, limit = 1000} = {}) => {
      const keys = [...map.keys()].filter(key => key.startsWith(prefix)).sort(), from = Number(cursor) || 0, page = keys.slice(from, from + limit);
      const truncated = from + page.length < keys.length;
      return {objects: page.map(key => ({key})), truncated, ...(truncated ? {cursor: String(from + page.length)} : {})};
    }}; };

export async function startCloud({kek = 'e2e-kek-not-a-secret', salt = 'e2e-salt'} = {}) {
  const sent = [], queue = [], ai = fakeAi();
  let runner = null;
  const env = {STATS: d1(), WAITLIST: kv(), HOSTED_STATE: r2(), STATS_SALT: salt, HOSTED_KEK: kek, HOSTED_ALWAYS_ON: 'on', AI: ai, MAIL: 'on', FREE_AI_TRIAL_USD: '2',
    EMAIL: {send: async message => { sent.push(message); return {messageId: `e2e-${sent.length}`}; }}, HOSTED_QUEUE: {send: async message => { queue.push(message); }}};
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const waits = [];
    const request = new Request(`http://127.0.0.1:${server.address().port}${req.url}`, {method: req.method, headers: req.headers, ...(body.length ? {body} : {})});
    const reply = await worker.fetch(request, env, {waitUntil: promise => waits.push(promise)});
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
    await Promise.allSettled(waits);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = `http://127.0.0.1:${server.address().port}`;
  env.HOSTED_SITE = site;
  // Why (5 Nov 2026, hr 6/6 try 4): what consume() logged, so the e2e can assert the container's build line (the real container, not a fake, answers GET /).
  const lines = [];
  return {env, site, sent, ai, queue, lines, setRunner: given => { runner = given; },
    // What an earlier run would have left in R2 (sealed as the Worker seals it): the key shape is src/hosted-state.js keyOf.
    holdState: async (account, bytes) => env.HOSTED_STATE.put(`hosted/${account}/state.tgz`, await seal(env, account, bytes)),
    // The runner Worker's job: take what the tick queued and start the container for each message (the real consume() waits for the run to finish).
    async drain() {
      const messages = queue.splice(0).map(body => ({body, ack() {}}));
      return consume({messages}, () => runner, {log: message => { lines.push(message); console.log(message); }, error: message => { lines.push(message); console.error(message); }});
    },
    close: () => new Promise(resolve => server.close(resolve))};
}
