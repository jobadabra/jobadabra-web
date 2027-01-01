// The mails we send, by name. shared/mail.js puts each through the frame (shared/mail-frame.js: logo, title, button, footer with the unsubscribe and settings links) and adds the headers. A template says its list
// ('service', 'releases' or 'tips': shared/mail-lists.js), whether it is `essential` (a sign-in code: not stopped by an unsubscribe), and builds subject, title, content (text and html) and an optional one `button` from plain data. Guard: test/unit/shared/mail/mail.test.js.
import {titlesOf} from '../desktop/lib/target-roles.js';
import {mailText} from './mail-copy.js';
import {appButton} from './app-needs.js';
import {purchaseCreditWords} from './credit-purchase-words.js';
import {codeBox, esc, jobRows, jobText, link} from './mail-frame.js';
import {LIGHT as C} from './mail-palette.js';
import {releaseHtml, releaseSubject, releaseText, releaseTitle} from './mail-release.js';
import {notificationLocale} from './notification-language.js';
import {INACTIVE_DAYS} from './hosted.js';
import {FREE_APPLICATIONS} from './trial.js';

// A message the app or an Always on run would send on Telegram, in the same layout: data {subject, html, text, buttons: [{text, url}], confirmUrl} (html/text from api/mail-html.js).
// The first button is the frame's one orange button; the others are links under the text.
const moreHtml = (buttons = [], app, locale) => buttons.slice(1).map(b => appButton(b, app, locale)).map(b => `<p>${link(b.url, b.text)}</p>`).join('');
const moreText = (buttons = [], app, locale) => buttons.slice(1).map(b => appButton(b, app, locale)).map(b => `${b.text}: ${b.url}`).join('\n');
const confirmHtml = (url, locale) => (url ? `<p>${mailText(locale, 'confirmReminderHtml', {confirm: link(url, mailText(locale, 'confirmAction'))})}</p>` : '');
const confirmText = (url, locale) => (url ? mailText(locale, 'confirmReminderText', {url}) : '');
const first = (buttons = [], app, locale) => (buttons[0] ? appButton({label: buttons[0].text, url: buttons[0].url}, app, locale) : null);

const SITE = 'https://www.jobadabra.top';
const muted = text => `<p class="jp-muted" style="margin:0 0 14px;color:${C.muted};font-size:13.5px">${esc(text)}</p>`;

const strings = values => Array.isArray(values) ? values.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()) : [];
const searchText = (search, joined) => {
  const roles = strings(titlesOf(search || {}));
  const where = ['top_tier', 'country_wide', 'abroad'].flatMap(tier => strings(search?.locations?.[tier])).join(', ');
  const firstRoles = roles.slice(0, 3).join(', ') + (roles.length > 3 ? ` +${roles.length - 3}` : '');
  return [firstRoles, where].filter(Boolean).join(joined);
};
const digestSearch = (search, locale) => { const said = searchText(search, ' · '); return said ? mailText(locale, 'digestSearch', {search: said}) : ''; };
const dayText = (at, locale) => new Intl.DateTimeFormat(notificationLocale(locale).replace(/^en$/, 'en-GB'), {day: 'numeric', month: 'long', timeZone: 'UTC'}).format(new Date(at || 0));
// The question before the pause, line by line; a search we cannot name is not asked about.
const askLines = ({days, away, pausesAt, search, locale} = {}) => {
  const said = searchText(search, ', ');
  return [mailText(locale, 'askAway', {days: away}), said && mailText(locale, 'askSearch', {search: said}), mailText(locale, 'askWhat', {days, date: dayText(pausesAt, locale)})].filter(Boolean);
};

const restoredLine = (computer, locale) => (computer ? mailText(locale, 'restoredOn', {computer}) : mailText(locale, 'restoredBody'));

