// Flow health: how the app's key flows end (Connect Gmail, the Google sign-in, AI setup, CV, Tailor CV, Apply, Find jobs). The app sends one "flow" report when an attempt
// starts and one when it ends (public repo: desktop/lib/flow-health.js); this is the second check on the server, and the table on /admin/growth/app.
// Why (12 Dec 2026, owner, after a tester's Connect Gmail "got stuck": "any ability to detect inconsistent/unexpected behaviour of our app... even without the users reporting it to us?"):
// a flow that failed or hung left no trace outside the person's computer. Only fixed words, durations and a random attempt id are kept: never an address, a job, a CV or an error's text.
// Guard: test/unit/shared/flow-report.test.js.
import {esc} from './html.js';

/** flow id -> its name on the page and the steps it can stop at. The app's desktop/lib/flow-health.js FLOWS holds the same ids and steps. */
export const FLOWS = {
  setup: {label: 'Setup', steps: ['ai', 'cv', 'draft', 'hosted', 'extras'], rateOnly: true},   // the last two: older apps only. Told by setupAttempts below, not by flow reports; rateOnly: shared/flow-alert.js
  gmail: {label: 'Connect Gmail', steps: ['prepare', 'link', 'browser', 'consent', 'save']},
  google: {label: 'Google sign-in (Calendar)', steps: ['browser', 'consent', 'save']},
  ai: {label: 'AI setup', steps: ['install', 'sign-in', 'verify']},
  cv: {label: 'CV import', steps: ['convert', 'save', 'read']},
  tailor: {label: 'Tailor CV', steps: ['cv', 'posting', 'write', 'check', 'print']},
  letter: {label: 'Cover letter', steps: ['posting', 'write', 'print']},
  apply: {label: 'Apply in Chrome', steps: ['open', 'take', 'fill']},
  batch: {label: 'Apply to jobs (batch)', steps: ['prepare', 'start']},
  'batch-open': {label: 'Apply to jobs: first form opens', steps: ['press', 'open']},   // from the press until the hidden browser has the first form; an ok end's reason says whether kits were made first (ready, prepared)
  continue: {label: 'Continue an application', steps: ['press', 'open']},   // an ok end's reason: kept (its answers came back), fresh (there were none), running (already at work)
  check: {label: "After a site's check", steps: ['solved', 'fill']},   // from the moment the app sees that the person solved it, until the form fills on (ok) or the site asks again; how often a check is shown is the background flow's captcha-runtime
  cancel: {label: 'Cancel an application', steps: ['close', 'store']},
  dismiss: {label: 'Dismiss a job', steps: ['close', 'store']},
  background: {label: 'Apply in the background', steps: ['queue', 'fill', 'ready', 'send']},
  search: {label: 'Find jobs', steps: ['search', 'score']},
  kit: {label: 'Application kit', steps: ['draft']},
  mail: {label: 'Check Gmail', steps: ['read']},
  update: {label: 'App update', steps: ['check', 'download', 'verify', 'install', 'restart']},
  'update-check': {label: 'Looking for an update', steps: ['check'], severalOnly: 3},   // ok: a version offered (once), failed: at most one a day per install; shared/flow-alert.js severalOnly
  answer: {label: 'Save an answer', steps: ['save']},
  'linkedin-jobs': {label: 'Connect LinkedIn jobs', steps: ['sign-in', 'save']},
  notion: {label: 'Connect Notion', steps: ['connect']},
  telegram: {label: 'Connect Telegram', steps: ['press-start']},
  cloud: {label: 'Set up Always on (own GitHub)', steps: ['set-up']},
  'tg-cloud': {label: 'Set up the Telegram buttons', steps: ['set-up']},
  extension: {label: 'Connect the Chrome extension', steps: ['store', 'connect'], rateOnly: true},   // many people look at the store page and decide not to add it: only a fall in the rate is news
};
export const OUTCOMES = ['ok', 'failed', 'cancelled', 'handoff', 'abandoned'];
export const ID = /^[a-z][a-z0-9_-]{0,39}$/;   // a reason is the app's own code (its fixed list is the app's); a sentence, an address or a path never has this shape
const FIELDS = {
  flow: v => Object.hasOwn(FLOWS, v), act: v => ['start', 'end'].includes(v), attempt: v => /^[a-z0-9]{8}$/.test(v), route: v => ID.test(v),
  outcome: v => OUTCOMES.includes(v), reason: v => ID.test(v), seconds: v => Number.isInteger(v) && v >= 0 && v < 1e6,
  mailTold: v => v === true,   // this app's words say that we can see the e-mail address beside a report (shared/install-who.js)
  score: v => ['changed', 'same', 'not-rescored'].includes(v),   // Tailor CV only: what the fit score did
};
const STEPS = new Set(Object.values(FLOWS).flatMap(flow => flow.steps)), TRAIL = 10;
export const isStep = step => STEPS.has(step);
/** The last ten steps of an attempt as [step, seconds since the one before]; a step of no list is "other", a pair of another shape is left out. The same on a problem report (shared/problem-report.js). */
export const cleanTrail = trail => (Array.isArray(trail) ? trail : []).filter(pair => Array.isArray(pair) && FIELDS.seconds(pair[1])).slice(-TRAIL).map(([step, seconds]) => [isStep(step) ? step : 'other', seconds]);
const ENVELOPE = ['kind', 'at', 'install', 'version', 'platform', 'os', 'source'];

