// Focus's three lists for a moved account, as the Mac draws them (jobadabra desktop/renderer/phone-board.js, jobs-view.js): Your move, Waiting on them, Suggestions.
// Pure: records in, lists out. Words are the Mac's own. Each conversation is in one list only; one with no item of its own is Your move when they wrote last, else Waiting.
// Guard: test/unit/shared/focus-cases.test.js (the cases the Mac's test reads too).
import {adviceCards} from './focus-cards.js';
import {stepDetail} from './focus-details.js';
import {BOOKKEEPING, ENDED, SENT, THEIRS, UP_NEXT, YOURS, appliedToday, focusItems} from './focus.js';

const MOST = {yourMove: 20, waiting: 20, suggestions: 30};
// Which stages count as a conversation under way (the Mac's jobs-view.js); focus.js's own list is for its "move them forward" row and differs.
const UNDER_WAY = ['Screening', 'Interview scheduled', 'Interviewing', 'Offer'], LEAD = 'Recruiter lead';
const key = id => String(id || '').replaceAll('-', '');
const https = url => /^https:\/\//.test(url || '');

/** Did it find the person (jobadabra desktop/renderer/origin.js): the row's own Origin, else its first contact. */
function inbound(row, kinds) {
  const column = String(row.origin || '').trim().toLowerCase(), note = String(row.notes || '').trimStart();
  if (column === 'inbound' || column === 'outbound') return column === 'inbound';
  const applied = kinds.findIndex(kind => SENT.includes(kind));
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
// Rows the phone's older list never carries: it takes their way out from these, and needs to know whether the person applied (Withdraw or Dismiss, as on the Mac).
const WAYS_BY_APPLIED = ['still', 'nudge'];
const PHONE_HAS = ['happened', 'feedback'];   // the phone has that button of the Mac's itself (jobadabra-phone lib/copy.mjs waysFor)
const step = (one, detail) => {
  const buttons = opens(one.link, one.button, one.job);
  // The Mac's main button, where it works only on the computer: said also beside "Open job".
  const mac = ON_THE_MAC[one.kind] && !buttons.some(button => button.does === 'link') && !(buttons.length && PHONE_HAS.includes(one.kind)) ? [{does: 'mac', text: ON_THE_MAC[one.kind]}] : [];
  return {id: `${one.kind}:${one.event_id || one.app}`, app: one.app, kind: one.kind, title: one.title, company: one.company, due: one.due, tone: one.tone,
    ...(WAYS_BY_APPLIED.includes(one.kind) ? {applied: one.applied} : {}), lines: [one.line].filter(Boolean), detail, buttons: [...buttons, ...mac]};
};

function conversation({row, turn, applied, theirs}, kind, mixed, now, timeZone) {
  const wrote = turn ? `${turn.theirs ? 'they' : 'you'} wrote on ${day(turn.time, now, timeZone)}` : '', next = nextStep(row);
  const title = row.title || 'Role', via = row.via && row.via !== row.company && !title.includes(row.via) ? `via ${row.via}` : '';
  const detail = [[row.company, via].filter(Boolean).join(' '), wrote, mixed ? (theirs ? 'Inbound' : 'Outbound') : '', next ? `Next: ${next}` : ''].filter(Boolean).join(' · ');
  return {id: `${kind}:${row.id}`, app: String(row.id), kind, title, company: row.company || '', due: row.stage || LEAD, tone: 'info', applied, detail,
    lines: [wrote, next ? `Next: ${next}` : ''].filter(Boolean), buttons: opens('', '', row.url)};
}

// A step today's list carries (focusItems without `all`) is never cut from the board: the phone takes its presses from that list and shows only the board.
function list(rows, most, today = new Set()) {
  const held = rows.filter(row => today.has(`${row.app}|${row.kind}`)).slice(0, most);
  const kept = new Set(held);
  for (const row of rows) if (kept.size < most) kept.add(row);
  return {total: rows.length, items: rows.filter(row => kept.has(row))};
}

// The Mac's funnel line (jobadabra focus_state.funnel): applications you sent that stand at a sent stage, and how many of them a person answered.
const OUTCOME = [...SENT, 'Screening', 'Interview scheduled', 'Interviewing', 'Offer', 'Rejected', 'Withdrawn', 'No response'];
const HUMAN = ['Reply received', 'Screening', 'Interview scheduled', 'Interviewing', 'Offer'];
function funnelLine(applications, histories) {
  const sent = applications.map(row => ({row, kinds: (histories.get(key(row.id)) || []).map(one => one.kind)}))
    .filter(({row, kinds}) => OUTCOME.includes(row.stage) && (!inbound(row, kinds) || row.applied_on));
  return {applied: sent.length, replies: sent.filter(({row, kinds}) => [...kinds, row.stage].some(kind => HUMAN.includes(kind))).length};
}

/** -> {yourMove, waiting, suggestions: {total, items}, today?: {applied, target}, funnel?}; the last two when a daily target is given. */
export function focusLists(records, {now, timeZone = 'UTC', target = 0}) {
  const {applications = [], events = []} = records;
  const items = focusItems(records, {now, timeZone, target, all: true});
  const today = new Set(focusItems(records, {now, timeZone}).map(one => `${one.app}|${one.kind}`));
  const histories = new Map();
  for (const event of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) if (event.app_id) {
    (histories.get(key(event.app_id)) || histories.set(key(event.app_id), []).get(key(event.app_id))).push(event);
  }
  const listed = new Set(items.filter(one => UP_NEXT.includes(one.kind) || one.kind === 'still').map(one => one.app));
  const talks = applications.map(row => {
    const history = histories.get(key(row.id)) || [];
    const said = history.filter(one => (YOURS.includes(one.kind) || THEIRS.includes(one.kind)) && Number.isFinite(Date.parse(one.at))
      && !['Backfill', 'Notion edit'].includes(one.source) && !BOOKKEEPING.test(one.note || '')).at(-1);
    const talking = inbound(row, history.map(one => one.kind)) ? !ENDED.includes(row.stage) : UNDER_WAY.includes(row.stage);
    const applied = !!row.applied_on || SENT.includes(row.stage) || history.some(one => SENT.includes(one.kind));
    return {row, talking, applied, theirs: inbound(row, history.map(one => one.kind)), turn: said ? {theirs: THEIRS.includes(said.kind), time: Date.parse(said.at)} : null};
  }).filter(one => one.talking && !listed.has(String(one.row.id)))
    .sort((a, b) => (b.row.next_step ? 1 : 0) - (a.row.next_step ? 1 : 0) || String(a.row.company || '').localeCompare(String(b.row.company || '')));
  const mixed = talks.some(one => one.theirs) && !talks.every(one => one.theirs);   // a tag per row only tells something when both kinds are listed
  const drawn = one => step(one, stepDetail(one, records, {now, timeZone}));
  const suggested = items.filter(one => !UP_NEXT.includes(one.kind));
  suggested.sort((a, b) => (b.kind === 'still' ? 1 : 0) - (a.kind === 'still' ? 1 : 0));   // an old message first, as on the Mac
  return {
    ...(target ? {today: {applied: appliedToday(applications, histories, now, timeZone), target}, funnel: funnelLine(applications, histories)} : {}),
    yourMove: list([...items.filter(one => UP_NEXT.includes(one.kind)).map(drawn), ...talks.filter(one => one.turn?.theirs).map(one => conversation(one, 'their_turn', mixed, now, timeZone))], MOST.yourMove),
    waiting: list(talks.filter(one => !one.turn?.theirs).map(one => conversation(one, 'waiting', mixed, now, timeZone)), MOST.waiting),
    suggestions: list([...suggested.filter(one => one.kind === 'still').map(drawn), ...adviceCards(records, {now}), ...suggested.filter(one => one.kind !== 'still').map(drawn)], MOST.suggestions, today),
  };
}