// A new device's name is what that device says of itself: no address or markup of it reaches the mail (a mail program would turn "name.tld" into a link). An empty rest is the kind of device.
const KIND_NAMES = {mac: 'Mac', windows: 'Windows', linux: 'Linux', iphone: 'iPhone'};
const plainName = (name, kind) => String(name || '').replace(/<[^>]*>/g, ' ').replace(/[a-z][a-z0-9+.-]*:\/\//gi, ' ').replace(/\.local\b/gi, ' ')
  .replace(/\.(?=\p{L})|(?<=\p{L})\.|[<>&"`*[\]()/\\@:]/gu, ' ').replace(/\s+/g, ' ').trim() || KIND_NAMES[kind] || 'Jobadabra';
const signedInLine = ({name, kind, at, timeZone = 'UTC', locale} = {}) => {
  const when = new Date(at || 0), speak = notificationLocale(locale).replace(/^en$/, 'en-GB');
  return mailText(locale, 'newDeviceBody', {name: plainName(name, kind),
    date: new Intl.DateTimeFormat(speak, {day: 'numeric', month: 'long', year: 'numeric', timeZone}).format(when),
    time: new Intl.DateTimeFormat(speak, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone, ...(timeZone === 'UTC' && {timeZoneName: 'short'})}).format(when)});
};

const deletedLine = (computer, locale) => (computer ? mailText(locale, 'storeDeletedOn', {computer}) : mailText(locale, 'storeDeletedBody'));
const takenLine = (computer, locale) => (computer ? mailText(locale, 'storeTakenOn', {computer}) : mailText(locale, 'storeTakenBody'));

export const TEMPLATES = {
  message: {list: 'service',
    subject: ({subject} = {}) => String(subject || 'Jobadabra').slice(0, 150),
    title: ({title, subject} = {}) => String(title || subject || 'Jobadabra').slice(0, 150),   // the daily mail's title is its subject without our name
    button: ({buttons, appVersion, locale} = {}) => first(buttons, appVersion, locale),
    text: ({text, buttons, confirmUrl, appVersion, locale} = {}) => [text, moreText(buttons, appVersion, locale)].filter(Boolean).join('\n\n') + confirmText(confirmUrl, locale),
    html: ({html, buttons, confirmUrl, appVersion, locale} = {}) => `${html}${moreHtml(buttons, appVersion, locale)}${confirmHtml(confirmUrl, locale)}`},
  welcome: {list: 'service',
    subject: ({locale} = {}) => mailText(locale, 'welcomeSubject'),
    title: ({locale} = {}) => mailText(locale, 'welcomeTitle'),
    button: ({confirmUrl, locale} = {}) => (confirmUrl ? {label: mailText(locale, 'confirmAction'), url: confirmUrl} : null),
    text: ({locale} = {}) => `${mailText(locale, 'welcomeBody')}\n\n${mailText(locale, 'welcomeIgnore')}`,
    html: ({locale} = {}) => `<p>${mailText(locale, 'welcomeBody')}</p>${muted(mailText(locale, 'welcomeIgnore'))}`},
  'confirm-resend': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'welcomeSubject'),
    title: ({locale} = {}) => mailText(locale, 'confirmAction'),
    button: ({confirmUrl, locale} = {}) => (confirmUrl ? {label: mailText(locale, 'confirmAction'), url: confirmUrl} : null),
    text: ({locale} = {}) => `${mailText(locale, 'resendBody')}\n\n${mailText(locale, 'resendIgnore')}`,
    html: ({locale} = {}) => `<p>${mailText(locale, 'resendBody')}</p>${muted(mailText(locale, 'resendIgnore'))}`},
  'feedback-update': {list: 'service', heldByStops: true,
    subject: ({locale} = {}) => mailText(locale, 'feedbackSubject'),
    title: ({kind, locale} = {}) => mailText(locale, kind === 'fixed' ? 'feedbackFixedTitle' : 'feedbackThanksTitle'),
    text: ({on, excerpt, message, locale} = {}) => `${mailText(locale, 'feedbackQuoted', {on, excerpt})}\n\n${message}`,
    html: ({on, excerpt, message, locale} = {}) => `${muted(mailText(locale, 'feedbackQuoted', {on, excerpt}))}<p>${esc(message)}</p>`},
  'export-code': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'exportCodeSubject'),
    title: ({locale} = {}) => mailText(locale, 'exportCodeSubject'),
    text: ({code, locale} = {}) => `${mailText(locale, 'codeLine', {code})}\n\n${mailText(locale, 'exportCodeBody')}`,
    html: ({code, locale} = {}) => `${codeBox(code)}${muted(mailText(locale, 'exportCodeBody'))}`},
  'account-code': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'codeSubject'),
    title: ({locale} = {}) => mailText(locale, 'codeTitle'),
    text: ({code, locale} = {}) => `${mailText(locale, 'codeLine', {code})}\n\n${mailText(locale, 'codeInstructions')}`,
    html: ({code, locale} = {}) => `${codeBox(code)}${muted(mailText(locale, 'codeInstructionsHtml'))}`},
  'new-device': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'newDeviceSubject'),
    title: ({locale} = {}) => mailText(locale, 'newDeviceSubject'),
    text: data => signedInLine(data),
    html: data => `<p>${esc(signedInLine(data))}</p>`},
  'restore-code': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'restoreCodeSubject'),
    title: ({locale} = {}) => mailText(locale, 'restoreCodeTitle'),
    text: ({code, locale} = {}) => `${mailText(locale, 'codeLine', {code})}\n\n${mailText(locale, 'restoreCodeBody')}`,
    html: ({code, locale} = {}) => `${codeBox(code)}${muted(mailText(locale, 'restoreCodeBody'))}`},
  'data-restored': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'restoredSubject'),
    title: ({locale} = {}) => mailText(locale, 'restoredTitle'),
    text: ({computer, locale} = {}) => `${restoredLine(computer, locale)}\n\n${mailText(locale, 'restoredNotYou')}`,
    html: ({computer, locale} = {}) => `<p>${esc(restoredLine(computer, locale))}</p><p>${esc(mailText(locale, 'restoredNotYou'))}</p>`},
  'store-deleted': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'storeDeletedTitle'),
    title: ({locale} = {}) => mailText(locale, 'storeDeletedTitle'),
    text: ({computer, locale} = {}) => `${deletedLine(computer, locale)}\n\n${mailText(locale, 'storeDeletedNotYou')}`,
    html: ({computer, locale} = {}) => `<p>${esc(deletedLine(computer, locale))}</p><p>${esc(mailText(locale, 'storeDeletedNotYou'))}</p>`},
  'store-taken': {list: 'service', essential: true,
    subject: ({locale} = {}) => mailText(locale, 'storeTakenTitle'),
    title: ({locale} = {}) => mailText(locale, 'storeTakenTitle'),
    text: ({computer, locale} = {}) => `${takenLine(computer, locale)}\n\n${mailText(locale, 'storeTakenNotYou')}`,
    html: ({computer, locale} = {}) => `<p>${esc(takenLine(computer, locale))}</p><p>${esc(mailText(locale, 'storeTakenNotYou'))}</p>`},
  digest: {list: 'service',
    subject: ({total, matches = [], locale} = {}) => mailText(locale, 'digestSubject', {count: total ?? matches.length}),
    title: ({total, matches = [], locale} = {}) => mailText(locale, 'digestTitle', {count: total ?? matches.length}),
    button: ({openUrl, appVersion, locale} = {}) => appButton({label: mailText(locale, 'openInApp'), url: openUrl || `${SITE}/open?view=jobs`}, appVersion, locale),
    text: ({matches = [], search, locale} = {}) => [digestSearch(search, locale), jobText(matches, locale)].filter(Boolean).join('\n\n'),
    html: ({matches = [], total, search, locale} = {}) => {
      const searched = digestSearch(search, locale);
      return `${searched ? muted(searched) : ''}${(total ?? matches.length) > matches.length ? muted(mailText(locale, 'topMatches', {shown: matches.length, total})) : ''}${jobRows(matches, locale)}`;
    }},
  'trial-left': {list: 'service',
    subject: ({left, locale} = {}) => mailText(locale, 'trialLeft', {count: left}),
    title: ({left, locale} = {}) => mailText(locale, 'trialLeft', {count: left}),
    text: ({left, limit = FREE_APPLICATIONS, locale} = {}) => `${mailText(locale, 'trialOpening', {count: left, number: left, limit})}\n${mailText(locale, 'trialClosing')}`,   // limit: the person's own number (30 on their own AI, shared/trial.js)
    html: ({left, limit = FREE_APPLICATIONS, locale} = {}) => `<p>${mailText(locale, 'trialOpening', {count: left, number: `<b>${esc(left)}</b>`, limit})}</p><p>${mailText(locale, 'trialClosing')}</p>`},
  'trial-ending': {list: 'service',
    subject: ({days, locale} = {}) => mailText(locale, 'trialEndingSubject', {count: days}),
    title: ({days, locale} = {}) => mailText(locale, 'trialEndingSubject', {count: days}),
    button: ({pricingUrl, locale} = {}) => ({label: mailText(locale, 'seeDetails'), url: pricingUrl}),
    text: ({days, locale} = {}) => mailText(locale, 'trialEndingBody', {count: days, number: days}),
    html: ({days, locale} = {}) => `<p>${mailText(locale, 'trialEndingBody', {count: days, number: `<b>${esc(days)}</b>`})}</p>`},
  // The two mails of a search that goes on without the app (admin/mail-lifecycle.js away; the words are the owner's, 23 Dec 2026).
  'always-on-ask': {list: 'service',
    subject: ({pausesAt, locale} = {}) => mailText(locale, 'askSubject', {date: dayText(pausesAt, locale)}),
    title: ({pausesAt, locale} = {}) => mailText(locale, 'askSubject', {date: dayText(pausesAt, locale)}),
    button: ({keepUrl, locale} = {}) => (keepUrl ? {label: mailText(locale, 'askButton'), url: keepUrl} : null),
    text: data => askLines(data).join('\n\n'),
    html: data => askLines(data).map(line => `<p>${esc(line)}</p>`).join('')},
  'always-on-paused': {list: 'service',
    subject: ({reason, locale} = {}) => mailText(locale, reason === 'inactive' ? 'pausedSubjectInactive' : 'pausedSubjectExpired'),
    title: ({reason, locale} = {}) => mailText(locale, reason === 'inactive' ? 'pausedTitleInactive' : 'pausedTitleExpired'),
    button: ({reason, pricingUrl, pro, keepUrl, locale} = {}) => (reason === 'inactive' ? (keepUrl ? {label: mailText(locale, 'pausedButton'), url: keepUrl} : null) : pro ? {label: mailText(locale, 'keepRunning'), url: pricingUrl} : null),
    text: ({reason, idle = INACTIVE_DAYS, locale} = {}) => mailText(locale, reason === 'inactive' ? 'pausedBodyInactive' : 'pausedBodyExpired', {days: idle, count: idle}),
    html: ({reason, idle = INACTIVE_DAYS, locale} = {}) => `<p>${mailText(locale, reason === 'inactive' ? 'pausedBodyInactive' : 'pausedBodyExpired', {days: idle, count: idle})}</p>`},
  'always-on-test': {list: 'service', heldByStops: true,   // Why (review of hr-32): it measures whether alerts reach the person, so every stop alerts obey holds it too
    subject: ({locale} = {}) => mailText(locale, 'testSubject'),
    title: ({locale} = {}) => mailText(locale, 'testTitle'),
    text: ({locale} = {}) => mailText(locale, 'testBody'),
    html: ({locale} = {}) => `<p>${mailText(locale, 'testBody')}</p>`},
  'pro-launch': {list: 'tips', waitlistToo: true,
    subject: ({locale} = {}) => mailText(locale, 'proSubject'),
    title: ({locale} = {}) => mailText(locale, 'proSubject'),
    button: ({pricingUrl, locale} = {}) => ({label: mailText(locale, 'seePro'), url: pricingUrl}),
    text: ({pro, proAi, locale} = {}) => mailText(locale, 'proBody', {pro, proAi, credit: purchaseCreditWords('pro-ai', locale)}),
    html: ({pro, proAi, locale} = {}) => `<p>${mailText(locale, 'proBody', {pro: esc(pro), proAi: esc(proAi), credit: purchaseCreditWords('pro-ai', locale)})}</p>`},
  release: {list: 'releases', subject: releaseSubject, title: releaseTitle, text: releaseText, html: releaseHtml},
};