/** The report as it may be stored: its envelope and the listed fields, or null when it names no known flow, act and attempt. A reason of another shape is kept as "other". */
export function clean(item) {
  if (!['flow', 'act', 'attempt'].every(key => typeof item?.[key] === 'string' && FIELDS[key](item[key]))) return null;
  if (item.act === 'end' && !OUTCOMES.includes(item.outcome)) return null;
  const out = Object.fromEntries(ENVELOPE.filter(key => item[key] != null).map(key => [key, item[key]]));
  for (const [key, ok] of Object.entries(FIELDS)) if (item[key] != null && ok(item[key])) out[key] = item[key];
  if (item.act === 'end' && FIELDS.seconds(item.slept_s)) out.slept_s = item.slept_s;
  const trail = item.act === 'end' ? cleanTrail(item.trail) : [];
  if (trail.length) out.trail = trail;
  if (item.reason && !out.reason) out.reason = 'other';
  if (FLOWS[item.flow].steps.includes(item.step)) out.step = item.step;
  return out;
}

const SETUP_LIMIT_MS = 24 * 3600_000;
/**
 * Setup as attempts, one per install, from the steps the app already reports (kind "setup", the public repo's desktop/lib/setup-funnel.js): it starts at the first step after the welcome page, "done" is ok
 * however late, and 24 hours without it is not finished, at the furthest step. "Just looking" in the Leaving setup? question is the person's choice, any other answer is the reason.
 * Why here (12 Dec 2026, owner, asked via AskUserQuestion: "24 hours (Recommended)"): somebody who never opens the app again cannot report an end. The welcome page alone is no attempt: most of those are machines that opened the app once.
 */
async function setupAttempts(db, from, now) {
  const rows = (await db.prepare(`SELECT install, version, at, json_extract(data, '$.step') AS step, json_extract(data, '$.reason') AS reason FROM telemetry WHERE kind = 'setup' AND day >= ? ORDER BY at, rowid`).bind(from).all()).results || [];
  const {steps} = FLOWS.setup, byInstall = new Map();
  for (const {install, version, at, step, reason} of rows) {
    const entry = byInstall.get(install);
    if (!entry && !steps.includes(step) && step !== 'done') continue;
    const item = entry || {install, attempt: 'setup', flow: 'setup', version, at, began: at, outcome: null, step: null, reason: null, seconds: null};
    byInstall.set(install, item);
    if (item.outcome) continue;
    item.version = version;
    if (steps.indexOf(step) > steps.indexOf(item.step)) item.step = step;
    if (step === 'stopped' && ID.test(reason || '')) item.reason = reason;
    if (step === 'done') Object.assign(item, {outcome: 'ok', at});
  }
  return [...byInstall.values()].map(({began, ...item}) => {
    const limit = Date.parse(began) + SETUP_LIMIT_MS;
    if (item.outcome || now < limit) return {...item, reason: null};
    return {...item, at: new Date(limit).toISOString(), outcome: item.reason === 'looking' ? 'cancelled' : 'abandoned', reason: item.reason || 'not-finished'};
  });
}

/**
 * Every attempt since `from` (a day), one entry each: {install, attempt, flow, route, version, at, outcome, step, reason, seconds, platform, os, mailTold}. `outcome` is null while no end arrived. A flow that
 * finished after it was called abandoned sent two ends: the last one counts.
 */
export async function attempts(db, from, now = Date.now()) {
  const rows = (await db.prepare(`SELECT install, version, at, json_extract(data, '$.flow') AS flow, json_extract(data, '$.act') AS act, json_extract(data, '$.attempt') AS attempt,
      json_extract(data, '$.outcome') AS outcome, json_extract(data, '$.step') AS step, json_extract(data, '$.reason') AS reason, json_extract(data, '$.seconds') AS seconds, json_extract(data, '$.route') AS route,
      platform, json_extract(data, '$.os') AS os, json_extract(data, '$.mailTold') AS mailTold
    FROM telemetry WHERE kind = 'flow' AND day >= ? ORDER BY at, rowid`).bind(from).all()).results || [];
  const byAttempt = new Map();
  for (const {act, outcome, step, reason, seconds, at, version, platform, os, mailTold, ...row} of rows) {
    const key = `${row.install}|${row.attempt}`, entry = byAttempt.get(key) || {...row, version, at, outcome: null, step: null, reason: null, seconds: null, platform, os, mailTold: false};
    if (act === 'end') Object.assign(entry, {version, at, outcome, step, reason, seconds, platform, os, mailTold: !!mailTold});   // the end's version: an attempt cut off by a quit is told by the next start
    byAttempt.set(key, entry);
  }
  return [...[...byAttempt.values()].filter(entry => Object.hasOwn(FLOWS, entry.flow) && entry.flow !== 'setup'), ...await setupAttempts(db, from, now)];
}

