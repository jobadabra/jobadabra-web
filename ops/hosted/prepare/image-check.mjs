// Runs INSIDE the built prepare image (.github/workflows/prepare-image.yml), with no network: the made-up person of sample.mjs gets a CV and a letter from recorded AI answers, printed and read back by the image's own Chromium, and the server answers.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright';
import {server} from './main.mjs';
import {runSample} from './sample.mjs';
import {BROWSER_ARGS, headlessWindows} from './window.mjs';

const browser = await chromium.launch({args: BROWSER_ARGS}), windows = await headlessWindows(browser), dir = mkdtempSync(path.join(os.tmpdir(), 'check-'));
try {
  const made = await runSample(dir, windows.BrowserWindow);
  assert.ok(made.cvPages.join(' ').includes('Ada Example'), 'the CV was printed and read back');
  assert.ok(made.letterPages.join(' ').includes('Contoso'), 'and the letter');
} finally { rmSync(dir, {recursive: true, force: true}); await windows.close(); await browser.close(); }

const http = server();
await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
const at = `http://127.0.0.1:${http.address().port}/run`;
assert.deepEqual([(await fetch(at)).status, (await fetch(at, {method: 'POST', body: '{}'})).status], [404, 400]);
http.close();
// The answers step is the engine's Python: what it imports must be installed.
execFileSync('python3', ['-c', 'from src.ai import decide'], {cwd: process.env.ENGINE_DIR, stdio: 'inherit'});
console.log('prepare image: ok');
