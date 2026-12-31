// When our servers prepare a job and when they leave it (hosted/prepare/prepare.mjs), and what that code may never reach. Guard: safety — preparing must never send or fill a form.
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
if (!existsSync(path.join(root, 'desktop/shared/app-core'))) spawnSync(process.execPath, ['scripts/stage.mjs'], {cwd: path.join(root, 'desktop')});
const load = file => import(pathToFileURL(path.join(root, file)).href);
const {MAX_WAITING, MIN_FIT, VERSION, pickJobs, prepare, stopsAt} = await load('hosted/prepare/prepare.mjs');
const {JOB, inputsFor, recorded} = await load('hosted/prepare/sample.mjs');
const cvlib = await load('desktop/lib/cv.js');

function person(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'prepare-stops-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const storage = {path: (...parts) => path.join(dir, ...parts), settings: () => ({}), secret: () => ''};
  writeFileSync(storage.path('cv.pdf'), '%PDF made-up');
  mkdirSync(storage.path('cv'), {recursive: true});
  return {storage, inputs: inputsFor(cvlib.pdfHash(storage))};
}

test('each case the spec lists waits or is skipped, with its reason', t => {
  const {storage, inputs} = person(t);
  const at = (job = {}, change = {}) => stopsAt(storage, {job: {...JOB, ...job}, inputs: {...inputs, ...change}});
  assert.equal(at(), null);
  assert.deepEqual(at({url: 'https://www.linkedin.com/jobs/view/1'}), {state: 'skipped', reason: 'linkedin'});
  assert.deepEqual(at({fit: MIN_FIT - 1}), {state: 'skipped', reason: 'fit'});
  assert.deepEqual(at({fit: null}), {state: 'skipped', reason: 'fit'});
  assert.deepEqual(at({description: ' '}), {state: 'skipped', reason: 'no-posting'});
  assert.deepEqual(stopsAt(storage, {job: JOB, inputs: null}), {state: 'waits', reason: 'no-inputs'});
  assert.deepEqual(at({}, {cvHash: 'another'}), {state: 'waits', reason: 'cv-changed'});
  assert.deepEqual(at({eligible: false}), {state: 'skipped', reason: 'not-eligible'});
  assert.equal(at({eligible: false}, {allowIneligible: true}), null);
  for (const [kind, reason] of [[null, 'no-ai'], ['cli', 'your-plan'], ['codex', 'your-plan'], ['antigravity', 'your-plan'], ['openai', 'other-engine'], ['gemini', 'other-engine'], ['openrouter', 'other-engine']])
    assert.deepEqual(at({}, {ai: {kind}}), {state: 'waits', reason}, String(kind));
  writeFileSync(storage.path('cv/cv.docx'), 'word');
  assert.deepEqual(at(), {state: 'waits', reason: 'word-cv'});
});

test('at most three wait at once, the best fits first, none under 70', () => {
  const jobs = [{code: 'a', fit: 71}, {code: 'b', fit: 95}, {code: 'c', fit: 69}, {code: 'd', fit: 80}, {code: 'e', fit: 75}];
  assert.equal(MAX_WAITING, 3);
  assert.deepEqual(pickJobs(jobs).map(job => job.code), ['b', 'd', 'e']);
  assert.deepEqual(pickJobs(jobs, {waiting: 2}).map(job => job.code), ['b']);
  assert.deepEqual(pickJobs(jobs, {waiting: 5}), []);
});

class Window { webContents = {executeJavaScript: async () => true, printToPDF: async () => Buffer.from('')}; async loadFile() { throw new Error('the window broke'); } destroy() {} }

test('a stopped job asks no AI, and a job whose document could not be made waits', async t => {
  const {storage, inputs} = person(t);
  let calls = 0;
  const client = {engine: 'api', ...recorded([])};
  const create = client.messages.create;
  client.messages = {create: (...args) => { calls++; return create(...args); }};
  const skipped = await prepare(storage, {job: {...JOB, fit: 10}, inputs, client, BrowserWindow: Window, now: new Date('2026-01-02T00:00:00Z')});
  assert.deepEqual(skipped, {prepared: {state: 'skipped', reason: 'fit', by: 'server', inputsVersion: 1, madeAt: '2026-01-02T00:00:00.000Z'}});
  assert.equal(calls, 0);
  const failed = await prepare(storage, {job: JOB, inputs, client, BrowserWindow: Window});
  assert.deepEqual([failed.prepared.state, failed.prepared.reason, failed.cv, failed.letter], ['waits', 'failed', undefined, undefined]);
});

// A monthly limit or a rate limit is not one job's trouble: the job that runs this must fail red and tell the owner (CLAUDE.md, "A job that calls the AI must never fail silently").
test('a refusal by the AI is passed up as AiRefused, never kept as one job waiting', async t => {
  const {storage, inputs} = person(t);
  const refused = Object.assign(new Error('rate limit reached'), {status: 429});
  const client = {engine: 'api', messages: {create: async () => { throw refused; }}};
  await assert.rejects(prepare(storage, {job: JOB, inputs, client, BrowserWindow: Window}), error => error.name === 'AiRefused' && error.kind === 'rate' && error.status === 429);
});

test('it reads the version of inputs the app writes', () => {
  const written = readFileSync(path.join(root, 'desktop/lib/prepare-inputs.js'), 'utf8').match(/export const VERSION = (\d+);/);
  assert.equal(Number(written[1]), VERSION);
});

// Every file the prepare code loads, by its static imports.
function loaded() {
  const files = new Set(readdirSync(path.join(root, 'hosted/prepare')).filter(name => name.endsWith('.mjs')).map(name => `hosted/prepare/${name}`));
  for (const file of files) for (const [, a, b] of readFileSync(path.join(root, file), 'utf8').matchAll(/^\s*(?:import|export)\s[^;]*?from\s+'([^']+)'|^\s*import\s+'([^']+)'/gm)) {
    const name = a || b;
    if (name.startsWith('.')) files.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), name)));
  }
  return [...files];
}

test('preparing loads neither the Submit gate nor anything that fills a form', () => {
  const files = loaded();
  assert.ok(files.includes('desktop/lib/prepare-cv.js'), 'the walk reached the app’s steps');
  assert.deepEqual(files.filter(file => /submit-gate|ready-fill|extension\/|background-apply|scheduled-apply|apply-handlers|fill-job/.test(file)), []);
});
