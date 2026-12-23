// The Ready to send container (private spec jobadabra-lab:docs/specs/2026-10-17-ready-to-send.md), the process the Worker starts: POST /run {site, token, task} runs the night in the background (task: fill, the default, or readiness: reads each form only and holds no tab); the morning's calls then reach the held tabs:
//  GET /state?t=  per job: held or not (410 "gone" when this container holds no night: a fresh one woken after a deploy, or closed);  WS /ws?t=&job=  the live view;  GET /handoff?t=&job=  the hand-off;  POST /close?t=  closes every tab and the browser (the data goes with it: nothing was written to disk but the browser's temp profile).
// Every call needs the night token (the Worker checks the owner first; this is a second lock). No secret is baked in; the token arrives in /run. Guard: desktop/test/ready-fill.test.js, hosted/ready-fill/proof.mjs.
import http from 'node:http';
import {chromium} from 'playwright';
import {WebSocketServer} from 'ws';
import {attach, handoff} from './live.mjs';
import {gone, runNight, TASKS, why} from './night.mjs';
import {parseRun} from './run-request.mjs';
import {onStop} from './stop.mjs';
import {startFloor, withFloor} from './egress-floor.mjs';
import {heldPages} from './held-pages.mjs';
import {takesPhone, wayOut} from './phone/way-out.mjs';

let night = null, token = '', status = {state: 'idle', jobs: 0, filled: 0}, floor = null, way = null;
// The egress floor (egress-floor.mjs) under every night's browser: started before the night, never a night without it (fail closed), closed with the night.
const endFloor = async () => { const was = floor; floor = null; way?.close(); way = null; await was?.close().catch(() => {}); };
const log = (what, data = {}) => console.log(JSON.stringify({what, ...data}));   // counts and words only
const json = (response, code, data) => { response.writeHead(code, {'content-type': 'application/json'}); response.end(JSON.stringify(data)); };
const allowed = url => !!token && url.searchParams.get('t') === token;

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://x');
  try {
    if (request.method === 'POST' && url.pathname === '/run') {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const given = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      const run = parseRun(given, TASKS);
      if (run.error) return json(response, 400, {ok: false, error: run.error});
      if (night || ['running', 'starting'].includes(status.state)) return json(response, 409, {ok: false, error: 'already running'});
      // Claimed before the floor's start is awaited (review on #758): a second /run meanwhile is refused above, so two floors can never start and one leak.
      status = {state: 'starting', jobs: 0, filled: 0};
      way = run.hold ? wayOut({log}) : null;   // only a form kept for its person can be watched from a phone
      try { floor = await startFloor({own: [new URL(run.site).hostname, '127.0.0.1', 'localhost'], log, agents: way?.agents}); }
      catch (error) { status = {state: 'idle', jobs: 0, filled: 0}; log('egress floor did not start', {error: String(error.message || error).slice(0, 120)}); return json(response, 503, {ok: false, error: 'the egress floor did not start: no night runs without it'}); }
      token = run.token; status = {state: 'running', task: run.task, jobs: 0, filled: 0};   // the floor's numbers come with the night's end (status.floor)
      runNight({chromium, site: run.site, token, task: run.task, hold: run.hold, egress: floor, extraArgs: [...floor.args, ...(process.env.NIGHT_BROWSER_ARGS || '').split(/\s+/).filter(Boolean)], log: (what, data) => { log(what, data); if (what === 'job') { status.jobs++; if (['prepared', 'partial'].includes(data.state)) status.filled++; } }})
        .then(done => { night = done; status = withFloor(status, floor?.stats, {state: 'held'}); }, error => { status = withFloor(status, floor?.stats, {state: 'failed', error: why(error)}); log('night failed', {error: status.error}); return endFloor(); });
      return json(response, 202, {ok: true});
    }
    if (url.pathname === '/health') return json(response, 200, {ok: true, ...status, ...(url.searchParams.has('pages') ? {pages: await heldPages(night?.held)} : {})});
    if (['/state', '/handoff'].includes(url.pathname) && gone(night, status)) return json(response, 410, {ok: false, error: 'gone: this container holds no night'});   // a fresh one woken after a deploy: the runner stops it
    if (!allowed(url)) return json(response, 401, {ok: false, error: 'unauthorized'});
    if (url.pathname === '/state') return json(response, 200, {ok: true, ...status, held: [...(night?.held.keys() || [])]});
    if (url.pathname === '/handoff') { const page = night?.held.get(url.searchParams.get('job')); return page ? json(response, 200, {...await handoff(page), night: night.nights?.get(url.searchParams.get('job')) || {}}) : json(response, 404, {ok: false, error: 'not held'}); }
    if (request.method === 'POST' && url.pathname === '/close') { await night?.close(); await endFloor(); night = null; token = ''; status = {state: 'idle', jobs: 0, filled: 0}; return json(response, 200, {ok: true}); }
    json(response, 404, {ok: false});
  } catch (error) { json(response, 500, {ok: false, error: String(error).slice(0, 200)}); }
});
const sockets = new WebSocketServer({noServer: true});
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, 'http://x');
  if (allowed(url) && takesPhone(url, {way, night})) { sockets.handleUpgrade(request, socket, head, ws => way.attach(ws)); return; }
  const page = allowed(url) && url.pathname === '/ws' && night?.held.get(url.searchParams.get('job'));
  if (!page) { socket.destroy(); return; }
  sockets.handleUpgrade(request, socket, head, ws => attach(ws, page, url.searchParams.get('by') === 'person' ? night.press?.view(page) : undefined).catch(() => ws.close()));
});
onStop(process, server, () => { for (const ws of sockets.clients) ws.close(1001, 'stopping'); return Promise.resolve(night?.close()).then(endFloor); }, {log});   // Cloudflare's stop (hosted/ready-fill/stop.mjs says why this is needed)
server.listen(Number(process.env.PORT) || 8080, () => log('ready-fill listening'));