/**
 * Did this attempt do its job? A background form filled up to the person's own questions did (the app hands it over with this code only when something was filled in, its lib/apply-flow-watch.js).
 * Why (21 Dec 2026, owner, on "Apply in the background is broken": 4 of its 5 forms were filled and waited for the person): the card and the alert count such a form as worked, by this one rule.
 */
export const worked = item => item.outcome === 'ok' || (item.flow === 'background' && item.outcome === 'handoff' && item.step === 'fill' && item.reason === 'incomplete-or-uncertain');

/**
 * One row per flow, most broken first: its attempts by outcome, the share that worked (ok of ok + failed + abandoned; null with none of them), where the bad ones stopped, and where the
 * hand-offs ended. Why (18 Dec 2026, coordinator 27, when the app counted a filled form handed to the person as a hand-off): a hand-off never opens an alert, so a rise in one reason shows here.
 */
export function summarize(list) {
  const byFlow = new Map();
  for (const item of list) {
    const row = byFlow.get(item.flow) || {flow: item.flow, started: 0, installs: new Set(), ok: 0, failed: 0, cancelled: 0, handoff: 0, abandoned: 0, open: 0, stops: new Map(), handed: new Map()};
    row.started++; row.installs.add(item.install); row[worked(item) ? 'ok' : item.outcome || 'open']++;
    const place = ['failed', 'abandoned'].includes(item.outcome) ? row.stops : item.outcome === 'handoff' ? row.handed : null;
    if (place) {
      const key = [item.step, item.reason || (item.outcome === 'abandoned' ? 'no-answer' : 'other')].filter(Boolean).join(': '), stop = place.get(key) || {at: key, n: 0, versions: new Set()};
      stop.n++; stop.versions.add(item.version); place.set(key, stop);
    }
    byFlow.set(item.flow, row);
  }
  return [...byFlow.values()].map(row => {
    const judged = row.ok + row.failed + row.abandoned;
    return {...row, installs: row.installs.size, rate: judged ? row.ok / judged : null,
      stops: listed(row.stops), handed: listed(row.handed)};
  }).sort((a, b) => (b.failed + b.abandoned) - (a.failed + a.abandoned) || b.started - a.started);
}

const listed = places => [...places.values()].map(stop => ({...stop, versions: [...stop.versions]})).sort((a, b) => b.n - a.n);

/** The card on /admin/growth/app; nothing while no app sends flow reports. */
export function flowCard(rows) {
  if (!rows?.length) return '';
  const num = n => n || '<span class="muted">0</span>';
  const places = list => list.slice(0, 3).map(stop => `${esc(stop.at)} ×${stop.n} <small>(${esc(stop.versions.join(', '))})</small>`).join('<br>') || '–';
  const body = rows.map(row => `<tr><td style="white-space:nowrap">${esc(FLOWS[row.flow].label)}</td><td><b>${row.rate == null ? '–' : `${Math.round(100 * row.rate)}%`}</b></td><td style="white-space:nowrap">${row.started} <span class="muted">(${row.installs} install${row.installs === 1 ? '' : 's'})</span></td><td>${num(row.ok)}</td>
    <td>${num(row.failed)}</td><td>${num(row.abandoned)}</td><td>${num(row.cancelled)}</td><td>${num(row.handoff)}</td><td>${num(row.open)}</td>
    <td class="muted">${places(row.stops)}</td><td class="muted">${places(row.handed)}</td></tr>`).join('');
  return `<section class="card" id="flow-health" style="margin-bottom:12px"><h2>🩺 Flow health</h2><small class="muted">what people started in the app and how it ended. Worked % leaves out what the person cancelled, has to finish themselves, or is still running; a background form filled up to the person's questions worked</small>
<div class="scroll" style="overflow-x:auto"><table style="min-width:1180px"><tr><th>Flow</th><th>Worked %</th><th>Started</th><th>Worked</th><th>Failed</th><th>Hung or quit</th><th>Cancelled</th><th>Handed over</th><th>Running</th><th>Stopped at</th><th>Handed over at</th></tr>${body}</table></div></section>`;
}
