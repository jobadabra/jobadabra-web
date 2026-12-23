// The egress floor under the night's Chromium (owner, 16 Dec 2026: "Build the full floor now"; jobadabra #4787 found that page-level guards can lose a write as a tab dies).
// Every request the night's browser makes goes through this proxy on 127.0.0.1: plain http directly, https through a TLS terminated here with a leaf certificate signed by
// an ephemeral CA made at start (its key in a private temp folder removed on close, never sent anywhere), gone with the container. Chromium trusts only that CA (its SPKI hash in
// --ignore-certificate-errors-spki-list); upstream, this proxy validates the real site's certificate itself. The rule (decide) is the submit floor of
// desktop/ready-fill/no-submit.mjs, enforced below every page lifecycle: reads pass; writes to the night's own hosts pass; any other write that is a document
// navigation (a form submit) or whose path ends in submit/apply/application(s) is refused with a 403, unless the auto night opened its one press for that host
// (allowOnce). A refusal is logged as host + method + count, never a body or a path's query. Guard: test/unit/hosted/egress-floor.test.js, test/integration/egress-floor.test.mjs.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SUBMIT_PATH = /\/(submit|apply|applications?)(\.json)?\/?$/i;   // the same word floor as no-submit.mjs looksLikeSubmit: a floor, never a meaning
export const ALLOW_MS = 60000;   // how long the auto night's one press stays open at most (its own permit window is shorter: auto-commands.mjs PRESS_WINDOW_MS)

/**
 * Pure: what the floor does with one request. `request` {method, host, path, headers}; `state` {own: Set of hosts the night may always write to, once: Map host -> {until (ms), origin}}.
 * -> 'pass' | 'refuse' | 'pass-once' (the auto night's one press, used up by the caller) | 'cross-host' (refused too: the permitted page sent its submit to another host).
 * Why (16 Dec 2026, coordinator on jobadabra #4812): the press opens one write for the permitted job only: to its form page's own host, sent by that page (its Origin, or its
 * Referer's origin when a browser sends no Origin). A submit to any other host, or from any other page, stays refused during the permit.
 */
export function decide({method, host, path, headers = {}}, {own = new Set(), once = new Map()} = {}, now = Date.now()) {
  if (READS.has(String(method).toUpperCase())) return 'pass';
  const name = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (own.has(name)) return 'pass';
  const submit = String(headers['sec-fetch-dest'] || '').toLowerCase() === 'document' || SUBMIT_PATH.test(String(path || '').split('?')[0]);
  if (!submit) return 'pass';
  const permit = once.get(name), sender = senderOf(headers);
  if (permit && permit.until > now && sender === permit.origin) return 'pass-once';
  // Why (16 Dec 2026, coordinator: "keep it strict … make that refusal visible"): a form whose page and submit address sit on different hosts is refused, under its own reason,
  // so the first real case shows in the night's numbers before anyone widens the opening.
  for (const [host, open] of once) if (host !== name && open.until > now && sender && sender === open.origin) return 'cross-host';
  return 'refuse';
}

// The origin of the page that sent a request: its Origin header, else its Referer's origin; '' when neither says.
function senderOf(headers) {
  const origin = String(headers.origin || '');
  if (origin && origin !== 'null') return origin.toLowerCase();
  try { return new URL(String(headers.referer || '')).origin.toLowerCase(); } catch { return ''; }
}

/** The permit's scope for a form page's address: {host, origin}, or null when it is not an http(s) address (then nothing is opened). */
export function scopeOf(page) {
  try { const url = new URL(String(page || '')); return /^https?:$/.test(url.protocol) ? {host: url.hostname.toLowerCase(), origin: url.origin.toLowerCase()} : null; } catch { return null; }
}

// The CA and the leaves are made with the openssl binary (in the image: the Playwright base is Ubuntu; on CI runners too), so the image takes no new npm dependency.
// Their keys live only in a private folder (0700) of the container's temp, removed when the floor closes; nothing is sent anywhere.
const ssl = (args, dir) => execFileSync('openssl', args, {cwd: dir, stdio: ['ignore', 'pipe', 'pipe']});

