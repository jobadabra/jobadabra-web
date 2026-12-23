// What "What we learned" on /admin/growth/app draws (admin/learned-card.js), from the count reports of shared/learned-report.js kept with the technical reports (90 days).
// So "1st application" is the first one an install reported within those days. telemetry_users leaves out our own builds and computers marked "not a user". Unknown is null, never 0.
import {LEARNED, RECORDS} from './learned-report.js';

const DAY = 86400000, LAST = 10, FEWEST = 5, PERIOD = 14, PERIODS = 6, CURVE = [1, 10, 30];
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
    if (!installs.has(row.install)) installs.set(row.install, {forms: new Map(), snapshots: [], active: row.day});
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

/** data.learned: {curve, installs (most forms first, never the install number), unknownForms}. */
export async function learnedData(env, now = new Date()) {
  const rows = (await env.STATS.prepare("SELECT install, kind, day, data FROM telemetry_users WHERE kind IN ('application', 'learning') ORDER BY day, at").all()).results || [];
  const installs = byInstall(rows);
  const curve = CURVE.map(at => {
    const reached = installs.map(one => one.forms[at - 1]).filter(form => form && aboutKnown(form));
    return {at, ...share(reached), installs: reached.length};
  });
  const views = installs.map(one => installView(one, now)).sort((a, b) => b.forms - a.forms);
  return {curve, installs: views.map((view, i) => ({label: `Install ${i + 1}`, ...view})), unknownForms: 0};   // every report carries an install number
}
