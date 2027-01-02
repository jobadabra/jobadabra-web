// Focus worked out from the rows of the one live database, for the iPhone (and later the Mac): what cannot wait, in the Mac's own order and words (jobadabra src/focus.py).
// Pure: records in, items out; no database, network or clock of its own. The Mac's "Up next" kinds (offer, book, reply, prepare, follow_up) and, of its suggestions, the ones the phone can answer
// (happened, details, feedback, feedback_wait). The three lists (shared/focus-lists.js) also get still, review and nudge; focusItems leaves them out unless asked.
// Invariants: a job that is over shows nothing (a rejected one only its feedback row); an old message never hides an interview ahead; nothing is judged by a word list (whether a reply asks to book a time is the AI's
// answer, kept on the event as `asks_to_book`; without it the item is a reply). Rows: {id, ...fields} as the app's store records (src/stores/base.py).
export const ENDED = ['Rejected', 'Withdrawn', 'No response', 'Closed', 'Dismissed'];
const NEEDS_ANSWER = ['Reply received', 'Recruiter lead', 'Offer'];
export const YOURS = ['Replied'], THEIRS = [...NEEDS_ANSWER, 'Interview scheduled', 'Rejected', 'Confirmation received', 'Feedback received'];
export const BOOKKEEPING = /First event for an application tracked before the ledger|Already talking to the recruiter when tracked/i;   // the app's own two notes, not anyone's words
const STILL_DAYS = 14, STALE_DAYS = 30, FOLLOW_UP_HOURS = 24, SOON_HOURS = 48, AHEAD_HOURS = 14 * 24, HOUR = 3600_000, DAY = 24 * HOUR, MOST = 20, LINE = 300;
const ORDER = {offer: 0, book: 1, which_job: 1.2, happened: 1.3, details: 1.5, reply: 2, prepare: 3, review: 4, follow_up: 4.5, feedback_review: 5, feedback: 6, nudge: 7, apply: 8, still: 9.5, feedback_wait: 10};
const LISTS_ONLY = ['still', 'review', 'nudge', 'which_job', 'feedback_review', 'apply'], TALKING = ['Recruiter lead', 'Screening', 'Interview scheduled', 'Interviewing'], QUIET_DAYS = 3;
export const UP_NEXT = ['offer', 'book', 'reply', 'prepare', 'follow_up'];
export const SENT = ['Applied', 'Confirmation received'];   // went out, by the Mac's rule (focus_state.py): "I'm out: withdraw" rather than "Dismiss"
const REACHED = ['Screening', 'Interview scheduled', 'Interviewing', 'Offer'];   // jobadabra src/feedback.py: asked for feedback only after one of these
const NO_PAGE = /mail\.google\.com|linkedin\.com\/messaging|(?:jobpilotto\.top|jobpilotto\.workers\.dev|jobadabra\.(?:workers\.dev|top))\/lead/;   // a link that is no posting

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
  const link = gmail(last.source_id) || inMailOrChat(row.url), email = link.includes('mail.google');
  if (kind !== 'offer' && last.time !== null && daysBetween(last.time, now, timeZone) >= STILL_DAYS) {   // that old, it is asked about, not asked for
    return ahead ? null : item('still', 4, row, {title: `Still interested in ${who}?`, due: 'When you can', tone: 'neutral', button: link ? 'Reply' : '', link});
  }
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

/** "Ask for feedback", or "asked": a rejected job that reached a screening or later, until feedback is received or skipped. */
function feedback(row, history) {
  const said = kind => history.some(one => one.kind === kind), status = row.feedback_status ?? '';
  if (row.employer_feedback || said('Feedback skipped') || status === 'Skipped') return [];
  const asked = said('Feedback requested') || status === 'Asked for feedback';
  const rejected = history.filter(one => one.kind === 'Rejected' && one.time !== null), cutoff = rejected[0]?.time ?? Infinity;
  if (!asked && status !== 'Not asked' && !history.some(one => REACHED.includes(one.kind) && one.time !== null && one.time <= cutoff)) return [];
  const who = row.company || row.via || 'the recruiter', link = gmail(history.findLast(one => one.kind === 'Rejected')?.source_id);
  return [item(asked ? 'feedback_wait' : 'feedback', asked ? 4 : 2, row, {title: asked ? `Waiting for ${who} feedback` : `Ask ${who} for feedback`, due: asked ? 'Asked for feedback' : 'Learn from it', tone: 'info', button: link ? 'Open email' : '', link})];
}

/** What "Add details" would ask for. */
export function missingOf(row, seen) {
  const missing = row.company ? [] : ['company'];
  if (!row.salary && NO_PAGE.test(row.url || '')) missing.push('salary', 'job description');
  return row.via && seen.reviewed ? missing.filter(one => one !== 'company') : missing;   // an agency keeping its client to itself after the call
}

