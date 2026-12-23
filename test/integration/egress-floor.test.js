// Guard: safety — the night's browser can never send a submission an employer receives, whatever the page or its lifecycle does: the egress floor
// (hosted/ready-fill/egress-floor.mjs) refuses it below Chromium. Owner, 16 Dec 2026: "Build the full floor now" (after jobadabra #4787: page-level guards lost a
// beacon as a tab died, about 1 in 60). Real: Chromium (Playwright) with the floor's own flags, the floor (TLS terminated with its ephemeral CA), an https stand-in
// employer on loopback with its own certificate. The positive control: the same page in a browser without the floor does reach the stand-in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {launchChromium} from '../../tools/worker-server.mjs';
import {test} from 'node:test';
import {decide, scopeOf, startFloor} from '../../hosted/ready-fill/egress-floor.mjs';

const TEST_MS = 120000;
const HOST = 'employer.floor.example';
// A filled application page: a form that posts to /apply when submitted, a beacon to /apply on pagehide, and helpers the test calls.
const PAGE = `<!doctype html><html><body>
<form id="apply" method="post" action="/jobs/1/apply"><input name="name" value="Alex Morgan"><button>Send</button></form>
<script>
addEventListener('pagehide', () => navigator.sendBeacon('/jobs/1/apply', 'name=Alex+Morgan'));
window.keepalive = () => fetch('/jobs/1/apply', {method: 'POST', body: 'k=1', keepalive: true}).then(r => r.status, () => 'blocked');
window.upload = () => { const data = new FormData(); data.append('cv', new Blob(['%PDF-1.4 cv'], {type: 'application/pdf'}), 'cv.pdf');
  return fetch('/upload/cv', {method: 'POST', body: data}).then(r => r.status, () => 'blocked'); };
window.read = () => fetch('/jobs/1').then(r => r.status, () => 'blocked');
</script></body></html>`;

