// Three alerts about applying, to the owner, one message each until it is over (shared/reliability.js numbers, shared/reliability-problems.js reports). Real users only, counts and fixed words only.
//   held      an answer of ours was held back before it reached a form, in the last 24 h. Told again only after a day with none.
//   checks    a new app version stops at a site check 20 points more often than the ones before, with 10 applications from 3 installations on each side. Once a version.
//   learned   10 forms in a row of one installation used AI answers and nothing was learned. Told again only after nobody has such a run.
// Why (owner, 23 Dec 2026, on the drawn messages): approved words; no "back to normal" message was drawn, so none is sent.
// Guard: test/unit/shared/reliability-alert.test.js.
import {alertOwner} from './notify-send.js';
import {applicationRows, jobsOf} from './reliability-problems.js';
import {versionChecks} from './reliability.js';
import {checksCard, heldCard, nothingLearnedCard} from './owner-cards.js';

const DAY = 86400_000, STATE = 'reliability:alerts', RISE = 0.2, MIN_APPLICATIONS = 10, MIN_INSTALLS = 3, IN_A_ROW = 10;
const older = (a, b) => String(a).localeCompare(String(b), 'en', {numeric: true});

/** The forms with a held answer among these jobs: {forms, reasons, version} or null. Pure. */
export function heldOf(jobs) {
  const held = jobs.filter(job => job.problems?.includes('held') || Object.values(job.held || {}).some(Boolean));
  if (!held.length) return null;
  return {forms: held.length, reasons: ['our_mark', 'old_date'].filter(reason => held.some(job => job.held?.[reason])), version: held.map(job => job.version).sort(older).at(-1)};
}

/** The newest version against all before it: {version, after: {stopped, of}, before: {stopped, of}} when both are large enough, else null. `rows`: [version, applications, stopped, installs]; `all`: the installs of the older ones. Pure. */
export function checkRise({versions, before}) {
  const newest = [...versions].filter(row => row[0]).sort((a, b) => older(a[0], b[0])).at(-1);
  if (!newest || !before) return null;
  const [version, of, stopped, installs] = newest;
  if (of < MIN_APPLICATIONS || installs < MIN_INSTALLS || before.of < MIN_APPLICATIONS || before.installs < MIN_INSTALLS) return null;
  return stopped / of - before.stopped / before.of >= RISE - 1e-9 ? {version, after: {stopped, of}, before: {stopped: before.stopped, of: before.of}} : null;
}

/** The installations whose latest forms with AI answers, 10 or more in a row, taught nothing: {installs, last} or null. A form that does not say what was learned neither breaks nor adds. Pure. */
export function nothingLearned(jobs) {
  const runs = new Map();
  for (const job of [...jobs].sort((a, b) => String(a.first).localeCompare(String(b.first)))) {
    if (!(job.from?.ai > 0) || !job.learned) continue;
    const some = Object.values(job.learned).some(Boolean), run = runs.get(job.install) || {n: 0};
    runs.set(job.install, some ? {n: 0} : {n: run.n + 1, last: job.last});
  }
  const long = [...runs.values()].filter(run => run.n >= IN_A_ROW);
  return long.length ? {installs: long.length, last: long.map(run => run.last).sort().at(-1)} : null;
}

/** The five-minute tick. A state is kept only once the switchboard took the message. Returns the kinds told. */
export async function tick(env, now = new Date(), fetcher = fetch) {
  if (!env.STATS || !env.WAITLIST) return [];
  const saved = await env.WAITLIST.get(STATE) || '{}', state = JSON.parse(saved), told = [];
  const rows = await applicationRows(env, now, {days: 90}), day = new Date(now.getTime() - DAY).toISOString();
  const send = async (kind, card) => {
    const sent = await alertOwner(env, 'applying-reliability', {text: card.text, html: true, level: 'problem', fetcher, now});
    if (sent && (sent.sent || sent.via === 'switchboard')) { told.push(kind); return true; }
    return false;
  };
  const held = heldOf(jobsOf(rows.filter(row => String(row.at) > day)));
  if (!held) delete state.held; else if (!state.held && await send('held', heldCard(held))) state.held = true;
  const learned = nothingLearned(jobsOf(rows));
  if (!learned) delete state.learned; else if (!state.learned && await send('learned', nothingLearnedCard(learned))) state.learned = true;
  const checks = await versionChecks(env, now, fetcher).catch(error => { console.log(`reliability alert: ${error.message}`); return null; });
  const rise = checks && checkRise(checks);
  if (rise && state.checks !== rise.version && await send('checks', checksCard(rise))) state.checks = rise.version;
  if (JSON.stringify(state) !== saved) await env.WAITLIST.put(STATE, JSON.stringify(state));
  return told;
}
