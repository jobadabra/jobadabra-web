// Focus's three lists for a moved account, as the Mac draws them (jobadabra desktop/renderer/phone-board.js, jobs-view.js): Your move, Waiting on them, Suggestions.
// Pure: records in, lists out. Words are the Mac's own. Each conversation is in one list only; one with no item of its own is Your move when they wrote last, else Waiting.
// Guard: test/unit/shared/focus-cases.test.js (the cases the Mac's test reads too).
import {focusItems} from './focus.js';

const MOVE = ['offer', 'book', 'reply', 'prepare', 'follow_up'], MOST = {yourMove: 20, waiting: 20, suggestions: 30};
const YOURS = ['Replied'], THEIRS = ['Reply received', 'Recruiter lead', 'Offer', 'Interview scheduled', 'Rejected', 'Confirmation received', 'Feedback received'];
const TALKING = ['Screening', 'Interview scheduled', 'Interviewing', 'Offer'];
const OVER = ['Rejected', 'Withdrawn', 'No response', 'Closed', 'Dismissed'];
const APPLIED = ['Applied', 'Confirmation received'], LEAD = 'Recruiter lead';
const BOOKKEEPING = /First event for an application tracked before the ledger|Already talking to the recruiter when tracked/i;
const key = id => String(id || '').replaceAll('-', '');
const https = url => /^https:\/\//.test(url || '');

/** Did it find the person (jobadabra desktop/renderer/origin.js): the row's own Origin, else its first contact. */
function inbound(row, kinds) {
  const column = String(row.origin || '').trim().toLowerCase(), note = String(row.notes || '').trimStart();
  if (column === 'inbound' || column === 'outbound') return column === 'inbound';
  const applied = kinds.findIndex(kind => APPLIED.includes(kind));
  if (applied >= 0 && kinds.includes(LEAD) && applied < kinds.indexOf(LEAD)) return false;
  if (row.stage === LEAD || kinds.includes(LEAD) || note.startsWith('Recruiter message (')) return true;
  return !note.startsWith('Logged from a paste (') && ['LinkedIn', 'Phone'].includes(String(row.source || '').trim());
}

function day(moment, now, timeZone) {
  const year = value => new Intl.DateTimeFormat('en-GB', {timeZone, year: 'numeric'}).format(value);
  return new Intl.DateTimeFormat('en-GB', {timeZone, day: 'numeric', month: 'short', ...(year(moment) === year(now) ? {} : {year: 'numeric'})}).format(moment);
}

// Why a job is not eligible stays on the computer.
function nextStep(row) {
  const said = String(row.next_step || '');
  if (/kit ready/i.test(said) || said.startsWith('⛔ Not eligible') || !said) return '';
  return said.length > 60 ? `${said.slice(0, 59).trimEnd()}…` : said;
}

const opens = (link, label, job) => [...(https(link) && label ? [{does: 'link', text: label, link}] : []), ...(https(job) && job !== link ? [{does: 'job', text: 'Open job', job}] : [])];

// Where there is nothing to open, what the Mac's row offers, in its words: the phone says to finish it on the computer.
const ON_THE_MAC = {which_job: 'Pick the job', apply: 'Apply', review: 'Interviews', happened: 'Yes, it happened', details: 'Add details', feedback: 'Ask for feedback',
  feedback_wait: 'Add job activity', feedback_review: 'Read feedback'};
const step = one => {
  const buttons = opens(one.link, one.button, one.job);
  return {id: `${one.kind}:${one.event_id || one.app}`, app: one.app, kind: one.kind, title: one.title, company: one.company, due: one.due, tone: one.tone,
    lines: [one.line].filter(Boolean), buttons: buttons.length || !ON_THE_MAC[one.kind] ? buttons : [{does: 'mac', text: ON_THE_MAC[one.kind]}]};
};

function conversation(row, kind, turn, now, timeZone) {
  const wrote = turn ? `${turn.theirs ? 'they' : 'you'} wrote on ${day(turn.time, now, timeZone)}` : '', next = nextStep(row);
  return {id: `${kind}:${row.id}`, app: String(row.id), kind, title: row.title || 'Role', company: row.company || '', due: row.stage || LEAD, tone: 'info',
    lines: [wrote, next ? `Next: ${next}` : ''].filter(Boolean), buttons: opens('', '', row.url)};
}

// A step today's list carries (focusItems without `all`) is never cut from the board: the phone takes its presses from that list and shows only the board.
function list(rows, most, today = new Set()) {
  const held = rows.filter(row => today.has(`${row.app}|${row.kind}`)).slice(0, most);
  const kept = new Set(held);
  for (const row of rows) if (kept.size < most) kept.add(row);
  return {total: rows.length, items: rows.filter(row => kept.has(row))};
}

/** -> {yourMove, waiting, suggestions: {total, items}}. */
export function focusLists(records, {now, timeZone = 'UTC', target = 0}) {
  const {applications = [], events = []} = records;
  const items = focusItems(records, {now, timeZone, target, all: true});
  const today = new Set(focusItems(records, {now, timeZone}).map(one => `${one.app}|${one.kind}`));
  const histories = new Map();
  for (const event of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) if (event.app_id) {
    (histories.get(key(event.app_id)) || histories.set(key(event.app_id), []).get(key(event.app_id))).push(event);
  }
  const listed = new Set(items.filter(one => MOVE.includes(one.kind) || one.kind === 'still').map(one => one.app));
  const talks = applications.map(row => {
    const history = histories.get(key(row.id)) || [];
    const said = history.filter(one => (YOURS.includes(one.kind) || THEIRS.includes(one.kind)) && Number.isFinite(Date.parse(one.at))
      && !['Backfill', 'Notion edit'].includes(one.source) && !BOOKKEEPING.test(one.note || '')).at(-1);
    const talking = inbound(row, history.map(one => one.kind)) ? !OVER.includes(row.stage) : TALKING.includes(row.stage);
    return {row, talking, turn: said ? {theirs: THEIRS.includes(said.kind), time: Date.parse(said.at)} : null};
  }).filter(one => one.talking && !listed.has(String(one.row.id)))
    .sort((a, b) => (b.row.next_step ? 1 : 0) - (a.row.next_step ? 1 : 0) || String(a.row.company || '').localeCompare(String(b.row.company || '')));
  const suggested = items.filter(one => !MOVE.includes(one.kind));
  suggested.sort((a, b) => (b.kind === 'still' ? 1 : 0) - (a.kind === 'still' ? 1 : 0));   // an old message first, as on the Mac
  return {
    yourMove: list([...items.filter(one => MOVE.includes(one.kind)).map(step), ...talks.filter(one => one.turn?.theirs).map(one => conversation(one.row, 'their_turn', one.turn, now, timeZone))], MOST.yourMove),
    waiting: list(talks.filter(one => !one.turn?.theirs).map(one => conversation(one.row, 'waiting', one.turn, now, timeZone)), MOST.waiting),
    suggestions: list(suggested.map(step), MOST.suggestions, today),
  };
}
