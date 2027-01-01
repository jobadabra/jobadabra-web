// Problems the app notices by itself: a state that cannot be, a press that stays silent, a person who struggles. The app sends one "problem" report per attempt and cause; this is the second check
// on the server and the rows of the Problems card on /admin/growth/app (admin/problems-card.js). The alert is shared/problem-alert.js.
// Why (21 Dec 2026, owner: "detect all bugs/failures/problems/errors on every installation and act on them before user stop using the app"): 1 of the 18 bugs of that day's live test was known without a person telling us.
// Only fixed words, whole numbers and a random attempt id are kept: never a job, an address, a question, an answer or an error's text.
// The report's own kind is "problem", so which of the three kinds of signal it is travels as `signal`. Guard: test/unit/shared/problem-report.test.js.
import {FLOWS, ID, cleanTrail, isStep} from './flow-report.js';
import {stopWords} from './flow-words.js';

export const SIGNALS = ['state', 'silent', 'struggle'];
/** A state that cannot be: the check's id -> what it saw, as the owner reads it. */
export const CHECKS = {
  'ready-open-question': 'Ready to send has an open question',
  'two-states': 'Jobs and Applying disagree about one job',
  'sent-asked-no-press': '"Was it sent?" asked, Submit was never pressed',
  'step-without-page': 'A step needs a page that is closed',
  'counter-rows': 'A tab counts other than its rows',
  'cancelled-returns': 'A cancelled application came back',
  'kept-missing': 'A filled form was not kept',
  'live-clicks-dropped': 'Three clicks in a row in the live preview never reached the form',   // the app's desktop/lib/press-log.js; code: why the third was dropped
  'check-after-none': 'A robot check appeared right after the page was said to have none',   // the app's desktop/lib/check-resume.js heldAfterNone
  'review-unread': 'An answer on a filled form could not be read',
  'send-refused': 'The form refused a Send',
  'filling-nobody': 'A job is in Filling, nothing works on it',
  'answer-not-asked': 'An answer is wanted that the form does not ask for',
  'declaration-worded': 'Saved declarations worded by our AI were set aside',   // apps 0.9.105 to 0.9.112 wrote them; once per install, `n` = how many lines no longer fill a form
  'list-old': 'The job list on screen was old for more than 5 minutes',   // A342: Notion or the network did not answer; `seconds` = how long, `n` = the tries to read it again
  'own-browser-move': 'A job at a robot check did not move to Jobadabra\'s own browser',   // the app's desktop/lib/own-browser-wiring.js (jobadabra #5420); code: not-opened, refused-move, less, refused
  'sent-unknown-long': '"Was it sent?" has stood for more than a day',   // A159: four jobs asked it for days; the app will report it (jobadabra #5178, desktop/lib/unknown-settle.js)
};
/** The buttons that start work in the app: id -> its name. The four side panels stand here too (a struggle with code "circle": the same panel opened and closed 3 times in a minute; the app, desktop/renderer/pages/panel-watch.js). */
export const BUTTONS = {apply: 'Apply', continue: 'Continue', answer: 'Answer', use: 'Use', send: 'Send', cancel: 'Cancel', stop: 'Stop', update: 'Update',
  'panel-job': 'The job panel', 'panel-session': 'The application panel', 'panel-review': 'The review panel', 'panel-notices': 'The notices panel'};
export const ATTEMPT = /^[a-z0-9]{8}$/;
const whole = v => Number.isInteger(v) && v >= 0 && v < 1e6, word = v => typeof v === 'string' && ID.test(v), plain = v => typeof v === 'string' && /^[\w.+-]{1,64}$/.test(v);
const ENVELOPE = {at: v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]{5,12}Z$/.test(v) && !Number.isNaN(Date.parse(v)), install: v => typeof v === 'string' && /^[\w-]{8,64}$/.test(v), version: plain, platform: plain, os: plain, source: plain};

/** The report as it may be stored, or null when it names no known signal, no known check (for a state), or has no usable time, install or version. */
export function clean(item) {
  if (!SIGNALS.includes(item?.signal) || !['at', 'install', 'version'].every(key => ENVELOPE[key](item[key]))) return null;
  const state = item.signal === 'state';
  if (state && !(typeof item.check === 'string' && Object.hasOwn(CHECKS, item.check))) return null;
  const out = {kind: 'problem', ...Object.fromEntries(Object.entries(ENVELOPE).filter(([key, ok]) => ok(item[key])).map(([key]) => [key, item[key]])), signal: item.signal};
  if (state) out.check = item.check;
  if (item.code != null && item.code !== '') out.code = word(item.code) ? item.code : 'other';
  if (item.button != null) out.button = typeof item.button === 'string' && Object.hasOwn(BUTTONS, item.button) ? item.button : 'other';
  if (typeof item.flow === 'string' && Object.hasOwn(FLOWS, item.flow)) out.flow = item.flow;
  if (out.flow ? FLOWS[out.flow].steps.includes(item.step) : isStep(item.step)) out.step = item.step;
  if (typeof item.attempt === 'string' && ATTEMPT.test(item.attempt)) out.attempt = item.attempt;
  for (const key of ['seconds', 'n']) if (whole(item[key])) out[key] = item[key];
  if (['sqlite', 'notion'].includes(item.store)) out.store = item.store;
  const trail = cleanTrail(item.trail);
  if (trail.length) out.trail = trail;
  return out;
}

