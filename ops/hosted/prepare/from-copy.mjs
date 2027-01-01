// Preparing one job from what the account's copy holds, with the person's computer off: the CV file and prepare_inputs are laid out as the app's steps read them, then hosted/prepare/prepare.mjs (off).
// It sends nothing and fills no form. Nothing runs it in production yet.
// The copy holds the CV's PDF and the facts only (desktop/lib/store-inputs.js): the CV's data and "read from this PDF" are written from the facts, and a person's own style sheet and pictures are not there, so a
// letter is drawn in the default look. A PDF that is not the one the facts were read from is refused before any AI call ("cv-changed"). Guard: test/unit/shared/hosted/hosted-prepare-copy.test.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStorage} from '../../desktop/lib/storage.js';
import {prepare} from './prepare.mjs';

const plain = value => value;   // a temporary folder of one run, removed after: nothing to keep secret in it

/** `inputs`: the copy's settings/prepare_inputs. `cvPdf`: the bytes of its file cv.pdf, or null. -> a storage over `dir`. */
export function layOut(dir, {inputs, cvPdf}) {
  const storage = createStorage(dir, {encrypt: plain, decrypt: plain});
  fs.mkdirSync(storage.path('cv'), {recursive: true});
  if (cvPdf) fs.writeFileSync(storage.path('cv.pdf'), cvPdf);
  if (inputs?.cv) fs.writeFileSync(storage.path('cv/cv.json'), JSON.stringify(inputs.cv));
  if (inputs?.cvHash) fs.writeFileSync(storage.path('cv/import.json'), JSON.stringify({pdf: inputs.cvHash}));
  return storage;
}

/** One job, from the copy. -> what prepare() gives; the temporary folder is gone when it returns or throws. */
export async function prepareFromCopy({inputs, cvPdf}, {job, client, BrowserWindow, now, log}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'from-copy-'));
  try { return await prepare(layOut(dir, {inputs, cvPdf}), {job, inputs, client, BrowserWindow, now, log}); }
  finally { fs.rmSync(dir, {recursive: true, force: true}); }
}
