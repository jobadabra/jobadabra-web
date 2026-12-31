// Our servers make the same CV and cover letter as the Mac (step 4 of the server design): the app's own steps in a headless Chromium must match ops/hosted/prepare/expected.json,
// written on a Mac with the app's real windows (ops/hosted/prepare/mac-side.mjs). Same recorded AI answers, no AI call, a made-up person. Guard: release.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

// CI gives a playwright-core and the runner's Chrome (tests.yml); a Mac with neither skips, CI never does.
const chromium = async () => {
  const from = process.env.PLAYWRIGHT_CORE;
  const module = await import(from ? pathToFileURL(path.join(from, 'index.mjs')).href : 'playwright-core').catch(() => null);
  return module?.chromium || null;
};

test('a job prepared in a headless browser equals the one the Mac prepared', async t => {
  const browserType = await chromium();
  if (!browserType) { assert.ok(!process.env.CI, 'CI has a browser for this check'); return t.skip('playwright-core not installed'); }
  // The app's generated files (desktop/shared), which this step of CI has not made yet.
  if (!existsSync(path.join(root, 'desktop/shared/app-core'))) assert.equal(spawnSync(process.execPath, ['scripts/stage.mjs'], {cwd: path.join(root, 'desktop')}).status, 0);
  const load = file => import(pathToFileURL(path.join(root, 'hosted/prepare', file)).href);
  const {BROWSER_ARGS, headlessWindows} = await load('window.mjs'), {runSample} = await load('sample.mjs');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'prepare-side-'));
  const browser = await browserType.launch({args: BROWSER_ARGS, ...(process.env.CHROME ? {executablePath: process.env.CHROME} : {})});
  const windows = await headlessWindows(browser);
  t.after(async () => { await windows.close(); await browser.close(); rmSync(dir, {recursive: true, force: true}); });

  const made = await runSample(path.join(dir, 'person'), windows.BrowserWindow);
  const mac = JSON.parse(readFileSync(path.join(root, 'hosted/prepare/expected.json'), 'utf8'));
  for (const what of Object.keys(mac)) assert.deepEqual(made[what], mac[what], what);
  assert.deepEqual(Object.keys(made), Object.keys(mac));
});
