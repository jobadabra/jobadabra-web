// The one daily message, its pure half: what an app may hand over, when a mail is due, and how it looks (owner, 13 Dec 2026: "One a day, joined"; picture approved 14 Dec 2026).
// The app writes the words in the person's language; this only checks, orders and draws them. Sending: api/daily.js. Guard: test/unit/api/daily.test.js.
import {LIGHT as C} from './mail-palette.js';
import {SITE, esc, pressLink} from './mail-frame.js';

const DAY = 86400000, MAX_PARTS = 10, MAX_LINES = 5, MAX_KEYS = 60;
export const HOUR = 10, UNTIL = 12;   // the person's own time: from 10:00, and not after 12:00 (a mail that could not go waits for the next day)

const line = (value, max) => String(value ?? '').replace(/\[\[press:\d+\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const own = url => { try { return new URL(String(url)).origin === SITE; } catch { return false; } };
const opens = url => own(url) && new URL(String(url)).pathname === '/open';   // the page that only opens the app, never one that saves something (/act)
const linkOf = given => (given && opens(given.url) && line(given.text, 60) ? {text: line(given.text, 60), url: String(given.url).slice(0, 300)} : null);

/** One line of a part, or null: {text, chip (its status), sub (the reason, one line), fit (0-100), url (its own /open link), see: {text, url} (the button that opens it), press (its Done, Not a job, Dismiss)}. An app from before 14 Dec 2026 sends the text, and maybe `press`. */
export function cleanLine(given) {
  const text = line(given?.text ?? given, 240), chip = line(given?.chip, 60), sub = line(given?.sub, 160), see = linkOf(given?.see);
  return text ? {text, ...(chip && {chip}), ...(sub && {sub}), ...(Number.isInteger(given?.fit) && given.fit >= 0 && given.fit <= 100 && {fit: given.fit}), ...(opens(given?.url) && {url: String(given.url).slice(0, 300)}), ...(see && {see}), ...(given?.press && {press: given.press})} : null;
}

/** One part as the mail may use it, or null. {id, row, n, short, title, lines: [cleanLine], more: {text, url} | null (under the lines: "See all 141"), button: {text, url} | null, keys, quiet, once}. `quiet`: the muted line at the end ("Done for you"); `once`: left out when the last mail already said all of it. */
export function cleanPart(given) {
  const title = line(given?.title, 120), id = line(given?.id, 24);
  if (!title || !/^[a-z-]+$/.test(id)) return null;
  const lines = (Array.isArray(given.lines) ? given.lines : []).slice(0, MAX_LINES).map(cleanLine).filter(Boolean);
  const button = given.button && own(given.button.url) && line(given.button.text, 60) ? {text: line(given.button.text, 60), url: String(given.button.url).slice(0, 300)} : null;
  return {id, row: line(given.row, 24), n: Math.max(0, Math.min(999, Math.floor(Number(given.n)) || 0)), short: line(given.short, 60), title, lines, more: linkOf(given.more), button,
    keys: (Array.isArray(given.keys) ? given.keys : []).slice(0, MAX_KEYS).map(key => line(key, 40)).filter(Boolean), quiet: given.quiet === true, once: given.once === true};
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

/** Parts of one kind our servers made on several runs, as one: the counts added up, the first lines kept. */
export function mergeParts(parts) {
  const found = new Map();
  for (const part of parts) {
    const has = found.get(part.id);
    found.set(part.id, has ? {...has, n: has.n + part.n, lines: [...has.lines, ...part.lines].slice(0, MAX_LINES), keys: [...has.keys, ...part.keys].slice(0, MAX_KEYS)} : part);
  }
  return [...found.values()];
}

/** The parts still worth saying: without those the last mail already said whole and that only happen once (an application sent, a match found). */
export const fresh = (parts, said) => parts.filter(part => !part.once || part.keys.some(key => !said.includes(key)));
/** Whether a mail would say anything the last one did not. */
export const changed = (parts, said) => parts.some(part => part.keys.some(key => !said.includes(key)));

const pill = n => (n ? ` <span class="jp-pill" style="display:inline-block;font-weight:700;font-size:12px;background:${C.soft};color:${C.softInk};border-radius:8px;padding:1px 7px;margin-left:4px">${n}</span>` : '');
const chipOf = text => (text ? ` <span class="jp-box jp-ink" style="display:inline-block;background:${C.quiet};color:${C.ink};border-radius:999px;font-size:12px;padding:1px 9px">${esc(text)}</span>` : '');
const fitOf = fit => (fit === undefined ? '' : `<td align="right" valign="top" style="padding:8px 0 0 10px"><span class="jp-fit" style="font:600 12px ui-monospace,Menlo,monospace;background:${C.goodSoft};color:${C.good};border-radius:999px;padding:3px 9px">${fit}</span></td>`);
const muted = text => `<span class="jp-muted" style="display:block;color:${C.muted};font-size:13px">${esc(text)}</span>`;
const plain = each => !['chip', 'sub', 'fit', 'url', 'see'].some(key => key in each);   // an older app's line: its words only

// One item: its name and status, the reason, then its buttons ("See it" first; `mark` is where api/mail-press.js draws the others).
function itemHtml(each, mark) {
  if (plain(each)) return `${muted(each.text)}${mark}`;
  const name = each.url ? `<a href="${esc(each.url)}" style="color:inherit;text-decoration:none">${esc(each.text)}</a>` : esc(each.text), buttons = `${each.see ? pressLink(each.see.url, each.see.text) : ''}${mark}`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td valign="top" style="padding:7px 0"><b class="jp-ink" style="font-weight:600">${name}</b>${chipOf(each.chip)}${each.sub ? muted(each.sub) : ''}${buttons && `<div>${buttons}</div>`}</td>${fitOf(each.fit)}</tr></table>`;
}
const itemText = (each, mark) => [`  ${[each.text, each.chip].filter(Boolean).join(' · ')}${each.fit === undefined ? '' : ` (${each.fit})`}`, each.sub && `  ${each.sub}`, each.url && !each.see && `  ${each.url}`, each.see && `${each.see.text}: ${each.see.url}`, mark].filter(Boolean).join('\n');

/** The body of `parts` for one install: {html, text, presses}. `[[press:n]]` marks where api/mail-press.js draws the buttons of presses[n]. */
export function drawParts(parts) {
  const presses = [], mark = each => (each.press ? `[[press:${presses.push(each.press) - 1}]]` : '');
  const drawn = parts.map(part => {
    if (part.quiet) return {html: `<p class="jp-muted jp-line" style="margin:0;padding:12px 0;border-top:1px solid ${C.line};color:${C.muted};font-size:13px">${esc(part.title)}</p>`, text: part.title};
    const lines = part.lines.map(each => [each, mark(each)]), more = part.more;
    return {html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="jp-line" style="border-top:1px solid ${C.line}"><tr><td style="padding:16px 0 12px"><b class="jp-ink" style="font-size:15px">${esc(part.title)}</b>${pill(part.n)}`
      + `${lines.map(each => itemHtml(...each)).join('')}${more ? pressLink(more.url, more.text) : ''}</td></tr></table>`,
      text: [`${part.n ? `${part.n} · ` : ''}${part.title}`, ...lines.map(each => itemText(...each)), more && `${more.text}: ${more.url}`].filter(Boolean).join('\n')};
  });
  return {html: drawn.map(each => each.html).join(''), text: drawn.map(each => each.text).join('\n\n'), presses};
}

/** "3 forms to send, 1 question, 1 reply": the subject and title, from the first three parts that have a short form. */
export const subjectOf = parts => parts.filter(part => part.short).slice(0, 3).map(part => part.short).join(', ');

/** Whether this account's app hands over a daily list: its mails then join the daily message. A missing table (the migration did not run) or a failed read: no, so mail goes as before. */
export const joinsDaily = async (env, account) => !!(await env.STATS.prepare('SELECT 1 AS y FROM daily_lists l JOIN pro_devices d ON d.install = l.install WHERE d.account = ? LIMIT 1').bind(account).first().catch(() => null));