/** Whole days with no news on a job: since the latest of the reviewed call and what happened, else since its last message. */
export function quietOf(history, seen, now, timeZone) {
  if (seen.reviewed) {
    const news = [seen.reviewed, ...history.filter(one => one.time !== null).map(one => local(one.time, timeZone).day)].sort().at(-1);
    return Math.round((Date.parse(local(now, timeZone).day) - Date.parse(news)) / DAY);
  }
  const last = history.filter(one => !bookkeeping(one)).at(-1);
  return last?.time != null ? Math.floor((now - last.time) / DAY) : QUIET_DAYS;
}

/** "Add details": an interview is booked or under way and the employer (or the pay and the posting) is unknown, until the person logs something or skips it for this interview. */
function details(row, history, seen, coming, now) {
  if (!['Interview scheduled', 'Interviewing'].includes(row.stage) || (coming !== null && coming <= now) || history.some(one => String(one.source_id || '').startsWith('paste:'))) return [];
  const missing = missingOf(row, seen);
  if (!missing.length || history.some(one => skips(one, coming, row.stage))) return [];
  const who = row.company || row.via || 'the recruiter';
  return [item('details', 1, row, {title: row.company || !missing.includes('company') ? `Tell Jobadabra about the ${who} interview` : `Who is the employer behind ${who}?`,
    due: 'Add details', tone: row.stage === 'Interview scheduled' ? 'bad' : 'warn'})];
}
/** A saved Skip for this interview (the Mac's event `skip-details:<its time, or the stage>`); a new date asks again. */
function skips(one, coming, stage) {
  const source = String(one.source_id || ''), stored = source.startsWith('skip-details:') ? source.slice('skip-details:'.length) : '';
  if (one.kind !== 'Details skipped' && !source.startsWith('skip-details:')) return false;
  return !stored || (coming === null ? stored === (stage || 'unknown') : Math.floor((at(stored) ?? NaN) / 1000) === Math.floor(coming / 1000));
}

/** The items of one application: the Mac's order of questions, stopping where it stops. */
function itemsOf(row, history, seen, now, timeZone) {
  if (row.stage === 'Rejected') return feedback(row, history);
  if (ENDED.includes(row.stage)) return [];
  const who = row.company || row.via || 'the recruiter', coming = at(row.next_interview), ahead = coming !== null && coming > now;
  const asks = details(row, history, seen, coming, now), last = history.filter(one => !bookkeeping(one)).at(-1);
  if (last && NEEDS_ANSWER.includes(last.kind)) {
    const asked = answer(row, last, who, ahead, now, timeZone);
    if (asked) asks.push(asked);
    // An interview still ahead keeps its own "Prepare" beside what waits: both are said.
    if (!(ahead && last.kind !== 'Offer')) return asks;
  }
  if (ahead) { const soon = prepare(row, who, coming, now, timeZone); if (soon) return [...asks, soon]; }
  if (coming !== null && !ahead) {   // "did it happen?"; reviewing it happens on a computer, and both stand in a follow-up's way
    const held = local(coming, timeZone).day;
    if (seen.day < held) return [...asks, {...item('happened', 1, row, {title: `Interview with ${who}`, due: 'Did it happen?', tone: 'warn'}), interview_at: String(row.next_interview)}];
    if (seen.reviewed < held && now - 3 * DAY < coming) return [...asks, item('review', 2, row, {title: `Review your ${who} interview`, due: 'Review', tone: 'warn'})];
  }
  const follow = ahead ? null : followUp(row, history, seen.reviewed, now, timeZone);
  if (follow) return [...asks, follow];
  return ahead ? asks : [...asks, ...nudge(row, history, seen, last, who, now, timeZone)];
}

/** "Move them forward": an interview reviewed and then quiet, or a screening with nothing booked. */
function nudge(row, history, seen, last, who, now, timeZone) {
  const move = quiet => [item('nudge', 2, row, {title: `Move ${who} forward`, due: 'Follow up', tone: 'warn'})];
  if (seen.reviewed && TALKING.includes(row.stage)) {
    const news = [seen.reviewed, ...history.filter(one => one.time !== null).map(one => local(one.time, timeZone).day)].sort().at(-1);
    const quiet = Math.round((Date.parse(local(now, timeZone).day) - Date.parse(news)) / DAY);
    return quiet >= QUIET_DAYS && quiet < STALE_DAYS ? move(quiet) : [];   // sooner it is their move; later it is no longer a to-do
  }
  if (!['Screening', 'Interview scheduled'].includes(row.stage)) return [];
  const quiet = last?.time != null ? Math.floor((now - last.time) / DAY) : QUIET_DAYS;
  return quiet >= QUIET_DAYS || row.stage === 'Interview scheduled' ? move(quiet) : [];
}

function prepare(row, who, coming, now, timeZone) {
  const hours = (coming - now) / HOUR;
  if (hours > AHEAD_HOURS) return null;
  const soon = hours <= SOON_HOURS;
  return item('prepare', soon ? 1 : 2, row, {title: `Prepare for ${who}`, due: `Interview ${local(coming, timeZone).words}`, tone: soon ? 'bad' : 'warn'});
}

