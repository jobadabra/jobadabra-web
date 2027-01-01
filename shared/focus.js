// Focus worked out from the rows of the one live database, for the iPhone (and later the Mac): what cannot wait, in the Mac's own order and words (jobadabra src/focus.py).
// Pure: records in, items out; no database, network or clock of its own. Only the Mac's "Up next" kinds: offer, book, reply, prepare, follow_up.
// Invariants: a job that is rejected or over shows nothing; an old message never hides an interview ahead; nothing is judged by a word list (whether a reply asks to book a time is the AI's
// answer, kept on the event as `asks_to_book`; without it the item is a reply). Rows: {id, ...fields} as the app's store records (src/stores/base.py).
const ENDED = ['Rejected', 'Withdrawn', 'No response', 'Closed', 'Dismissed'];
const NEEDS_ANSWER = ['Reply received', 'Recruiter lead', 'Offer'];
const YOURS = ['Replied'], THEIRS = [...NEEDS_ANSWER, 'Interview scheduled', 'Rejected', 'Confirmation received', 'Feedback received'];
const BOOKKEEPING = /First event for an application tracked before the ledger|Already talking to the recruiter when tracked/i;   // the app's own two notes, not anyone's words
const STILL_DAYS = 14, STALE_DAYS = 30, FOLLOW_UP_HOURS = 24, SOON_HOURS = 48, AHEAD_HOURS = 14 * 24, HOUR = 3600_000, DAY = 24 * HOUR, MOST = 20, LINE = 300;
const ORDER = {offer: 0, book: 1, reply: 2, prepare: 3, follow_up: 4.5};