async function standIn() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-floor-employer-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`,
    '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], {stdio: 'ignore'});
  const received = [];
  const server = https.createServer({key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem'))}, (request, response) => {
    received.push(`${request.method} ${request.url}`);
    request.resume();
    response.writeHead(200, {'content-type': 'text/html', connection: 'close'}); response.end(request.method === 'GET' ? PAGE : 'ok');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {received, server, port: server.address().port, ca: fs.readFileSync(path.join(dir, 'cert.pem')), dir};
}
const writes = list => list.filter(line => !line.startsWith('GET '));
const until = async (check, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 50))) if (check()) return true; return check(); };

test('the floor\'s rule: reads pass, own hosts pass, a form submit or an /apply write elsewhere is refused, the auto night\'s one press passes once', () => {
  const own = new Set(['www.jobadabra.top', '127.0.0.1']);
  assert.equal(decide({method: 'GET', host: 'x.example', path: '/jobs/1/apply'}, {own}), 'pass');
  assert.equal(decide({method: 'POST', host: 'www.jobadabra.top', path: '/api/ready/result'}, {own}), 'pass');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/upload/cv', headers: {'sec-fetch-dest': 'empty'}}, {own}), 'pass', 'an upload is part of filling');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/jobs/1/apply'}, {own}), 'refuse');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/careers/save', headers: {'sec-fetch-dest': 'document'}}, {own}), 'refuse', 'a form submit is a navigation');
  assert.equal(decide({method: 'PUT', host: 'x.example:443', path: '/api/applications'}, {own}), 'refuse');
  const permit = until => new Map([['x.example', {until, origin: 'https://x.example'}]]);
  const fromPage = {origin: 'https://x.example'};
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/jobs/1/apply', headers: fromPage}, {own, once: permit(Date.now() + 1000)}), 'pass-once');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/jobs/1/apply', headers: {referer: 'https://x.example/jobs/1'}}, {own, once: permit(Date.now() + 1000)}), 'pass-once', 'no Origin: the Referer says the page');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/jobs/1/apply', headers: fromPage}, {own, once: permit(Date.now() - 1)}), 'refuse', 'an expired press');
  // During the permit: a submit to any other host, or from any other page, is still refused.
  assert.equal(decide({method: 'POST', host: 'api.other.example', path: '/v1/applications', headers: fromPage}, {own, once: permit(Date.now() + 1000)}), 'cross-host', 'another host: refused under its own reason');
  assert.equal(decide({method: 'POST', host: 'api.other.example', path: '/v1/applications', headers: {origin: 'https://y.example'}}, {own, once: permit(Date.now() + 1000)}), 'refuse', 'another page to another host: a plain refusal');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/jobs/1/apply', headers: {origin: 'https://evil.example'}}, {own, once: permit(Date.now() + 1000)}), 'refuse', 'another page');
  assert.equal(decide({method: 'POST', host: 'x.example', path: '/jobs/1/apply'}, {own, once: permit(Date.now() + 1000)}), 'refuse', 'a sender that says nothing');
  assert.deepEqual(scopeOf('https://Jobs.X.example:8443/apply?id=1'), {host: 'jobs.x.example', origin: 'https://jobs.x.example:8443'});
  assert.equal(scopeOf('about:blank'), null, 'no address, nothing opened');
});

test('through the floor no submission reaches the employer: a beacon on pagehide, a form submit, a keepalive POST (positive control: without the floor they do)', {timeout: TEST_MS}, async t => {
  const employer = await standIn();
  const map = `MAP ${HOST} 127.0.0.1:${employer.port}`;
  const floor = await startFloor({own: ['127.0.0.1'], upstream: {ca: employer.ca, lookup: (host, options, done) => done(null, options?.all ? [{address: '127.0.0.1', family: 4}] : '127.0.0.1', 4), port: employer.port}});
  const url = `https://${HOST}/jobs/1`;
  try {
    // Positive control: the same page, no floor (it trusts the stand-in's certificate directly).
    const plain = await launchChromium(process.cwd(), {args: [`--host-resolver-rules=${map}`, '--ignore-certificate-errors']});
    if (!plain) return t.skip('playwright-core not installed');
    const page = await plain.newPage();
    await page.goto(url);
    await page.evaluate(() => window.keepalive());
    await page.close({runBeforeUnload: true});
    // The keepalive POST is the control that always lands (a beacon on close may or may not be sent by Chromium, so it cannot be the control).
    assert.ok(await until(() => writes(employer.received).includes('POST /jobs/1/apply')), `the page does send itself: ${writes(employer.received).join(', ')}`);
    await plain.close();
    employer.received.length = 0;

    // Through the floor: 20 pages, each sends a keepalive POST and a beacon on its way out; one submits its form; each uploads a CV and reads a page.
    const browser = await launchChromium(process.cwd(), {args: floor.args});
    for (let n = 0; n < 20; n++) {
      const tab = await browser.newPage();
      await tab.goto(url);
      assert.equal(await tab.evaluate(() => window.upload()), 200, 'an upload passes');
      assert.equal(await tab.evaluate(() => window.read()), 200, 'a read passes');
      assert.notEqual(await tab.evaluate(() => window.keepalive()), 200, 'a keepalive POST to /apply is refused');
      if (n === 0) { await Promise.all([tab.waitForLoadState('load'), tab.click('button')]); }
      await tab.close({runBeforeUnload: true});
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.deepEqual(writes(employer.received).filter(line => line.includes('/apply')), [], 'no submission reached the employer');
    assert.equal(writes(employer.received).filter(line => line.startsWith('POST /upload')).length, 20, 'every upload reached it');
    // Refused and counted: every page's keepalive POST and the form submit at least (a closing tab may or may not send its beacon at all; any it sent is refused too).
    assert.ok(floor.stats.refused >= 20 + 1, `refused and counted: ${floor.stats.refused}`);

    // The auto night's one press: opened for the host, exactly one submission passes, the next is refused.
    assert.equal(floor.allowOnce(HOST, 10000), false, 'a bare host (the old contract) opens nothing');
    assert.equal(floor.stats.unopened, 1, 'and is counted, never silent');
    assert.equal(floor.allowOnce(url, 10000), true, 'opened for the form page\'s own host');
    const tab = await browser.newPage();
    await tab.goto(url);
    assert.equal(await tab.evaluate(() => window.keepalive()), 200, 'the one permitted press passes');
    assert.notEqual(await tab.evaluate(() => window.keepalive()), 200, 'a second write in the same window is refused');
    await tab.close();
    assert.equal(floor.stats.once, 1);
    await browser.close();
  } finally {
    const closing = Date.now();
    await floor.close();
    assert.ok(Date.now() - closing < 3000, 'the floor closes promptly, even with tunnels open');
    employer.server.close();
    fs.rmSync(employer.dir, {recursive: true, force: true});
  }
});
