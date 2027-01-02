// The quiet line under a Focus row on the iPhone: what the Mac shows on that same row (jobadabra src/focus_items.py present, src/focus_waiting.py age_parts).
// Invariants: nothing of a message's or an e-mail's own words is here, only the job's facts, dates, counts and fixed words. Pure. Guard: test/unit/shared/focus-details.test.js.
import {missingOf, quietOf, YOURS, THEIRS, BOOKKEEPING} from './focus.js';

const DAY = 86_400_000, QUIET_DAYS = 3, STILL_DAYS = 14;
const LAST = {offer: 'they made an offer', book: 'they asked you to pick a time', lead: 'they wrote to you about a job', wrote: 'they wrote to you', rejected: 'they said no',
  feedback: 'they sent you feedback', asked: 'you asked for feedback', you: 'you wrote to them', booked: 'an interview was booked', interview: 'the interview'};
const CODES = {'Reply received': 'wrote', 'Recruiter lead': 'lead', Offer: 'offer', Rejected: 'rejected', 'Feedback received': 'feedback', 'Feedback requested': 'asked', Replied: 'you',
  'Interview scheduled': 'booked', Interviewing: 'interview'};
const FEEDBACK_SAYS = {feedback: 'One specific point can improve your next interview', feedback_review: 'Employer feedback, separate from AI guesses'};

const key = id => String(id || '').replaceAll('-', '');
const short = (value, most = 28) => { const said = String(value || '').replace(/\s+/g, ' ').trim(); return said.length <= most ? said : `${said.slice(0, most - 1).replace(/[ ,·(]+$/, '')}…`; };
const time = value => { const found = Date.parse(value || ''); return Number.isFinite(found) ? found : null; };
const dayIn = (moment, timeZone) => new Intl.DateTimeFormat('en-CA', {timeZone}).format(moment);
const words = (moment, timeZone, options) => new Intl.DateTimeFormat('en-GB', {timeZone, ...options}).format(moment).replace(',', '');
const shortDay = (moment, timeZone) => words(moment, timeZone, {day: 'numeric', month: 'short'});
const longDay = (moment, timeZone) => words(moment, timeZone, {weekday: 'short', day: 'numeric', month: 'short'});
const own = event => ['Backfill', 'Notion edit'].includes(event.source) || BOOKKEEPING.test(event.note || '');
const plural = count => `${count} ${count === 1 ? 'day' : 'days'}`;

/** What the application's records say, ready for the rules: its events in order with their times, and the days of its calls. */
function known(app, {applications, events, interviews}, timeZone) {
  const row = applications.find(one => key(one.id) === key(app)) || {};
  const history = events.filter(one => one.app_id && key(one.app_id) === key(app)).map(one => ({...one, time: time(one.at)})).sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  const calls = interviews.filter(one => one.app_id && key(one.app_id) === key(app)).map(one => {
    const day = String(one.at || one.created_at || '').slice(0, 10), made = time(one.created_at);
    return {day, reviewed: !!one.overall, moment: Math.max(time(day) ?? 0, made ?? 0)};
  }).sort((a, b) => (a.day < b.day ? 1 : -1));
  const seen = {day: '', reviewed: ''};
  for (const call of calls) {
    const day = time(call.day) === null ? '' : dayIn(time(call.day) + DAY / 2, 'UTC');
    if (day > seen.day) seen.day = day;
    if (call.reviewed && day > seen.reviewed) seen.reviewed = day;
  }
  return {row, history, seen, calls, timeZone};
}

/** The prep kit's words on an interview's row: ready, why it no longer fits, or what it will cover. */
function kit({row, history, calls, timeZone}) {
  const built = String(row.interview_prep || '');
  if (!built) return 'posting, kit and weak topics';
  const builtDay = built.slice(0, 10), at = built.length > 10 ? time(built) : null, call = calls.find(one => one.reviewed);
  if (call?.day && (at ? call.moment >= at : call.day >= builtDay)) return `Kit from ${shortDay(time(builtDay), 'UTC')} · your call on ${shortDay(time(call.day), 'UTC')} was reviewed since`;
  const booked = Math.max(...history.filter(one => one.kind === 'Interview scheduled' && one.time !== null).map(one => one.time), -Infinity);
  if (booked !== -Infinity && (at ? booked > at : dayIn(booked, timeZone) > builtDay)) return `Kit from ${shortDay(time(builtDay), 'UTC')} · the interview was booked or moved on ${shortDay(booked, timeZone)}`;
  return '✓ prep kit ready';
}

