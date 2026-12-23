// Guard: safety, privacy — the night's browser can be sent out through a person's phone (hosted/ready-fill/phone/), and then nothing leaves any other way:
// the phone opens public web addresses only, a submission is still refused by the egress floor, and with no phone nothing loads. Real: the floor, the phone's and the
// server's code, an https stand-in employer on loopback, and Chromium. Made up: the link between them (in memory) and the phone's sockets (node:net).
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {after, before, test} from 'node:test';
import {launchChromium} from '../../tools/worker-server.mjs';
import {startFloor} from '../../hosted/ready-fill/egress-floor.mjs';
import {isPublicAddress, refusal} from '../../hosted/ready-fill/phone/allowed.mjs';
import {PhoneNetwork, phoneAgents} from '../../hosted/ready-fill/phone/phone-dial.mjs';
import {phoneEnd} from '../../hosted/ready-fill/phone/phone-end.mjs';
import {GRACE_MS, takesPhone, wayOut} from '../../hosted/ready-fill/phone/way-out.mjs';

const TEST_MS = 120000, HOST = 'employer.phone.example', BIG = 'x'.repeat(3_000_000);
const PAGE = `<!doctype html><script>fetch('/big').then(r => r.text()).then(t => fetch('/big-was?n=' + t.length));
fetch('/upload', {method: 'POST', body: 'y'.repeat(1000000)});
fetch('/jobs/1/apply', {method: 'POST', body: 'name=Alex'}).then(r => fetch('/apply-was?s=' + r.status));</script>`;
const until = async (check, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(done => setTimeout(done, 50))) if (check()) return true; return false; };
const seen = [], phonePorts = new Set();
let employer, cert, dir;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-phone-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`, '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], {stdio: 'ignore'});
  cert = fs.readFileSync(path.join(dir, 'cert.pem'));
  employer = https.createServer({key: fs.readFileSync(path.join(dir, 'key.pem')), cert}, (request, response) => {
    let size = 0; request.on('data', bytes => { size += bytes.length; });
    request.on('end', () => { seen.push({line: `${request.method} ${request.url}`, size, port: request.socket.remotePort}); response.end(request.url === '/big' ? BIG : request.url === '/' ? PAGE : 'ok'); });
    if (request.url === '/') response.setHeader('content-type', 'text/html');
  });
  await new Promise(done => { employer.listen(0, '127.0.0.1', done); });
});
after(() => { employer?.closeAllConnections(); employer?.close(); fs.rmSync(dir, {recursive: true, force: true}); });

// The phone's sockets: the made-up employer's name leads to this computer, under a public address. Every local port is kept: the proof of the way out.
async function openSocket(host, port) {
  assert.deepEqual([host, port], [HOST, 443]);
  const socket = net.connect(employer.address().port, '127.0.0.1');
  await new Promise((done, failed) => { socket.once('connect', done); socket.once('error', failed); });
  phonePorts.add(socket.localPort); socket.on('error', () => {});
  const next = () => new Promise(done => { const names = ['readable', 'end', 'close'], go = () => { for (const name of names) socket.off(name, go); done(); }; for (const name of names) socket.on(name, go); });
  return {remoteAddress: '203.0.113.9', close: () => socket.destroy(), finish: () => socket.end(),
    write: bytes => new Promise((done, failed) => { socket.write(bytes, error => error ? failed(error) : done()); }),
    read: async max => { for (;;) { const got = socket.read(Math.min(max, socket.readableLength || max)); if (got) return new Uint8Array(got); if (socket.readableEnded || socket.destroyed) return null; await next(); } }};
}

/** The server's PhoneNetwork and the phone's end, joined in memory the way the WebSocket between them will join them. */
function pair() {
  const link = new EventEmitter(), network = new PhoneNetwork();
  let open = true;
  const phone = phoneEnd({send: bytes => { const copy = Buffer.from(bytes); setImmediate(() => open && link.emit('message', copy, true)); }, openSocket});
  Object.defineProperty(link, 'readyState', {get: () => open ? 1 : 3});
  link.send = bytes => { const copy = new Uint8Array(bytes); setImmediate(() => open && phone.receive(copy)); };
  link.close = () => { if (!open) return; open = false; phone.closeAll(); link.emit('close'); };
  network.attach(link);
  return {network, phone, leave: () => link.close()};
}

test('the phone opens public web addresses only', () => {
  for (const ip of ['127.0.0.1', '10.0.0.4', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fe80::1%en0', 'fd00::1', '::ffff:10.0.0.1', '', undefined]) assert.equal(isPublicAddress(ip), false, String(ip));
  for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700::1111', '::ffff:1.1.1.1']) assert.equal(isPublicAddress(ip), true, ip);
  assert.equal(refusal('jobs.example.com', 443), '');
  for (const [host, port] of [['jobs.example.com', 22], ['localhost', 80], ['printer.local', 80], ['192.168.1.1', 80], ['router', 443], ['[::1]', 443]]) assert.notEqual(refusal(host, port), '', host);
});

test('the browser\'s traffic all leaves through the phone, a submission is still refused, and without the phone nothing loads', {timeout: TEST_MS}, async t => {
  const {network, phone, leave} = pair(), agents = phoneAgents((host, port) => network.dial(host, port));
  const floor = await startFloor({agents, upstream: {ca: cert}});
  const browser = await launchChromium(process.cwd(), {args: floor.args});
  try {
    if (!browser) return t.skip('playwright-core not installed');
    const page = await browser.newPage();
    await page.goto(`https://${HOST}/`);
    const has = part => seen.some(({line}) => line.includes(part));
    assert.ok(await until(() => has(`/big-was?n=${BIG.length}`)), 'a 3 MB answer arrives whole');
    assert.ok(await until(() => seen.some(each => each.line === 'POST /upload' && each.size === 1000000)), 'a 1 MB upload arrives whole');
    assert.ok(await until(() => has('/apply-was?s=403')), 'an application is refused on our server');
    assert.ok(!has('POST /jobs/1/apply'), 'and never reaches the employer');
    assert.ok(seen.length && seen.every(({port}) => phonePorts.has(port)), 'every request came over a connection the phone made');
    assert.ok(phone.stats.bytes > 4_000_000, 'the phone counted the data');

    leave();
    const count = seen.length;
    const reply = await page.goto(`https://${HOST}/again`).catch(() => null);
    assert.ok(!reply || reply.status() === 502, 'no phone: the page does not load');
    assert.equal(seen.length, count, 'and nothing reaches the employer by another way');
  } finally {
    await browser?.close();
    agents.http.destroy(); agents.https.destroy();
    await floor.close();
  }
});