const CAUSE = ['version', 'check', 'signal', 'button', 'flow', 'step', 'code'];
/** One cause = the check (else the signal with its button or flow) + step + code + app version. */
export const causeOf = item => CAUSE.map(field => (field === 'flow' && (item.check || item.button) ? '' : item[field] || '')).join('|');
/** What was seen, without where it stopped: a second report of one attempt with a better code is still the same news. */
export const seenOf = cause => cause.split('|').slice(0, CAUSE.indexOf('step')).join('|');
/** The fields of a cause back from its key. */
export const causeFields = cause => Object.fromEntries(cause.split('|').map((value, i) => [CAUSE[i], value]));

/** A struggle's code -> what the person did (the app's own counts: desktop/renderer/pages/panel-watch.js CIRCLE, press-watch.js REPEAT). Why (22 Dec 2026, via coordinator 27): "somebody struggled · circle" said nothing a person understands. */
const STRUGGLED = {circle: 'was opened and closed 3 times in a minute', repeat: 'was pressed 3 times in 30 seconds'};
/** What was seen, in plain words. */
export function titleOf({check, signal, button, flow, code}) {
  if (check) return CHECKS[check];
  const what = button ? BUTTONS[button] || 'Another button' : flow ? FLOWS[flow].label : 'A press';
  if (signal === 'struggle' && Object.hasOwn(STRUGGLED, code || '')) return `${what} ${STRUGGLED[code]}`;
  return {silent: `${what}: a press got no answer`, struggle: `${what}: somebody struggled`}[signal];
}
/** Why a "Was it sent?" still stands (the app's desktop/lib/unknown-settle.js), in plain words; `n` = hours since Gmail was last read. Why (23 Dec 2026, via coordinator 27): "📍 day" said nothing. */
const STANDS = {
  'gmail-off': () => 'Gmail is not connected, or its checks are off',
  'gmail-old': n => `Gmail has not been read on this computer for ${n >= 48 ? `${Math.floor(n / 24)} days` : 'more than a day'}`,
  'gmail-never': () => 'Gmail has never been read on this computer',
  'not-settled': () => 'The answer could not be saved, twice in a row',
  'earlier-end': () => 'The job was already closed before (rejected, withdrawn or no response)',
  day: () => 'This version reports it before it checks Gmail; it may be settled by now',   // apps up to 0.9.98
};
/** Why a job list stayed old, in plain words; `n` = the tries to read it again, left out where the reader has no report at hand (an issue's title). */
const listOld = (code, n) => [code === 'no-answer' ? 'It could not be read again although the computer was online' : '', n > 0 ? `tried ${n} time${n === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
/** Where and why, in plain words with the codes beside them; '' when the report named neither. */
export const whereOf = ({step, code, check, n}) => (check === 'list-old' ? listOld(code, n) : check === 'declaration-worded' ? (n > 0 ? `${n} line${n === 1 ? '' : 's'} no longer used to fill forms` : '') : check === 'sent-unknown-long' && Object.hasOwn(STANDS, code || '') ? STANDS[code](n) : code && !Object.hasOwn(STRUGGLED, code) ? stopWords([step, code].filter(Boolean).join(': ')) : step || '');

/** Every problem report received since `from` (a day), oldest first. */
export async function reports(db, from) {
  const rows = (await db.prepare("SELECT data FROM telemetry WHERE kind = 'problem' AND day >= ? ORDER BY at, rowid").bind(from).all()).results || [];
  return rows.map(row => JSON.parse(row.data));
}

/** The steps before the problem that were seen most often, with the seconds of their newest report; [] with none. */
function usualTrail(list) {
  const paths = new Map();
  for (const {trail} of list) {
    if (!trail) continue;
    const path = trail.map(([step]) => step).join(' ');
    paths.set(path, {n: (paths.get(path)?.n || 0) + 1, trail});
  }
  return [...paths.values()].sort((a, b) => b.n - a.n)[0]?.trail || [];
}

/**
 * One row per cause since `from`, most installs first: {cause, title, where, version, installs, times, first, last, seconds: the longest, trail, people}.
 * `people` = the feedbacks a person sent from one of its attempts; null when they could not be read.
 */
export async function causes(db, from) {
  const byCause = new Map();
  for (const item of await reports(db, from)) byCause.set(causeOf(item), [...(byCause.get(causeOf(item)) || []), item]);
  if (!byCause.size) return [];
  const told = await db.prepare("SELECT attempt, COUNT(*) AS n FROM feedback WHERE attempt != '' GROUP BY attempt").all().then(({results}) => new Map((results || []).map(row => [row.attempt, row.n])), () => null);
  return [...byCause].map(([cause, list]) => {
    const fields = causeFields(cause), attempts = new Set(list.map(item => item.attempt).filter(Boolean));
    return {cause, title: titleOf(fields), where: whereOf({...fields, n: list.at(-1).n}), version: fields.version, installs: new Set(list.map(item => item.install)).size, times: list.length, first: list[0].at, last: list.at(-1).at,
      seconds: Math.max(0, ...list.map(item => item.seconds || 0)), trail: usualTrail(list), people: told && [...attempts].reduce((sum, attempt) => sum + (told.get(attempt) || 0), 0)};
  }).sort((a, b) => b.installs - a.installs || b.times - a.times || b.last.localeCompare(a.last));
}
