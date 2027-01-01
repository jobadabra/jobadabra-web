// Preparing from the account's copy (hosted/prepare/from-copy.mjs). Guard: safety — a CV that is not the one the facts were read from must never be used, and no AI money goes on it.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
if (!existsSync(path.join(root, 'desktop/shared/app-core'))) spawnSync(process.execPath, ['scripts/stage.mjs'], {cwd: path.join(root, 'desktop')});
const load = file => import(pathToFileURL(path.join(root, file)).href);
const {layOut, prepareFromCopy} = await load('hosted/prepare/from-copy.mjs');
const {CV, JOB, inputsFor, recorded} = await load('hosted/prepare/sample.mjs');
const cvlib = await load('desktop/lib/cv.js');

const PDF = Buffer.from('%PDF made-up');
const hashOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
class Window { webContents = {executeJavaScript: async () => true, printToPDF: async () => Buffer.from('')}; async loadFile() { throw new Error('the window broke'); } destroy() {} }

test('what the copy holds is laid out as the app reads it', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lay-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const storage = layOut(dir, {inputs: inputsFor(hashOf(PDF)), cvPdf: PDF});
  assert.equal(cvlib.pdfHash(storage), hashOf(PDF));
  assert.deepEqual(cvlib.baseCv(storage), CV);
  assert.equal(cvlib.readFromThisPdf(storage), true);
  assert.deepEqual(readFileSync(storage.path('cv.pdf')), PDF);
});

test('a PDF that is not the one the facts were read from is refused before any AI call, and so is a copy with no PDF or no facts', async () => {
  let calls = 0;
  const client = {engine: 'api', ...recorded([])};
  client.messages = {create: async () => { calls++; throw new Error('asked'); }};
  const run = copy => prepareFromCopy(copy, {job: JOB, client, BrowserWindow: Window, now: new Date('2027-01-02T00:00:00Z')}).then(made => [made.prepared.state, made.prepared.reason]);
  assert.deepEqual(await run({inputs: inputsFor(hashOf(PDF)), cvPdf: Buffer.from('%PDF another')}), ['waits', 'cv-changed']);
  assert.deepEqual(await run({inputs: inputsFor(hashOf(PDF)), cvPdf: null}), ['waits', 'cv-changed']);
  assert.deepEqual(await run({inputs: null, cvPdf: PDF}), ['waits', 'no-inputs']);
  assert.equal(calls, 0);
});

test('a browser that will not close does not leave the container busy for good', async () => {
  const {server} = await load('hosted/prepare/main.mjs');
  let ended;
  const http = server({allowed: /^https:/, open: async () => ({BrowserWindow: null, close: async () => { throw new Error('already gone'); }}), run: async () => ({ok: true}), finished: () => ended()});
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const post = async () => {
    const done = new Promise(resolve => { ended = resolve; });
    const reply = await fetch(`http://127.0.0.1:${http.address().port}/run`, {method: 'POST', body: JSON.stringify({token: 't', site: 'https://jobs.example'})});
    if (reply.status === 202) await done;
    await new Promise(resolve => setImmediate(resolve));
    return reply.status;
  };
  assert.deepEqual([await post(), await post()], [202, 202]);
  http.close();
});

test('the run token goes to our own site only', async () => {
  const {server} = await load('hosted/prepare/main.mjs'), {SITE} = await load('api/ready-tick.js'), sites = [];
  let ended;
  const http = server({open: async () => ({BrowserWindow: null, close: async () => {}}), run: async () => ({ok: true}), finished: () => ended()});
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const post = async site => {
    const done = new Promise(resolve => { ended = resolve; });
    const {status} = await fetch(`http://127.0.0.1:${http.address().port}/run`, {method: 'POST', body: JSON.stringify({token: 't', site})});
    if (status === 202) await done;
    sites.push([site, status]);
  };
  for (const site of ['https://other.example', `${SITE}.other.example`, `${SITE}@other.example`, SITE.replace('https', 'http'), SITE]) await post(site);
  http.close();
  assert.deepEqual(sites.map(([, status]) => status), [400, 400, 400, 400, 202]);
});
