// Making one job's tailored CV and cover letter on our servers, with the app's own steps (desktop/lib/prepare-cv.js, prepare-letter.js): step 4 of the server design.
// It sends nothing and imports neither the Submit gate nor the form filling (guard: test/unit/shared/hosted/hosted-prepare.test.js). Nothing runs it in production yet.
// Spec: public docs/superpowers/specs/2026-12-30-server-prepares-design.md ("When it stops and waits for the person").
import fs from 'node:fs';
import {AiRefused, isRefusal} from '../../admin/ai-refusal.js';
import * as cvlib from '../../desktop/lib/cv.js';
import {createCvWindows} from '../../desktop/lib/cv-windows.js';
import {tailoredCv} from '../../desktop/lib/prepare-cv.js';

import {letterPdf, letterRecord, signerName} from '../../desktop/lib/prepare-letter.js';
import {linkedinAddress} from '../../desktop/lib/submit-proof.js';

export const MIN_FIT = 70, MAX_WAITING = 3;
// The prepare_inputs version this reads (desktop/lib/prepare-inputs.js VERSION, a test holds them equal): not imported, that file loads the whole app.
export const VERSION = 1;
// The engines our servers can answer with. The person's own plan (Claude Code, Codex, Antigravity) runs on their computer only; other keys are not in the first version.
const ON_SERVER = ['api'], OWN_PLAN = ['cli', 'codex', 'antigravity'];

const wordCv = storage => {
  const file = cvlib.docxFile(storage), link = cvlib.docxLink(storage);
  return fs.existsSync(file) && (!link || link.pdf === cvlib.pdfHash(storage));
};
const stop = (state, reason) => ({state, reason});

/** Why this job is not prepared now, or null. -> {state: 'waits' | 'skipped', reason} */
export function stopsAt(storage, {job, inputs}) {
  if (linkedinAddress(job.url)) return stop('skipped', 'linkedin');
  if (!((job.fit ?? -1) >= MIN_FIT)) return stop('skipped', 'fit');
  if (!String(job.description || '').trim()) return stop('skipped', 'no-posting');
  if (inputs?.version !== VERSION) return stop('waits', 'no-inputs');
  if (!inputs.cvHash || inputs.cvHash !== cvlib.pdfHash(storage)) return stop('waits', 'cv-changed');
  if (job.eligible === false && inputs.allowIneligible !== true) return stop('skipped', 'not-eligible');
  if (inputs.wordCv || wordCv(storage)) return stop('waits', 'word-cv');   // the copy carries no Word file: the computer says it is one
  const kind = inputs.ai?.kind;
  if (!ON_SERVER.includes(kind)) return stop('waits', !kind ? 'no-ai' : OWN_PLAN.includes(kind) ? 'your-plan' : 'other-engine');
  return null;
}

/** The jobs to prepare now: the best fits of those that fit enough, so that at most MAX_WAITING wait with those already waiting. */
export const pickJobs = (jobs, {waiting = 0} = {}) => [...jobs].filter(job => (job.fit ?? -1) >= MIN_FIT).sort((a, b) => b.fit - a.fit).slice(0, Math.max(0, MAX_WAITING - waiting));

// Whatever the AI call itself throws is a refusal (the shared AiRefused), told apart from a document that could not be made.
const refusing = client => ({...client, messages: {create: async (...args) => {
  try { return await client.messages.create(...args); } catch (error) { throw new AiRefused(error.status ?? 'unreachable', String(error.message || error).slice(0, 200)); }
}}});

/**
 * One job. storage: a temporary folder holding the person's CV files. job: {code, url, title, company, location, description, fit, eligible, kitLetter}. inputs: prepare_inputs. client: the AI.
 * BrowserWindow: ops/hosted/prepare/window.mjs. -> {prepared: {state: 'ready' | 'waits' | 'skipped', reason, by: 'server', inputsVersion, madeAt}, cv?: {record, pdf}, letter?: {record, pdf}}.
 * Ready only with both documents; the main CV is never put in the tailored one's place.
 */
export async function prepare(storage, {job, inputs, client, BrowserWindow, now = new Date(), log = () => {}}) {
  const done = ({state, reason = ''}, made = {}) => ({prepared: {state, reason, by: 'server', inputsVersion: inputs?.version ?? 0, madeAt: now.toISOString()}, ...made});
  const stopped = stopsAt(storage, {job, inputs});
  if (stopped) return done(stopped);
  const {printPdf, readCvPdf} = createCvWindows({BrowserWindow, getStorage: () => storage});
  const ai = refusing(client);
  try {
    const cv = await tailoredCv(storage, {code: job.code, job, base: inputs.cvBase, known: inputs.known, about: inputs.about.cv_tailor, key: '', client: ai, draw: {printPdf, readCvPdf}, flow: {step: () => {}}});
    const record = await letterRecord(storage, {job, cv: cv.record.cv, kitLetter: job.kitLetter || '', about: inputs.about.letter, name: signerName(inputs.contact || {}), client: ai});
    const pdf = await letterPdf(storage, {code: job.code, text: record.text, contact: inputs.contact || {}, printPdf});
    return done({state: 'ready'}, {cv: {record: cv.record, pdf: cv.pdf}, letter: {record, pdf}});
  } catch (error) {
    if (isRefusal(error)) throw error;   // a limit, a lost login or an overloaded AI is not this job's trouble: the job that runs this reports it and fails red
    log('not prepared', {error: String(error.message).slice(0, 120)});
    return done({state: 'waits', reason: 'failed'});
  }
}
