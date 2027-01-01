// By hand: one fill-only run of one public form in the image the Ready to send runner ships, with a made-up applicant, against a stand-in site on this machine (workflow try-form.yml).
// Owner, 23 Dec 2026 (relayed by the coordinator): "Trigger it manually, as many times as you need. Till we have it properly tested and fixed." Fill only: the night's task is always "fill" with no hold, so Submit is never pressed.
// Usage: node tools/try-form.mjs <image tag> <out dir>. The address comes from the dispatch event; none given: a made-up form of this script's own.
// Not private: the repo is public, so the run's inputs show the address and the 1-day artifact (which can name the page) can be downloaded. Use public postings only, with the made-up person.
// The AI is CI's broker (never a paid key). Not proven by it: the address Cloudflare's containers browse from.
// Why (23 Dec 2026, A269): with the whole CI machine it filled in 32-45 s a kind of form the real server never finished, so the container gets the work the shipped size does (TRY_VCPU: another size to try).
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {askBroker} from '../desktop/e2e/lib/broker-client.mjs';
import {CV_LINES, FACTS, KIT, LETTER, PERSON, check, sheet} from './try-form-person.mjs';
import {readConfig} from './runner-config.mjs';

const [image = 'ready-fill:local', out = 'try-form-out'] = process.argv.slice(2);
const CI_CORES_PER_VCPU = 0.4;   // measured 23 Dec 2026 on one public form: 0.2 of a CI core ends as the real 0.5 vCPU did (time limit, nothing filled, 260 s; real: 291 s), 0.25 already fills it
const SHIPPED = readConfig(fs.readFileSync('workers/ready-runner/wrangler.jsonc', 'utf8')).containers.find(each => each.class_name === 'Browser').instance_type;
const vcpu = Number(process.env.TRY_VCPU) || SHIPPED.vcpu, cores = Math.min(os.cpus().length, vcpu * CI_CORES_PER_VCPU);
const PORT = 8799, TLS_PORT = 8798, BOX_PORT = 8780, WAIT_MS = 8 * 60 * 1000, name = `try-form-${process.pid}`;
const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
const address = String(event.inputs?.url || '').trim();
const FIXTURE = '<h1>Apply: Software Engineer at Acme</h1><form method="post"><label>Full name <input name="name" required></label><label>Email <input type="email" name="email" required></label><label>Why this role? <textarea name="why"></textarea></label><button>Submit application</button></form>';
const URL_ = address || `https://host.docker.internal:${TLS_PORT}/form`;
const place = String(event.inputs?.place || (address ? '' : 'Zurich, Switzerland')).trim();   // the job's own place, as its posting says it; a real form's is not guessed
if (address && !/^https:\/\//.test(address)) throw new Error('the address must be https');

// Everyone and everything here is made up: tools/try-form-person.mjs.
function pdf(lines) {
  const stream = `BT /F1 12 Tf 50 780 Td 16 TL ${lines.map(line => `(${line.replace(/[()\\]/g, '')}) Tj T*`).join(' ')} ET`;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let text = '%PDF-1.4\n'; const at = [];
  objects.forEach((body, i) => { at.push(text.length); text += `${i + 1} 0 obj${body}endobj\n`; });
  const table = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(each => `${String(each).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`;
  return Buffer.from(text).toString('base64');
}
const CV = pdf(CV_LINES);
const job = {id: 'j1', url: URL_, title: 'Software Engineer', company: 'Acme', location: place, fit: 80, kit: {answers: KIT}, letter: LETTER, cv: CV, letterPdf: pdf([LETTER.slice(0, 90), PERSON.name])};

fs.mkdirSync(out, {recursive: true});
const results = [], steps = [];
let asked = 0, failedAsks = 0, submitted = false;
const handle = (request, response) => {
  const chunks = []; request.on('data', chunk => chunks.push(chunk));
  request.on('end', async () => {
    const raw = Buffer.concat(chunks), route = request.url.split('?')[0], reply = (code, body) => { response.writeHead(code, {'content-type': 'application/json'}); response.end(JSON.stringify(body)); };
    if (route === '/form') { if (request.method !== 'GET') submitted = true; response.writeHead(200, {'content-type': 'text/html'}); return response.end(FIXTURE); }
    if (route === '/api/ready/batch') return reply(200, {ok: true, line: true, task: 'fill', night: new Date().toISOString().slice(0, 10), contact: {...PERSON, acceptConsents: true}, facts: FACTS, jobs: results.length ? [] : [job]});
    if (route === '/api/ready/ai') {
      asked++;
      const got = await askBroker(JSON.parse(raw.toString())).catch(error => ({ok: false, status: 'error', detail: error.message}));
      if (got.ok) return reply(200, got.message);
      failedAsks++; console.log(`AI not answered: ${got.status} ${String(got.detail || '').slice(0, 160)}`); return reply(502, {ok: false});
    }
    if (route === '/api/ready/video') { fs.writeFileSync(path.join(out, 'fill.webm'), raw); return reply(200, {ok: true}); }
    if (route === '/api/ready/handoff') { fs.writeFileSync(path.join(out, 'handoff.json'), raw); return reply(200, {ok: true}); }
    if (route === '/api/ready/progress') steps.push(JSON.parse(raw.toString() || '{}').step);
    if (route === '/api/ready/result') results.push(JSON.parse(raw.toString()));
    reply(200, {ok: true});
  });
};
// The made-up form over https (the extension works on https pages only), with a certificate made for this run that the container's Node is told to trust (as image-check.mjs does).
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'try-form-tls-')), keyFile = path.join(certDir, 'key.pem'), certFile = path.join(certDir, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '1', '-subj', '/CN=host.docker.internal', '-addext', 'subjectAltName=DNS:host.docker.internal'], {stdio: 'ignore'});
fs.chmodSync(certFile, 0o644);
const site = http.createServer(handle), pages = https.createServer({key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile)}, handle);
const docker = (...args) => execFileSync('docker', args, {encoding: 'utf8'}).trim();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const began = Date.now();
let state = {state: 'not started'}, cpuSeconds = null;
await new Promise(resolve => site.listen(PORT, '0.0.0.0', resolve));
await new Promise(resolve => pages.listen(TLS_PORT, '0.0.0.0', resolve));
try {
  docker('run', '-d', '--name', name, '--cpus', String(cores), '--memory', `${SHIPPED.memory_mib}m`, '--add-host=host.docker.internal:host-gateway', '-v', `${certFile}:/check/page-cert.pem:ro`, '-e', 'NODE_EXTRA_CA_CERTS=/check/page-cert.pem', '-e', 'JP_NIGHT_DEBUG=1', '-p', `${BOX_PORT}:8080`, image);
  const base = `http://127.0.0.1:${BOX_PORT}`;
  let up = false;
  for (const end = Date.now() + 60000; !up && Date.now() < end; await pause(500)) up = await fetch(`${base}/health`).then(r => r.ok, () => false);
  if (!up) throw new Error('the container did not answer /health within 60 s');
  const run = await fetch(`${base}/run`, {method: 'POST', body: JSON.stringify({site: `http://host.docker.internal:${PORT}`, token: 'check'})});
  if (run.status !== 202) throw new Error(`/run answered ${run.status}`);
  state = {state: 'running'};
  for (const end = Date.now() + WAIT_MS; state.state === 'running' && Date.now() < end; await pause(2000)) state = await fetch(`${base}/state?t=check`).then(r => r.json()).catch(() => state);   // a server at its limit may drop one question
  cpuSeconds = Math.round(Number(/usage_usec (\d+)/.exec(docker('exec', name, 'cat', '/sys/fs/cgroup/cpu.stat'))?.[1]) / 1e6);
  // The whole log with the fill's own events goes to the artifact only (kept a day), never to the public run log: it can name the page.
  fs.writeFileSync(path.join(out, 'container.log'), execFileSync('docker', ['logs', name], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}));
} finally {
  try { docker('rm', '-f', name); } catch { /* never started */ }
  site.close(); pages.close(); fs.rmSync(certDir, {recursive: true, force: true});
}
const got = results[0] || {};
// Right or wrong, field by field, from what the run hands back for the morning; no hand-off (nothing filled, or the run failed) means nothing was checked. Labels stay in the artifact.
const handed = path.join(out, 'handoff.json'), judged = fs.existsSync(handed) ? check(JSON.parse(fs.readFileSync(handed, 'utf8'))) : {right: 0, wrong: 0, unchecked: 0, requiredWrong: 0, requiredUnread: 0, origins: {}, fields: []};
if (fs.existsSync(handed)) fs.writeFileSync(path.join(out, 'sheet.md'), sheet(JSON.parse(fs.readFileSync(handed, 'utf8'))));
fs.writeFileSync(path.join(out, 'check.json'), JSON.stringify(judged.fields, null, 2));
const summary = {vcpu, cores, cpuSeconds, night: state.state, error: state.error || '', state: got.state || 'no result', filled: got.filled ?? null, left: got.left ?? null, wall: got.wall || '', humanCheck: !!got.humanCheck, gaps: got.gaps || [], requiredWrong: judged.requiredWrong, requiredUnread: judged.requiredUnread, origins: judged.origins, right: judged.right, wrong: judged.wrong, unchecked: judged.unchecked,
  seconds: Math.round((Date.now() - began) / 1000), fillMs: got.ms ?? null, asked, failedAsks, steps: [...new Set(steps)],
  submitted: address ? 'not measured: a real site\'s Submit would not reach this script (the fill task presses none)' : submitted};
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary));
if (submitted) { console.error('try-form: the form was SENT'); process.exit(1); }
if (!results.length || ['running', 'failed'].includes(state.state) || !(got.filled > 0)) { console.error('try-form: no result, or nothing was filled'); process.exit(1); }
