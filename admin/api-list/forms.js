// Forms filled on our servers (Ready to send): /api/ready/*, dispatched in api/ready.js.
import {row} from './row.js';
import {answer, list, object, text, number} from '../../shared/shape.js';

const on = 'READY_TO_SEND';
const ready = (methods, sub, cls, who, does, takes, out, extra = {}) => row(methods, `/api/ready/${sub}`, cls, who, does, {file: 'api/ready.js', fn: 'ready', in: takes, out, on, ...extra});
const phone = (methods, sub, does, takes, out, flag = 'READY_TO_SEND, READY_PHONE') => row(methods, `/api/ready/phone/${sub}`, 'phone', 'phoneweb iphone', does, {file: 'api/ready-phone.js', fn: 'phone', in: takes, out, on: flag});

export const FORMS = [
  ready('GET POST', 'batch', 'app', 'desktop cloud', ["The app sends tonight's forms; the cloud run reads them.", {GET: 'The cloud run reads tonight\'s forms.', POST: 'The app sends tonight\'s forms.'}], 'night, task?, run?, fillAt?, jobs [{id, url, title, company, fit, kit, letter, cv}], contact, facts, ai?, named?', 'batch, queued; or jobs, contact, facts'),
  ready('POST', 'run', 'app', 'desktop', 'Starts the queued batch now.', 'task?', 'unknown'),
  ready('POST', 'result', 'app', 'cloud', "A cloud run reports one form's outcome.", 'job, state, filled, left, humanCheck?, wall?, ms, costMicro', 'stop, dropped?'),
  ready('POST', 'progress', 'app', 'cloud', 'The step a form is on; the answer says if it was stopped.', 'job, step, n', 'stop'),
  ready('POST', 'ai', 'app', 'cloud', 'One AI call for the answers of a form.', 'messages, system?, max_tokens?, output_config?', "the model's answer"),
  ready('POST', 'reserve', 'app', 'cloud', "Takes a form's one allowed press of Submit before pressing.", 'job, ...', 'unknown'),
  ready('POST', 'press', 'app', 'cloud', 'A held form says what happened to the press, or that a robot check appeared.', 'job, state, confirmed?, check?', 'ok'),
  ready('PUT GET', 'video', 'app', 'cloud desktop', ["Keeps, or plays, the video of one form's fill.", {PUT: 'Keeps the video of one form\'s fill.', GET: 'Plays the video of one form\'s fill.'}], 'job, secs, the video file', 'bytes; or the video'),
  ready('PUT GET', 'handoff', 'app', 'cloud desktop', ['Keeps, or gives, what "Open in my browser" needs.', {PUT: 'Keeps what "Open in my browser" needs.', GET: 'Gives what "Open in my browser" needs.'}], 'job, a file', 'the hand-off'),
  ready('GET', 'live', 'app', 'desktop website', 'Watch and use a form held open, live.', 'job', 'a live view'),
  ready('GET', 'net', 'app', 'iphone', "Uses the phone's mobile network as a held form's way out.", 'job', 'a live connection', {on: 'READY_PHONE_NET'}),
  ready('GET', 'held', 'app', 'desktop', 'What the newest run still holds open.', 'job?', 'unknown'),
  ready('POST', 'link', 'app', 'desktop', "Asks for a short-lived link to one form's live view.", 'job', 'a link'),
  ready('POST', 'again', 'app', 'desktop', '"Fill again" for one form.', 'job', 'batch, joined?'),
  ready('GET POST', 'form', 'app', 'desktop', ['What became of a form held for its person, or that our copy can go.', {GET: 'Says what became of a form held for its person.', POST: 'Says that our copy of a held form can go.'}], 'job; or job, done', 'the state of the form'),
  ready('POST', 'lock', 'app', 'desktop', 'The computer takes, renews or gives back a job so it is never sent twice.', 'do, job, turn?, sent?', 'unknown'),
  ready('POST', 'send', 'app', 'desktop', 'The computer asks the one Send record before it presses, and tells it how the press ended.', 'do, press, names?, job?, by?, turn?, how?, sent?', 'ok, until?, why?, presses?',
    {shape: {POST: {in: object({do: text, press: text, names: list(text), job: text, by: text, turn: number, how: text, sent: {type: 'boolean'}}, ['do']), out: answer({until: text, why: text, presses: list(object({press: text, state: text, where: text, word: text, at: text}))}, ['ok'])}}}),
  ready('POST', 'takeback', 'app', 'desktop', 'The app does a scheduled run itself after all.', 'run, task', 'who runs it'),
  ready('GET', 'runs', 'app', 'desktop', 'What the servers did while the computer slept.', 'since', 'runs'),
  ready('GET PUT DELETE', 'consent', 'app', 'desktop', ["The person's yes to their application data being on our servers, or taking it back.", {GET: 'Reads whether the person agreed to their application data being on our servers.', PUT: 'Records the person\'s yes, or changes it.', DELETE: 'Takes the yes back.'}], 'version, copy?', 'open, agreed, agreedAt, auto, copy', {file: 'api/ready-consent.js', fn: 'consent'}),
  ready('POST', 'stop', 'app', 'desktop', 'Stops one form or a whole batch.', 'job?, task?, run?, turn?', 'stopped'),
  ready('POST', 'done', 'app', 'desktop', "Deletes one form's data.", 'job', 'cleared'),
  ready('POST', 'submitted', 'app', 'desktop website', '"I submitted it" for one form.', 'job', 'ok'),
  ready('GET', 'state', 'app', 'desktop website', "The last night's forms and how each went.", 'night?', 'batch, jobs [{job, host, state, filled, ...}]'),
  ready('GET', 'report', 'app', 'desktop', 'Counts per night: prepared, reached, complete, submitted.', 'nothing', 'nights'),
  ready('POST', 'reads', 'app', 'desktop', 'The app collects what the cloud read from pages, and Submit outcomes.', 'nothing', 'reads, submits'),
  ready('DELETE', 'data', 'app', 'desktop', 'Deletes everything kept for Ready to send.', 'nothing', 'receipt'),
  ready('GET DELETE', 'caught', 'app', 'owner', ['What the practice form received in test runs.', {GET: 'What the practice form received in test runs.', DELETE: 'Removes what the practice form received.'}], 'nothing', 'presses, jobs, costUsd'),
  ready('GET', 'hold', 'app', 'owner', 'The record of a held-form trial run.', 'nothing', 'form'),
  ready('GET POST', 'form/{job}', 'public', 'cloud', ['A made-up practice application form for test runs; no employer gets it.', {GET: 'Shows a made-up practice application form; no employer gets it.', POST: 'Takes the filled practice form.'}], 'form fields', 'a web page', {file: 'api/ready-form.js', fn: 'catchingForm'}),
  phone('POST', 'open', 'The phone opens its link to a held form.', 'the link', 'unknown'),
  phone('GET', 'form', 'The held form as the phone page shows it.', 'nothing', 'the form'),
  phone('POST', 'again', 'Starts the phone page over for a held form.', 'unknown', 'unknown'),
  phone('POST', 'said', 'The person says whether they sent it.', 'sent', 'ok'),
  phone('GET', 'live', 'Live view of the held form on the phone.', 'nothing', 'a live view'),
  phone('GET', 'net', "The iPhone app lends its mobile network to its own form.", 'nothing', 'a live connection', 'READY_TO_SEND, READY_PHONE, the phone-app switch'),
  phone('GET', 'app', 'Asks whether the page may offer the iPhone app.', 'nothing', 'ok', 'READY_TO_SEND, READY_PHONE, the phone-app switch'),
];
