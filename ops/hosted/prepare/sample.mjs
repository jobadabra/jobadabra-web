// The made-up person both sides of the side-by-side check prepare for, with recorded AI answers: our servers' browser (test/integration/prepare-side-by-side.test.js, on Linux) and the Mac's own
// windows (ops/hosted/prepare/mac-side.mjs, by hand) must come out the same. No AI is called, nothing is sent, every name is invented.
import crypto from 'node:crypto';
import fs from 'node:fs';
import {probeWindow} from '../../desktop/lib/cv-look.js';
import * as cvlib from '../../desktop/lib/cv.js';
import {createCvWindows} from '../../desktop/lib/cv-windows.js';
import {createStorage} from '../../desktop/lib/storage.js';
import {prepare} from './prepare.mjs';

export const CV = {name: 'Ada Example', title: 'Backend Engineer', summary: 'Builds billing systems in Go.', skills: 'Go, SQL, Kubernetes', location: 'Lisbon',
  jobs: [{company: 'Northwind', roles: [{title: 'Backend Engineer', period: '2021 - 2025', bullets: ['Built the billing service in Go', 'Ran the on-call rota for 3 teams', 'Cut report time from 10 hours to 1']}]},
    {company: 'Fabrikam', roles: [{title: 'Developer', period: '2018 - 2021', bullets: ['Wrote SQL reports', 'Moved the app to Kubernetes']}]}],
  education: [{school: 'Example University', degree: 'BSc Computer Science', period: '2014 - 2018'}]};
export const JOB = {code: 'J1', url: 'https://jobs.example/backend', title: 'Platform Engineer', company: 'Contoso', location: 'Remote', description: 'Kubernetes, Go and SQL. On-call once a month.', fit: 82, eligible: true};
export const ANSWERS = {
  tailor: {summary: 'Builds billing systems in Go and runs them on Kubernetes.', skills: 'Kubernetes, Go, SQL', changes: [{where: 'Summary', change: 'Kubernetes first', why: 'the posting asks for it'}],
    jobs: [{company: 'Northwind', roles: [{title: 'Backend Engineer', skills: '', bullets: [{source: 1, text: 'Ran the on-call rota for 3 teams'}, {source: 0, text: 'Built the billing service in Go'}, {source: 2, text: 'Cut report time from 10 hours to 1'}]}]},
      {company: 'Fabrikam', roles: [{title: 'Developer', skills: '', bullets: [{source: 1, text: 'Moved the app to Kubernetes'}, {source: 0, text: 'Wrote SQL reports'}]}]}]},
  letter: {letter: 'Dear Contoso team,\n\nAt Northwind I built the billing service in Go and ran the on-call rota for 3 teams.\n\nI would be glad to bring that to your platform.\n\nAda Example'},
};

/** What the Mac would have written to the store for this person (desktop/lib/prepare-inputs.js), for a CV file with this hash. */
export function inputsFor(cvHash) {
  const about = {parts: {details: [{label: 'First name', value: 'Ada'}], learned: [], strategy: []}, lacked: []};
  return {version: 1, madeAt: '2026-01-02T03:04:05.000Z', cvHash, cv: CV, cvBase: CV, known: 'Go SQL Kubernetes', about: {cv_tailor: about, letter: {parts: {...about.parts, voice: {preferences: []}}, lacked: []}},
    contact: {first_name: 'Ada', last_name: 'Example', email: 'ada@example.com'}, ai: {kind: 'api'}, allowIneligible: false};
}

/** The person's CV files in `dir`: cv.json, and cv.pdf as this computer prints it (as a CV built in the app is). -> {storage, inputs}. */
export async function person(dir, BrowserWindow) {
  const storage = createStorage(dir, {encrypt: value => value, decrypt: value => value});
  fs.mkdirSync(storage.path('cv'), {recursive: true});
  fs.writeFileSync(storage.path('cv/cv.json'), JSON.stringify(CV));
  const {pdf} = await createCvWindows({BrowserWindow, getStorage: () => storage}).printPdf(cvlib.writeHtml(storage, CV, 'base.html'));
  fs.writeFileSync(storage.path('cv.pdf'), pdf);
  fs.writeFileSync(storage.path('cv/import.json'), JSON.stringify({pdf: cvlib.pdfHash(storage)}));
  return {storage, inputs: inputsFor(cvlib.pdfHash(storage))};
}

// The fingerprint is of what is said about the person and the job, not of the instructions: the app's prompt may change without this file, and both sides run the same prompt anyway.
/** The recorded answers, keeping a fingerprint of every request: the two sides must ask the same. */
export function recorded(asked) {
  return {engine: 'api', messages: {create: async (request, options) => {
    const step = options?.headers?.['x-jp-action'] === 'job_cover_letter' ? 'letter' : 'tailor';
    asked.push({step, request: crypto.createHash('sha256').update(JSON.stringify(request.messages)).digest('hex').slice(0, 16)});
    return {content: [{type: 'text', text: JSON.stringify(ANSWERS[step])}], usage: {input_tokens: 100, output_tokens: 100}, stop_reason: 'end_turn'};
  }}};
}

// Each page of a PDF as its words, in reading order: the same text and page count on both sides, whatever the few points a platform moves a line.
async function pagesOf(storage, BrowserWindow, name, pdf) {
  fs.writeFileSync(storage.path(name), pdf);
  const probe = await probeWindow(BrowserWindow, storage.path(name));
  try { return (await probe.scan()).map(page => page.text.map(item => item.str).join(' ').replace(/\s+/g, ' ').trim()); } finally { probe.close(); }
}

/** Prepares the sample job in `dir` with `BrowserWindow`. -> what the two sides are compared by. */
export async function runSample(dir, BrowserWindow) {
  const {storage, inputs} = await person(dir, BrowserWindow), asked = [];
  const made = await prepare(storage, {job: JOB, inputs, client: recorded(asked), BrowserWindow});
  if (made.prepared.state !== 'ready') throw new Error(`not prepared: ${made.prepared.reason}`);
  const {record} = made.cv;
  return {asked, cv: record.cv, changes: record.changes, warnings: record.warnings, template: record.template || '', inPlace: Boolean(record.inPlace), letter: made.letter.record.text,
    cvPages: await pagesOf(storage, BrowserWindow, 'out-cv.pdf', made.cv.pdf), letterPages: await pagesOf(storage, BrowserWindow, 'out-letter.pdf', made.letter.pdf)};
}