/** A CA made now: {dir, cert (PEM path), key (PEM path), spki: base64 SHA-256 of its public key (Chromium's --ignore-certificate-errors-spki-list form)}. */
export function makeCa() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-egress-'));
  fs.chmodSync(dir, 0o700);
  ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Jobadabra night egress floor', '-keyout', 'ca.key', '-out', 'ca.pem',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], dir);
  const der = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'ca.pem'))).publicKey.export({type: 'spki', format: 'der'});
  return {dir, cert: path.join(dir, 'ca.pem'), key: path.join(dir, 'ca.key'), spki: crypto.createHash('sha256').update(der).digest('base64')};
}

const HOST = /^[a-z0-9.-]{1,253}$|^[0-9a-f:.]{2,45}$/i;   // a host name or an IP: never anything a shell or openssl could read as more
// One leaf per host, kept for the night: its own key, signed by the CA, for that host only.
function leafFor(ca, host, kept) {
  if (kept.has(host)) return kept.get(host);
  if (!HOST.test(host)) throw new Error('not a host');
  const name = crypto.randomBytes(6).toString('hex'), san = net.isIP(host) ? `IP:${host}` : `DNS:${host}`;
  fs.writeFileSync(path.join(ca.dir, `${name}.ext`), `subjectAltName=${san}\nextendedKeyUsage=serverAuth\n`);
  ssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${host}`, '-keyout', `${name}.key`, '-out', `${name}.csr`], ca.dir);
  ssl(['x509', '-req', '-in', `${name}.csr`, '-CA', ca.cert, '-CAkey', ca.key, '-CAcreateserial', '-days', '2', '-extfile', `${name}.ext`, '-out', `${name}.pem`], ca.dir);
  // The chain is the leaf AND the CA: Chromium's --ignore-certificate-errors-spki-list matches the keys of the certificates presented, so the CA must be among them.
  const chain = Buffer.concat([fs.readFileSync(path.join(ca.dir, `${name}.pem`)), fs.readFileSync(ca.cert)]);
  const context = tls.createSecureContext({key: fs.readFileSync(path.join(ca.dir, `${name}.key`)), cert: chain});
  kept.set(host, context);
  return context;
}

/**
 * Start the floor. `own`: hosts the night may always write to (our site, the stand-in); `log(what, fields)`; `upstream` options for tests (a CA to trust upstream).
 * `agents` ({http, https}, node agents): the way out for every host that is not the night's own, e.g. the person's phone (docs/superpowers/specs/2026-12-23-phone-network-design.md). It may be a function, asked per request: null = the server's own network.
 * A way out that fails is a 502, never the server's own network instead.
 * -> {port, spki, args: the Chromium flags, allowOnce(page, ms), stats: {refused, passed, once, crossHost: {count, hosts}}, close()}. Throws when it cannot listen: the night must not start then.
 */
export async function startFloor({own = [], log = () => {}, upstream = {}, agents = null} = {}) {
  const ca = makeCa(), leaves = new Map();
  const state = {own: new Set(own.map(host => String(host).toLowerCase())), once: new Map()};
  const stats = {refused: 0, passed: 0, once: 0, unopened: 0, crossHost: {count: 0, hosts: []}};   // unopened: permits asked with no page address (each one refuses its press)   // crossHost.hosts: destination hosts only (at most 20), never a path or a body
  const refuse = (response, host, method) => {
    stats.refused++;
    log('egress refused', {host, method, refused: stats.refused});
    response.writeHead(403, {'content-type': 'text/plain', connection: 'close'}); response.end('Refused by the night\'s egress floor.');
  };
  // One request, from either side (plain http or the terminated https): decide, then forward or refuse. Bodies are streamed, never read or kept.
  const handle = secure => (request, response) => {
    const host = secure ? request.headers.host || secure : new URL(request.url).host;
    const path = secure ? request.url : new URL(request.url).pathname + new URL(request.url).search;
    const name = String(host).toLowerCase().replace(/:\d+$/, '');
    const verdict = decide({method: request.method, host, path, headers: request.headers}, state);
    if (verdict === 'cross-host') {
      stats.crossHost.count++;
      if (!stats.crossHost.hosts.includes(name) && stats.crossHost.hosts.length < 20) stats.crossHost.hosts.push(name);
      log('egress refused a cross-host submit', {host: name});
    }
    if (verdict === 'refuse' || verdict === 'cross-host') { request.resume(); return refuse(response, name, request.method); }
    if (verdict === 'pass-once') { state.once.delete(name); stats.once++; log('egress press let through once', {host: name}); }   // one write
    stats.passed++;
    const headers = {...request.headers};
    delete headers['proxy-connection'];
    const way = typeof agents === 'function' ? agents() : agents;
    const out = (secure ? https : http).request({host: name, port: Number(String(host).split(':')[1]) || (secure ? 443 : 80), method: request.method, path, headers,
      ...(way && !state.own.has(name) ? {agent: secure ? way.https : way.http} : {}),
      ...(secure ? {servername: name, rejectUnauthorized: true, ...upstream} : {})}, answer => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response); });
    out.on('error', () => { if (!response.headersSent) response.writeHead(502, {connection: 'close'}); response.end(); });
    request.pipe(out);
  };
  const server = http.createServer(handle(null)), tunnels = new Set();   // the CONNECT sockets: server.close() does not track them, so close() ends them itself
  // https: answer CONNECT, then speak TLS ourselves with the host's leaf and serve the requests inside through the same handler.
  server.on('connect', (request, socket, head) => {
    tunnels.add(socket); socket.on('close', () => tunnels.delete(socket));
    const host = String(request.url || '').replace(/:\d+$/, '');
    let context;
    try { context = leafFor(ca, host, leaves); } catch { log('egress refused', {host: '(not a host)', method: 'CONNECT'}); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    const secure = new tls.TLSSocket(socket, {isServer: true, secureContext: context, ALPNProtocols: ['http/1.1']});
    if (head?.length) secure.unshift(head);
    const inner = http.createServer(handle(request.url));
    inner.emit('connection', secure);
    secure.on('error', () => socket.destroy());
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const {port} = server.address();
  return {
    port, spki: ca.spki, stats,
    args: [`--proxy-server=http://127.0.0.1:${port}`, `--ignore-certificate-errors-spki-list=${ca.spki}`, '--proxy-bypass-list=<-loopback>'],
    // The auto night's permit (jobadabra desktop/ready-fill/auto-night.mjs): one write to the form page's own host, from that page, for at most ALLOW_MS. -> true when opened.
    // Why (review on #758): a caller that passes a bare host (the old contract) opens nothing; that is counted and logged, never silent, so it shows in the night's status.
    allowOnce: (page, ms = ALLOW_MS) => {
      const scope = scopeOf(page);
      if (!scope) { stats.unopened++; log('egress permit not opened: no page address', {unopened: stats.unopened}); return false; }
      state.once.set(scope.host, {until: Date.now() + Math.min(ms, ALLOW_MS), origin: scope.origin});
      return true;
    },
    // Bounded (review on #758): open tunnels and keep-alive connections are ended, and the close never waits more than 2 s; the CA's folder always goes.
    close: async () => {
      for (const socket of tunnels) socket.destroy();
      server.closeAllConnections?.();
      await Promise.race([new Promise(resolve => server.close(() => resolve())), new Promise(resolve => setTimeout(resolve, 2000))]);
      fs.rmSync(ca.dir, {recursive: true, force: true});
    },
  };
}

/** The floor's numbers for the night's status, copied (never the live arrays): {refused, passed, once, unopened, crossHost: {count, hosts}}; zeros without a floor. */
export function floorReport(stats) {
  return {refused: stats?.refused || 0, passed: stats?.passed || 0, once: stats?.once || 0, unopened: stats?.unopened || 0,
    crossHost: {count: stats?.crossHost?.count || 0, hosts: [...(stats?.crossHost?.hosts || [])]}};
}

/** The night's status as it ends, held or failed, with the floor's numbers (a copy): {...status, ...change, floor}. The one place main.mjs ends a night's status. */
export const withFloor = (status, stats, change) => ({...status, ...change, floor: floorReport(stats)});