test('a kept form goes out through the phone only while the person watches, and for a while after their signal drops', () => {
  let time = 1000;
  const way = wayOut({now: () => time}), phone = () => Object.assign(new EventEmitter(), {readyState: 1, send: () => {}, close() {}});
  assert.equal(way.agents(), null, 'no phone yet: the server\'s own network, as every night');
  const first = phone(); way.attach(first);
  assert.ok(way.agents(), 'watching: the phone');
  first.readyState = 3; first.emit('close');
  time += GRACE_MS - 1; assert.ok(way.agents(), 'its signal just dropped: still not the server\'s address');
  time += 2; assert.equal(way.agents(), null, 'gone: the server\'s own network again');
  first.emit('error', new Error('broken'));   // a late error of a dead connection is nobody's crash
  way.close();

  const at = query => new URL(`http://c/net${query}`), kept = {way: {}, night: {held: new Map([['j1', {}]])}};
  assert.equal(takesPhone(at('?by=person'), kept), true);
  assert.equal(takesPhone(at(''), kept), false, 'a watcher with a link is not the person');
  assert.equal(takesPhone(at('?by=person'), {...kept, night: {held: new Map()}}), false, 'no kept form');
  assert.equal(takesPhone(at('?by=person'), {...kept, way: null}), false, 'a night that is not kept');
  assert.equal(takesPhone(new URL('http://c/ws?by=person'), kept), false);
});