function facts(step, held, now) {
  const {row, history, seen, timeZone} = held, job = short(row.title, 40), kind = step.kind;
  if (['reply', 'book', 'offer'].includes(kind)) {
    const reached = row.reached_via || (/linkedin/.test(step.link) ? 'LinkedIn' : /mail\.google/.test(step.link) ? 'Email' : '');
    return [job, reached, short(row.salary), short(row.location)];
  }
  if (kind === 'still') return [job, short(row.salary), short(row.location)];
  if (kind === 'prepare') return [job, kit(held)];
  if (kind === 'review') return [job, 'import the recording or transcript'];
  if (kind === 'follow_up') {
    const last = history.filter(one => [...YOURS, ...THEIRS].includes(one.kind) && one.time !== null && !own(one)).at(-1);
    return [job, last ? `you wrote ${longDay(last.time, timeZone)}` : '', last ? `${plural(Math.floor((now - last.time) / DAY / 1))}, no reply` : ''];
  }
  if (kind === 'nudge') {
    const quiet = quietOf(history, seen, now, timeZone);
    return [job, row.stage, quiet >= QUIET_DAYS ? `no news for ${plural(quiet)}` : 'nothing booked'];
  }
  if (kind.startsWith('feedback')) return [job, FEEDBACK_SAYS[kind]];
  if (kind === 'which_job') return [step.line];   // the kind of the e-mail; its note is the mail's own words
  if (kind === 'details') return [job, `missing: ${missingOf(row, seen).join(', ')}`];
  if (kind === 'happened') { const at = time(step.interview_at); return [job, at === null ? '' : words(at, timeZone, {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})]; }
  return [step.line];
}

/** "Waiting 10 days · since 2 Dec · last: they wrote to you", '' for a row that waits on nothing or says its own days. */
function waited(step, held, events, now) {
  const {row, history, seen, timeZone} = held, kind = step.kind;
  if (['follow_up', 'prepare', 'apply'].includes(kind) || (kind === 'nudge' && quietOf(history, seen, now, timeZone) >= QUIET_DAYS)) return [];
  let since, code;
  if (['happened', 'review'].includes(kind)) { since = time(step.interview_at || row.next_interview); code = 'interview'; }
  else if (kind === 'which_job') { since = time(events.find(one => String(one.id) === step.event_id)?.at); code = 'wrote'; }
  else {
    const last = history.filter(one => one.time !== null && one.time <= now && !own(one)).at(-1);
    since = last?.time ?? null;
    code = last && (last.kind === 'Recruiter lead' ? 'lead' : ['offer', 'book'].includes(kind) ? kind : CODES[last.kind]);
  }
  if (since === null || since === undefined) return [];
  const days = Math.max(Math.round((time(dayIn(now, timeZone)) - time(dayIn(since, timeZone))) / DAY), 0);
  const age = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days < STILL_DAYS ? `Waiting ${days} days` : `Waiting ${Math.floor(days / 7)} weeks`;
  return [age, days > 1 ? `since ${shortDay(since, timeZone)}` : '', code ? `last: ${LAST[code]}` : ''];
}

/** -> the line of one step of Focus (`apply` keeps its own). `records`: {applications, events, interviews}. */
export function stepDetail(step, records, {now, timeZone = 'UTC'}) {
  const all = {applications: [], events: [], interviews: [], ...records};
  if (step.kind === 'apply') return step.line;
  const held = known(step.app, all, timeZone);
  return [...facts(step, held, now), ...waited(step, held, all.events, now)].filter(Boolean).join(' · ');
}