/** "Learn from their feedback": they sent some and it was not read since. At any stage, a rejected or ended one too. */
function feedbackReview(row, history) {
  if (!row.employer_feedback) return [];
  const latest = kind => Math.max(-Infinity, ...history.filter(one => one.kind === kind && one.time !== null).map(one => one.time));
  const reviewed = latest('Feedback reviewed');
  if (reviewed !== -Infinity && !(latest('Feedback received') > reviewed)) return [];
  return [item('feedback_review', 2, row, {title: `Learn from ${row.company || row.via || 'the recruiter'} feedback`, due: 'Received feedback', tone: 'info'})];
}

// Only what the person can still act on: never an acknowledgement or a rejection, never an invitation whose time has passed.
const NOTHING_TO_DO = ['Confirmation received', 'Rejected'];
const plain = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** E-mails the Gmail check was not sure about. The likeliest job is offered only when the e-mail names no other company; in doubt, "which job?". */
function questions(applications, events, now) {
  const byUrl = new Map(applications.filter(row => row.url).map(row => [row.url, row]));
  return events.filter(event => event.needs_you && !event.app_id && !NOTHING_TO_DO.includes(event.kind) && !(at(event.interview_at) !== null && at(event.interview_at) <= now)).map(event => {
    const named = plain(event.changes?.company), guess = byUrl.get(typeof event.suggested_job === 'string' ? event.suggested_job : '');
    const theirs = guess && plain(guess.company || guess.via);
    const row = guess && (!named || (theirs && (theirs.includes(named) || named.includes(theirs)))) ? guess : null;
    const title = row ? `Is this email about ${row.company || row.via || '?'} — ${String(row.title || '').slice(0, 60)}?` : 'Which job is this email about?';
    return {...item('which_job', 1, row || {id: ''}, {title, due: 'Which job?', tone: 'warn', button: '', link: ''}), event_id: String(event.id),
      line: text(event.kind)};   // never the e-mail's note: the Mac's phone board sends no mail's words either
  });
}

/** Applications sent on the person's today (Today's progress; jobadabra focus.py _applied_today). */
export const appliedToday = (applications, histories, now, timeZone) => {
  const today = local(now, timeZone).day;
  return applications.filter(row => String(row.applied_on || '').slice(0, 10) === today
    || (histories.get(key(row.id)) || []).some(one => one.kind === 'Applied' && Date.parse(one.at) && local(Date.parse(one.at), timeZone).day === today)).length;
};

/** "Apply to N more today": the best saved jobs, prepared ones first, then by fit (the order the Mac's Apply takes them). */
function applyMore(applications, histories, target, now, timeZone) {
  const done = appliedToday(applications, histories, now, timeZone);
  const left = target - done;
  if (left <= 0) return [];
  const prepared = row => (row.stage === 'Kit ready' || /^(📝 Kit ready|⛔ Not eligible)/u.test(String(row.next_step || '')) ? 1 : 0);
  const saved = applications.filter(row => ['Saved', 'Kit ready'].includes(row.stage)).sort((a, b) => prepared(b) - prepared(a) || (b.fit || 0) - (a.fit || 0));
  const best = [...new Set(saved.map(row => row.company).filter(Boolean))].slice(0, 2);
  const line = [best.length ? `Your best: ${best.join(', ')}` : 'Your application is prepared automatically when you apply', `${done} of ${target} today`].join(' · ');
  return [{...item('apply', 3, {id: ''}, {title: done ? `Apply to ${left} more today` : 'Apply to your next role', due: 'Next step', tone: 'info'}), line: text(line)}];
}

/** -> [{kind, title, company, line, due, tone, button, link, job, app, applied, interview_at? (happened)}], what cannot wait first. `now`: ms; `timeZone`: the person's own (IANA). */
export function focusItems({applications = [], events = [], interviews = []}, {now, timeZone = 'UTC', all: everything = false, target = 0}) {   // `target`: applications a day, 0 = no "apply" row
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
  const own = applications.flatMap(row => {
    const history = histories.get(key(row.id)) || [];
    const applied = !!row.applied_on || SENT.includes(row.stage) || history.some(one => SENT.includes(one.kind));
    const found = [...feedbackReview(row, history), ...itemsOf(row, history, seen.get(key(row.id)) || {day: '', reviewed: ''}, now, timeZone)];
    return found.filter(one => everything || !LISTS_ONLY.includes(one.kind)).map(one => ({...one, applied}));
  });
  const asked = everything ? [...questions(applications, events, now), ...(target ? applyMore(applications, histories, target, now, timeZone) : [])] : [];
  const all = [...own, ...asked].sort((a, b) => a.priority - b.priority || ORDER[a.kind] - ORDER[b.kind]);
  // The two places are counted apart, as on the Mac: questions never push a waiting answer off the list.
  const shown = new Set([true, false].flatMap(next => all.filter(one => UP_NEXT.includes(one.kind) === next).slice(0, MOST)));
  return all.filter(one => everything || shown.has(one)).map(({priority, ...one}) => one);   // the three lists count and cap for themselves
}