const key = id => String(id || '').replaceAll('-', '');
const at = value => { const found = Date.parse(value || ''); return Number.isFinite(found) ? found : null; };
const text = value => { const said = String(value ?? '').trim(); return said.length > LINE ? `${said.slice(0, LINE - 1).trimEnd()}…` : said; };
const web = value => (/^https:\/\//.test(value || '') ? String(value).slice(0, 2000) : '');
const gmail = id => (id && !/^(cal|paste|chat|li):/.test(id) ? `https://mail.google.com/mail/u/0/#all/${id}` : '');
const inMailOrChat = url => (/mail\.google\.com|linkedin\.com\/messaging/.test(url || '') ? url : '');
const bookingLink = note => (/Booking link:\s*(https?:\/\/[^\s<>"')]+)/.exec(note || '')?.[1] || '').replace(/[.,;]+$/, '');
const bookkeeping = event => ['Backfill', 'Notion edit'].includes(event.source) || BOOKKEEPING.test(event.note || '');
/** The day and time in the person's own zone. */
function local(moment, timeZone) {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
    .formatToParts(new Date(moment)).map(one => [one.type, one.value]));
  return {day: `${part.year}-${part.month}-${part.day}`, words: `${part.weekday} ${part.hour}:${part.minute}`};
}
const daysBetween = (from, to, timeZone) => Math.round((Date.parse(local(to, timeZone).day) - Date.parse(local(from, timeZone).day)) / DAY);

function item(kind, priority, row, {title, due, tone, button = '', link = ''}) {
  return {priority, kind, title: text(title), company: text(row.company), line: text(row.title), due: text(due), tone, button, link: web(link), job: web(row.url), app: String(row.id)};   // `app`: what the phone's Done names
}

/** Their message is the latest one: reply, book or offer, or null when nothing is asked of the person here. */
function answer(row, last, who, ahead, now, timeZone) {
  const kind = last.kind === 'Offer' ? 'offer' : last.asks_to_book ? 'book' : 'reply';
  if (kind === 'book' && ahead) return null;   // the call is on the calendar already
  if (kind !== 'offer' && last.time !== null && daysBetween(last.time, now, timeZone) >= STILL_DAYS) return null;   // that old, the Mac asks "still interested?" under Suggestions
  const link = gmail(last.source_id) || inMailOrChat(row.url), email = link.includes('mail.google');
  if (kind === 'offer') return item(kind, 1, row, {title: `Answer ${who}'s offer`, due: 'Offer', tone: 'good', button: link ? 'Open email' : '', link});
  if (kind === 'book') {
    const booking = web(bookingLink(last.note));   // one the phone can't open is no button
    return item(kind, 1, row, {title: `Book a call with ${who}`, due: 'Book the call', tone: 'bad', button: booking ? 'Open booking link' : email ? 'Open email' : 'Open', link: booking || link});
  }
  return item(kind, 1, row, {title: last.kind === 'Recruiter lead' ? `Reply to ${who} recruiter` : `Reply to ${who}`, due: 'Reply today', tone: 'bad',
    button: email ? 'Open email' : link.includes('linkedin') ? 'Open LinkedIn' : '', link});
}

/** The person wrote last and nothing came back: a follow-up, between a day and a month after. */
function followUp(row, history, reviewed, now, timeZone) {
  const last = history.filter(one => [...YOURS, ...THEIRS].includes(one.kind) && one.time !== null && !bookkeeping(one)).at(-1);
  if (!last || !YOURS.includes(last.kind)) return null;
  if (reviewed && reviewed >= local(last.time, timeZone).day) return null;
  const hours = (now - last.time) / HOUR;
  if (!(hours >= FOLLOW_UP_HOURS && hours <= STALE_DAYS * 24)) return null;
  const link = (last.source === 'Gmail' ? gmail(last.source_id) : '') || inMailOrChat(row.url);
  const who = row.company || row.via || String(row.contact || '').split(' · ')[0] || 'the recruiter';
  return item('follow_up', 2, row, {title: `Follow up with ${who}`, due: 'Follow up', tone: 'warn', button: link.includes('mail.google') ? 'Open email' : link.includes('linkedin') ? 'Open chat' : '', link});
}

/** The one item of one application, or null: the Mac's order of questions, stopping where it stops. */
function itemOf(row, history, seen, now, timeZone) {
  if (ENDED.includes(row.stage)) return null;
  const who = row.company || row.via || 'the recruiter', coming = at(row.next_interview), ahead = coming !== null && coming > now;
  const last = history.filter(one => !bookkeeping(one)).at(-1);
  if (last && NEEDS_ANSWER.includes(last.kind)) {
    const asked = answer(row, last, who, ahead, now, timeZone);
    // An interview still ahead keeps its own "Prepare" beside what waits: both are said.
    const both = ahead && last.kind !== 'Offer' ? prepare(row, who, coming, now, timeZone) : null;
    return [asked, both].filter(Boolean);
  }
  if (ahead) { const soon = prepare(row, who, coming, now, timeZone); if (soon) return [soon]; }
  if (coming !== null && !ahead) {   // "did it happen?" and "review it" are Suggestions, and they stand in a follow-up's way
    const held = local(coming, timeZone).day;
    if (seen.day < held || (seen.reviewed < held && now - 3 * DAY < coming)) return null;
  }
  const follow = ahead ? null : followUp(row, history, seen.reviewed, now, timeZone);
  return follow ? [follow] : null;
}

function prepare(row, who, coming, now, timeZone) {
  const hours = (coming - now) / HOUR;
  if (hours > AHEAD_HOURS) return null;
  const soon = hours <= SOON_HOURS;
  return item('prepare', soon ? 1 : 2, row, {title: `Prepare for ${who}`, due: `Interview ${local(coming, timeZone).words}`, tone: soon ? 'bad' : 'warn'});
}

/** -> [{kind, title, company, line, due, tone, button, link, job, app}], what cannot wait first. `now`: ms; `timeZone`: the person's own (IANA). */
export function focusItems({applications = [], events = [], interviews = []}, {now, timeZone = 'UTC'}) {
  const histories = new Map(), seen = new Map();
  for (const event of events) if (event.app_id) {
    const list = histories.get(key(event.app_id)) || histories.set(key(event.app_id), []).get(key(event.app_id));
    list.push({...event, time: at(event.at)});
  }
  for (const list of histories.values()) list.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  for (const one of interviews) if (one.app_id) {
    const info = seen.get(key(one.app_id)) || seen.set(key(one.app_id), {day: '', reviewed: ''}).get(key(one.app_id)), when = at(one.at), day = when === null ? '' : local(when, timeZone).day;
    if (day > info.day) info.day = day;
    if (one.overall && day >= info.reviewed) info.reviewed = day;
  }
  return applications.flatMap(row => itemOf(row, histories.get(key(row.id)) || [], seen.get(key(row.id)) || {day: '', reviewed: ''}, now, timeZone) || [])
    .sort((a, b) => a.priority - b.priority || ORDER[a.kind] - ORDER[b.kind]).slice(0, MOST).map(({priority, ...shown}) => shown);
}
