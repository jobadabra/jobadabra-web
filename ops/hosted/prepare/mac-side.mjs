// By hand, on a Mac: the side-by-side check's other side, with the app's real Electron windows. It writes what the servers must match (expected.json beside this file).
// From the joined tree, after `npm ci` in desktop/: desktop/node_modules/.bin/electron hosted/prepare/mac-side.mjs [out.json]. Hidden windows, a temporary folder, no AI, nothing of the app's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runSample} from './sample.mjs';

const {app, BrowserWindow} = (await import('electron')).default;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-mac-side-'));
app.setPath('userData', path.join(dir, 'app'));
app.on('window-all-closed', () => {});   // every window here is a passing one: closing the last must not end the run
const out = process.argv.slice(2).find(arg => arg.endsWith('.json')) || fileURLToPath(new URL('expected.json', import.meta.url));
app.whenReady().then(async () => {
  app.dock?.hide();
  fs.writeFileSync(out, `${JSON.stringify(await runSample(path.join(dir, 'person'), BrowserWindow), null, 2)}\n`);
  console.log(`written: ${out}`);
}).catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { fs.rmSync(dir, {recursive: true, force: true}); app.quit(); });
