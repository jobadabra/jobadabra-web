// What "What we learned" on /admin/growth/app draws (admin/learned-card.js), from the count reports of shared/learned-report.js kept with the technical reports (90 days).
// An install counts on the 1st/10th/30th line only when nothing shows it had forms before the reports held (a long-time user's form is never its "1st"). telemetry_users leaves out our own builds and computers marked "not a user". Unknown is null, never 0.
import {hashed} from '../api/pool.js';
import {LEARNED, RECORDS} from './learned-report.js';
import {KEEP_DAYS} from './telemetry.js';

const DAY = 86400000, LAST = 10, FEWEST = 5, PERIOD = 14, PERIODS = 6, CURVE = [1, 10, 30], EDGE = 7;
const dayOf = (now, back) => new Date(now.getTime() - back * DAY).toISOString().slice(0, 10);
const sum = values => { const known = values.filter(value => Number.isInteger(value)); return known.length ? known.reduce((a, b) => a + b, 0) : null; };
const aboutKnown = form => Number.isInteger(form.about?.profile) && Number.isInteger(form.about?.needed);
const share = forms => ({part: sum(forms.map(form => form.about.profile)) || 0, whole: forms.reduce((n, form) => n + form.about.profile + form.about.needed, 0)});

/** One entry per install: its forms in the order they were first reported (a later report of the same job replaces what it names) and its daily snapshots. */
function byInstall(rows) {
  const installs = new Map();
  for (const row of rows) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }
    if (!installs.has(row.install)) installs.set(row.install, {install: row.install, forms: new Map(), snapshots: [], active: row.day});
    const one = installs.get(row.install);
    one.active = row.day;
    if (row.kind === 'learning') { one.snapshots.push({...data, day: row.day}); continue; }
    const before = one.forms.get(data.job);
    one.forms.set(data.job, {...before, ...data, day: before?.day || row.day, last: row.day});
  }
  return [...installs.values()].map(one => ({...one, forms: [...one.forms.values()]}));
}

const total = held => (held && RECORDS.every(key => Number.isInteger(held[key])) ? RECORDS.reduce((n, key) => n + held[key], 0) : null);

function periodsOf(one, now) {
  const periods = [];
  for (let back = PERIODS; back >= 1; back--) {
    const from = dayOf(now, back * PERIOD - 1), to = dayOf(now, (back - 1) * PERIOD);
    const within = entry => entry.day >= from && entry.day <= to;
    const forms = one.forms.filter(within), held = total(one.snapshots.filter(within).filter(each => each.held).at(-1)?.held);
    if (periods.length || forms.length || held !== null) periods.push({from, ...share(forms.filter(aboutKnown)), held});
  }
  return periods;
}

function installView(one, now) {
  const about = one.forms.filter(aboutKnown).slice(-LAST), periods = periodsOf(one, now);
  const recent = one.forms.filter(form => form.last >= dayOf(now, PERIOD - 1));
  const snapshot = key => one.snapshots.filter(each => each[key] !== undefined).at(-1)?.[key];
  const held = snapshot('held');
  return {forms: one.forms.length, active: one.active,
    strength: about.length >= FEWEST ? {...share(about), forms: about.length} : null,
    trend: periods.filter(each => each.whole).map(({part, whole}) => ({part, whole})),
    held: held ? Object.fromEntries(RECORDS.map(key => [key, held[key] ?? null])) : null, open: snapshot('open') ?? null,
    growth: Object.fromEntries(LEARNED.map(key => [key, sum(recent.map(form => form.learned?.[key]))])),
    waste: {again: sum(recent.map(form => form.about?.again)), had: sum(recent.map(form => form.about?.had)), corrected: sum(recent.map(form => form.corrected))},
    periods};
}

const older = (a, b) => String(a).localeCompare(String(b), undefined, {numeric: true}) < 0;

/**
 * The installs whose first kept count report is their first form. Left out: one that ran a version older than any that sends counts, one with a fill record from before,
 * and one already reporting at the edge of the days kept (its older reports are gone). Only data already held is read.
 */
async function fromTheStart(env, installs, sends, now) {
  const seen = (await env.STATS.prepare('SELECT install, version, MIN(day) AS day FROM telemetry_users GROUP BY install, version').all()).results || [];
  const cards = new Map(((await env.STATS.prepare("SELECT install, MIN(day) AS day FROM fill_cards WHERE source = 'user' AND install != '' GROUP BY install").all()).results || []).map(row => [row.install, row.day]));
  const edge = dayOf(now, KEEP_DAYS - EDGE);
  const whole = await Promise.all(installs.map(async one => {
    const own = seen.filter(row => row.install === one.install), card = cards.get(await hashed(env, one.install)), first = one.forms[0]?.day;
    return Boolean(first) && own.every(row => !older(row.version, sends) && row.day > edge) && !(card && card < first);
  }));
  return installs.filter((_, i) => whole[i]);
}

/** data.learned: {curve, curveLeftOut, installs (most forms first, never the install number), unknownForms}. */
export async function learnedData(env, now = new Date()) {
  const rows = (await env.STATS.prepare("SELECT install, kind, day, version, data FROM telemetry_users WHERE kind IN ('application', 'learning') ORDER BY day, at").all()).results || [];
  const installs = byInstall(rows);
  const sends = rows.map(row => row.version).reduce((low, version) => (low && older(low, version) ? low : version), '');
  const started = await fromTheStart(env, installs, sends, now);
  const curve = CURVE.map(at => {
    const reached = started.map(one => one.forms[at - 1]).filter(form => form && aboutKnown(form));
    return {at, ...share(reached), installs: reached.length};
  });
  const views = installs.map(one => installView(one, now)).sort((a, b) => b.forms - a.forms);
  return {curve, curveLeftOut: installs.filter(one => one.forms.length).length - started.length, installs: views.map((view, i) => ({label: `Install ${i + 1}`, ...view})), unknownForms: 0};   // every report carries an install number
}
