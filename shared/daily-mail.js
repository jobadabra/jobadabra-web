// The one daily message, its pure half: what an app may hand over, when a mail is due, and how it looks (owner, 13 Dec 2026: "One a day, joined"; picture approved 14 Dec 2026).
// The app writes the words in the person's language; this only checks, orders and draws them. Sending: api/daily.js. Guard: test/unit/api/daily.test.js.
import {LIGHT as C} from './mail-palette.js';
import {mailText} from './mail-copy.js';
import {SITE, esc} from './mail-frame.js';

const DAY = 86400000, MAX_PARTS = 10, MAX_LINES = 5, MAX_KEYS = 60, MAX_FIGURES = 4;
export const HOUR = 10, UNTIL = 12;   // the person's own time: from 10:00, and not after 12:00 (a mail that could not go waits for the next day)

const line = (value, max) => String(value ?? '').replace(/\[\[press:\d+\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const own = url => { try { return new URL(String(url)).origin === SITE; } catch { return false; } };
const opens = url => own(url) && new URL(String(url)).pathname === '/open';   // the page that only opens the app, never one that saves something (/act)
const linkOf = given => (given && opens(given.url) && line(given.text, 60) ? {text: line(given.text, 60), url: String(given.url).slice(0, 300)} : null);

/** One line of a part, or null: {text, chip (its status), sub (the reason, one line), fit (0-100), url (its own /open link), see: {text, url} (the button that opens it), press (its Done, Not a job, Dismiss)}. An app from before 14 Dec 2026 sends the text, and maybe `press`. */
export function cleanLine(given) {
  // Why (15 Dec 2026): a line given as a string is its words only; read as an object, 'x'.sub is String.prototype.sub and the mail printed "function sub() { [native code] }".
  const one = given && typeof given === 'object' ? given : {text: given};
  const text = line(one.text, 240), chip = line(one.chip, 60), sub = line(one.sub, 160), see = linkOf(one.see);
  return text ? {text, ...(chip && {chip}), ...(sub && {sub}), ...(Number.isInteger(one.fit) && one.fit >= 0 && one.fit <= 100 && {fit: one.fit}), ...(opens(one.url) && {url: String(one.url).slice(0, 300)}), ...(see && {see}), ...(one.press && {press: one.press})} : null;
}

const figuresOf = given => {
  const figures = (Array.isArray(given) ? given : []).slice(0, MAX_FIGURES).map(each => ({n: line(each?.n, 8), label: line(each?.label, 40), ...(each?.low === true && {low: true})})).filter(each => each.n && each.label);
  return figures.length ? {figures} : {};
};

/** One part as the mail may use it, or null. {id, row, n, short, title, lines: [cleanLine], more: {text, url} | null (under the lines: "See all 141"), button: {text, url} | null, keys, quiet, once, figures, listTitle}.
 * `figures`: up to 4 big numbers [{n: '8%', label, low}] (the week's: owner, 15 Dec 2026); with them the lines are bullets under `listTitle`. `quiet`: the muted line at the end ("Done for you"); `once`: left out when the last mail already said all of it. */
export function cleanPart(given) {
  const title = line(given?.title, 120), id = line(given?.id, 24);
  if (!title || !/^[a-z-]+$/.test(id)) return null;
  const lines = (Array.isArray(given.lines) ? given.lines : []).slice(0, MAX_LINES).map(cleanLine).filter(Boolean);
  const button = given.button && own(given.button.url) && line(given.button.text, 60) ? {text: line(given.button.text, 60), url: String(given.button.url).slice(0, 300)} : null;
  return {id, row: line(given.row, 24), n: Math.max(0, Math.min(999, Math.floor(Number(given.n)) || 0)), short: line(given.short, 60), title, lines, more: linkOf(given.more), button,
    keys: (Array.isArray(given.keys) ? given.keys : []).slice(0, MAX_KEYS).map(key => line(key, 40)).filter(Boolean), quiet: given.quiet === true, once: given.once === true,
    ...figuresOf(given.figures), ...(line(given.listTitle, 60) && {listTitle: line(given.listTitle, 60)})};
}
export const cleanParts = given => (Array.isArray(given) ? given : []).slice(0, MAX_PARTS).map(cleanPart).filter(Boolean);

/** A time zone the runtime knows, else UTC. */
export function zoneOf(tz) { try { new Intl.DateTimeFormat('en', {timeZone: tz}); return String(tz || 'UTC'); } catch { return 'UTC'; } }

/** {day: '2026-12-14', hour, monday} of `now` where the person lives. */
export function localOf(now, tz) {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short'}).formatToParts(now).map(each => [each.type, each.value]));
  return {day: `${part.year}-${part.month}-${part.day}`, hour: Number(part.hour), monday: part.weekday === 'Mon'};
}

/** Days between two mails, by how long the person has been away: under 3 days every day, under 7 every second day, then once a week. */
export function gapDays(cameAt, now) {
  const away = (now - Date.parse(cameAt)) / DAY;
  return away < 3 ? 1 : away < 7 ? 2 : 7;
}

/** Whether a mail may go now. `sentAt`: the last one ('' = none); `cadence`: the person's own choice, 'weekly' = Mondays. Says nothing about whether there is anything to say. */
export function dueNow({now, tz, cameAt, sentAt, cadence}) {
  const here = localOf(now, tz);
  if (here.hour < HOUR || here.hour >= UNTIL || (cadence === 'weekly' && !here.monday)) return false;
  return !sentAt || Math.round((Date.parse(here.day) - Date.parse(localOf(new Date(sentAt), tz).day)) / DAY) >= gapDays(cameAt, now);
}

/** Parts of one kind our servers made on several runs, as one: the counts added up, the first lines kept; of the week (figures) only the newest. */
export function mergeParts(parts) {
  const found = new Map();
  for (const part of parts) {
    const has = found.get(part.id);
    found.set(part.id, has && !part.figures ? {...has, n: has.n + part.n, lines: [...has.lines, ...part.lines].slice(0, MAX_LINES), keys: [...has.keys, ...part.keys].slice(0, MAX_KEYS)} : part);
  }
  return [...found.values()];
}

/** The parts still worth saying: without those the last mail already said whole and that only happen once (an application sent, a match found). */
export const fresh = (parts, said) => parts.filter(part => !part.once || part.keys.some(key => !said.includes(key)));
/** The parts that wait for the person until they act (the app's lib/daily-parts.js); every other part is news once: matches, the week, the day's insight, what was sent. */
const WAITS = ['reply', 'unsure', 'which', 'forms', 'questions', 'needs'];
/** Whether a mail has something to say: something the last one did not, or something that still waits for the person.
 * Why (owner, 22 Dec 2026: "This information should reach the user at least once per day"): the same list was silent the next day, though its forms still waited. */
export const changed = (parts, said) => parts.some(part => (WAITS.includes(part.id) && !part.once) || part.keys.some(key => !said.includes(key)));

// How the mail looks (owner, 15 Dec 2026: "It's like a novel"; 16 Dec: "too wordy"; 17 Dec: "alignment of the buttons is too chaotic. One left, one right"): what to do first, one line an item,
// then the matches, then the week as a few big numbers and short bullets, then the muted "Done for you". Each part's one action sits left under its last row, the same bold text link with an arrow for every part: no yellow button (owner, 19 Dec 2026: "Too many yellow buttons", then the first one too).
const pill = n => (n ? ` <span class="jp-pill" style="display:inline-block;font-weight:700;font-size:12px;background:${C.soft};color:${C.softInk};border-radius:8px;padding:1px 7px;margin-left:4px">${n}</span>` : '');
const chipOf = text => (text ? ` <span class="jp-box jp-ink" style="display:inline-block;background:${C.quiet};color:${C.ink};border-radius:999px;font-size:12px;padding:1px 9px">${esc(text)}</span>` : '');
const fitOf = fit => (fit === undefined ? '' : `<td width="48" align="right" valign="middle" style="width:48px;padding:10px 0 10px 12px;white-space:nowrap"><span class="jp-fit" style="font:600 12px ui-monospace,Menlo,monospace;background:${C.goodSoft};color:${C.good};border-radius:999px;padding:3px 9px">${fit}</span></td>`);
const muted = text => `<span class="jp-muted" style="display:block;color:${C.muted};font-size:13px">${esc(text)}</span>`;
const plain = each => !['chip', 'sub', 'fit', 'url', 'see'].some(key => key in each);   // an older app's line: its words only
const heading = text => `<p class="jp-muted" style="margin:22px 0 8px;color:${C.muted};font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase">${esc(text)}</p>`;
/** A part's one action: a bold text link with an arrow, left under its last row. No filled button: every action in the mail looks the same
 * (owner, 19 Dec 2026: "Too many yellow buttons. Or too big"; then: the first one too, "Check what happened →" like "Answer the 4 questions →"). */
const quietLink = (url, label) => `<p style="margin:8px 0 4px"><a href="${esc(url)}" class="jp-link" style="color:${C.signal};font-size:13px;font-weight:600;text-decoration:none">${esc(label)} →</a></p>`;
/** A long insight line cut to about one line: at its last clause break before INSIGHT_MAX, else at a word, then "…". The whole text stays in the app. */
const INSIGHT_MAX = 120;
export function oneLine(text) {
  const words = String(text || '');
  if (words.length <= INSIGHT_MAX) return words;
  const head = words.slice(0, INSIGHT_MAX), clause = head.search(/[,;:(–—][^,;:(–—]*$/);
  return `${head.slice(0, clause > INSIGHT_MAX / 2 ? clause : head.lastIndexOf(' ')).trim()}…`;
}
const named = each => { const to = each.url || each.see?.url; return to ? `<a href="${esc(to)}" style="color:inherit;text-decoration:none">${esc(each.text)}</a>` : esc(each.text); };   // an item's name opens it: no button of its own

// One row of a part: its words, the same divider and padding as a match's row.
const row = words => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="jp-line jp-row" style="border-top:1px solid ${C.line}"><tr><td valign="middle" style="padding:10px 0">${words}</td></tr></table>`;
const bold = html => `<b class="jp-ink" style="font-weight:600;font-size:15px">${html}</b>`;

// A match: its name, where, its fit.
const matchHtml = (each, mark) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="jp-line" style="border-top:1px solid ${C.line}"><tr><td valign="middle" style="padding:10px 0">${bold(named(each))}${chipOf(each.chip)}${each.sub ? muted(each.sub) : ''}${mark && `<div>${mark}</div>`}</td>${fitOf(each.fit)}</tr></table>`;

const kindOf = part => (part.quiet ? 'quiet' : part.figures ? 'week' : part.id === 'insight' ? 'note' : part.id === 'matches' || part.lines.some(each => each.fit !== undefined) ? 'list' : 'todo');
const ORDER = ['todo', 'list', 'note', 'week', 'quiet'];
const SHOWN = 3;   // item lines a part shows (owner, 16 Dec 2026: "these parts are too wordy"); its one button opens the rest

/** All matches as one part (owner, 16 Dec 2026: the app's matches and those of a closed app's Always on runs were two blocks): the counts added, the lines by score, one button with the added count. Pure. */
export function joinMatches(parts, locale = 'en') {
  const all = parts.filter(part => part.id === 'matches');
  if (all.length < 2) return parts;
  const score = each => (each.fit === undefined ? -1 : each.fit);
  const one = {...all[0], n: all.reduce((sum, part) => sum + part.n, 0), lines: all.flatMap(part => part.lines).sort((a, b) => score(b) - score(a)).slice(0, MAX_LINES),
    keys: [...new Set(all.flatMap(part => part.keys))].slice(0, MAX_KEYS), more: null};
  const url = all.find(part => part.button)?.button.url;
  one.button = url ? {text: mailText(locale, 'dailyMatchesButton', {count: one.n}), url} : null;   // each part's own words carry its own count; the app's own words, said with the added count
  return parts.filter(part => part.id !== 'matches' || part === all[0]).map(part => (part === all[0] ? one : part));
}

/** The body of `parts` for one install: {html, text}. No item carries a press of its own (owner, 16 Dec 2026): Done, Not a job and Dismiss are the app's or the item's page's. */
export function drawParts(parts, locale = 'en') {
  const sorted = [...parts].sort((a, b) => ORDER.indexOf(kindOf(a)) - ORDER.indexOf(kindOf(b)));
  let todo = false;
  const drawn = sorted.map(part => {
    const kind = kindOf(part), more = part.more;
    if (kind === 'quiet') return {html: `<p class="jp-muted jp-line" style="margin:18px 0 0;padding:12px 0;border-top:1px solid ${C.line};color:${C.muted};font-size:13px">${esc(part.title)}</p>`, text: part.title};
    if (kind === 'week') {
      const cell = each => `<td class="jp-box" align="center" valign="top" style="width:25%;background:${C.quiet};border-radius:10px;padding:12px 4px"><span class="jp-fig ${each.low ? 'jp-low' : 'jp-ink'}" style="display:block;font-size:26px;font-weight:700;line-height:1.1;color:${each.low ? C.bad : C.ink}">${esc(each.n)}</span>`
        + `<span class="jp-muted" style="display:block;color:${C.muted};font-size:12px;line-height:1.3;margin-top:4px">${esc(each.label)}</span></td>`;
      const bullets = part.lines.map(each => `<li style="margin:0 0 6px">${esc(each.text)}</li>`).join('');
      return {html: `${heading(part.title)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${part.figures.map(cell).join('<td style="width:8px;font-size:0">&nbsp;</td>')}</tr></table>`
        + `${bullets ? `${part.listTitle ? heading(part.listTitle) : '<div style="height:14px"></div>'}<ul class="jp-ink" style="margin:0;padding-left:20px">${bullets}</ul>` : ''}`
        + `${more ? `<p style="margin:10px 0 0"><a href="${esc(more.url)}" class="jp-link" style="color:${C.signal};font-weight:600;text-decoration:none">${esc(more.text)} →</a></p>` : ''}`,
      text: [part.title, part.figures.map(each => `${each.n} ${each.label}`).join(' · '), part.listTitle, ...part.lines.map(each => `• ${each.text}`), more && `${more.text}: ${more.url}`].filter(Boolean).join('\n')};
    }
    if (kind === 'note') {   // the day's insight: the finding, then the next step; its numbers and confidence stay in the app
      const [finding, step] = part.lines.map(each => oneLine(each.text));
      return {html: `${heading(part.title)}<p class="jp-ink" style="margin:0 0 6px;font-weight:600">${esc(finding || '')}</p>${step ? muted(step) : ''}`, text: [part.title, finding, step].filter(Boolean).join('\n')};
    }
    const button = part.button || more;
    const act = button ? quietLink(button.url, button.text) : '';
    const shown = part.lines.slice(0, SHOWN), left = Math.max(0, (part.n || part.lines.length) - shown.length);
    const title = `${part.n ? `${part.n} · ` : ''}${part.title}`;
    const lineText = each => [each.text, each.chip].filter(Boolean).join(' · ');
    if (kind === 'list') {
      const text = [title, ...shown.map(each => `  ${[each.text, each.sub].filter(Boolean).join(' · ')}${each.fit === undefined ? '' : ` (${each.fit})`}`), button && `${button.text}: ${button.url}`].filter(Boolean).join('\n');
      return {html: `${heading(title)}${shown.map(each => matchHtml({...each, chip: ''}, '')).join('')}${act}`, text};
    }
    const first = !todo && (todo = true);
    const items = shown.some(each => !plain(each)) ? shown : [];   // a mixed part shows its plain lines as items too; names only stay one row
    // Only items are counted: names can share one line, so a count of lines is no count of jobs.
    const moreLine = left && items.length ? mailText(locale, 'dailyMore', {count: left}) : '';
    // One line an item (who · what happened · date), at most SHOWN, then "+N more" and the part's one button; a part of names only (forms, questions): one row with its count and the names.
    const html = items.length
      ? items.map(each => row(`${bold(named(each))}${each.chip ? `<span class="jp-muted" style="color:${C.muted}"> · ${esc(each.chip)}</span>` : ''}`)).join('')
        + (moreLine ? row(muted(moreLine)) : '') + act
      : row(`${bold(esc(part.short || part.title))}${pill(part.short ? 0 : part.n)}${muted([part.short && !part.short.toLowerCase().includes(part.title.toLowerCase()) && part.title, part.lines.map(each => each.text).join(' · ')].filter(Boolean).join(' · '))}`) + act;
    const text = [title, ...(items.length ? items.map(each => `  ${lineText(each)}`) : [`  ${part.lines.map(each => each.text).join('; ')}`]), moreLine && `  ${moreLine}`, button && `${button.text}: ${button.url}`].filter(Boolean).join('\n');
    return {html: `${first ? heading(mailText(locale, 'dailyTodo')) : ''}${html}`, text: `${first ? `${mailText(locale, 'dailyTodo')}\n\n` : ''}${text}`};
  });
  return {html: drawn.map(each => each.html).join(''), text: drawn.map(each => each.text).join('\n\n')};
}

/** "3 forms to send, 1 reply": the words of the subject and title, from the first three parts that have a short form. */
export const subjectOf = parts => parts.filter(part => part.short).slice(0, 3).map(part => part.short).join(', ');
/** The subject: always starts with our name, so the person knows the mail at a glance (owner, 15 Dec 2026, chose "Jobadabra · 1 reply waiting, 38 ready to send"). */
export const subjectLine = (what, locale = 'en') => (/jobadabra/i.test(what) ? what : mailText(locale, 'dailySubject', {what})).slice(0, 150);

/** Whether this account's app hands over a daily list: its mails then join the daily message. A missing table (the migration did not run) or a failed read: no, so mail goes as before. */
export const joinsDaily = async (env, account) => !!(await env.STATS.prepare('SELECT 1 AS y FROM daily_lists l JOIN pro_devices d ON d.install = l.install WHERE d.account = ? LIMIT 1').bind(account).first().catch(() => null));
