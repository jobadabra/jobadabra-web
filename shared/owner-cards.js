// Every owner Telegram message the Workers send, as one pure card builder each (shared/tg-card.js, the shape of the Central scout alert; owner, 10 Nov 2026: "how I should like to see all the others,
// in terms of readability"). A sender passes raw facts (never escaped, never a name or an e-mail address; the exceptions are the address of feedbackCard and of the two cards that use whoLine) and hands the payload's `text` to alertOwner with html: true.
// Why (10 Nov 2026): ~14 Worker files each built their own string (plain, HTML, emoji by taste); one file means a new alert cannot be a wall of text, and one test loops every builder
// through checkCard (test/unit/shared/owner-cards.test.js). The link is inside the card, so senders pass no `link` to alertOwner.
// Job: report health
import {stopWords} from './flow-words.js';
import {card, esc, plural} from './tg-card.js';

const SITE = 'https://www.jobadabra.top';
const site = (path, base = SITE) => `${base}${path}`;
const clock = iso => String(iso || '').slice(11, 16);

/**
 * A Sentry issue that is new, came back, or is spiking. `fix` is the fixer's {text} or null; `who` the person of its latest event for whoLine ({install, version, platform, os, own}), never an address.
 * Why (A305, 24 Dec 2026, owner: "what is the version using? Let's add the version in the telegram notification"): the release name read "vjobadabra@0.9.109"; the person line is the flow alerts' own.
 */
export function sentryCard(item, kind, {who = null, fix = null} = {}) {
  const crash = item.level === 'fatal';
  const word = ({new: ['New error', 'New crash'], regressed: ['Error came back', 'Crash came back'], spike: ['Error spike', 'Crash spike']}[kind] || ['Issue', 'Crash'])[crash ? 1 : 0];
  // The app's `NoAnswer (Notion)` only (another silent service is not Notion). The words are the owner's (23 Dec 2026).
  const silent = /NoAnswer \(Notion\)/.test(String(item.title));
  return card({level: crash ? 'red' : 'orange', headline: silent ? 'Notion did not answer in time' : `${word}: ${String(item.title).slice(0, 90)}`,
    why: silent ? [{icon: '📍', text: 'One read, no answer. What stayed empty is not known.'}] : item.culprit ? [{icon: '📍', text: String(item.culprit).slice(0, 110)}] : [], whyTitle: '',
    facts: [`👥 ${plural(Number(item.userCount) || 0, 'user')} · 🔁 ${plural(Number(item.count) || 0, 'event')}`, ...whoRows({who: who && whoLine({...who, address: ''}) ? [{...who, address: ''}] : [], installs: Number(item.userCount) || 0}), `🕐 First seen ${String(item.firstSeen || '').slice(0, 16).replace('T', ' ')} UTC · ${item.shortId}`],
    // The one link is the thing to act on: the fixer's pull request when it has one, else the issue.
    verdict: fix ? {ok: true, text: `Fixer: ${fix.text}`} : null, link: fix?.url ? {text: 'Open the fixer\'s pull request', url: fix.url} : {text: `Open ${item.shortId} in Sentry`, url: item.permalink}});
}

/** The one summary when more Sentry issues came than the hourly limit allows. */
export const sentryMoreCard = (held, base = SITE) => card({level: 'grey', headline: `${plural(held, 'more Sentry issue')} this hour`, verdict: {text: 'New, back or spiking: the list is on the Sentry page.'}, link: {text: 'Open Sentry', url: site('/admin/testing/sentry', base)}});

/** Fills on our servers that failed in the last day: {bad, n, slow, silent, latest (the newest ending's state), red, link}. The words are the owner's (23 Dec 2026). */
export function fillsFailedCard({bad, n, slow = 0, silent = 0, latest = '', red = false, link}) {
  const other = bad - slow - silent;   // the reasons add up to the headline's number
  const why = [slow && `${slow} ran out of time`, silent && `${silent} came back with no result`, other > 0 && `${other} failed for another reason`].filter(Boolean).join(', ');
  return card({level: red ? 'red' : 'orange', headline: `Forms filled on our servers: ${bad} of the last ${n} failed`,
    facts: [why && `${why}.`, latest && (latest === 'failed' ? 'The latest one failed too.' : 'The latest one worked.')].filter(Boolean), link});
}

/** Applications our servers sent whose employer page showed no confirmation, in the last day: {unsure, n (all it tried to send), red, link}. */
export const sendsUnsureCard = ({unsure, n, red = false, link}) => card({level: red ? 'red' : 'orange', headline: `Sent from our servers: ${unsure} of the last ${n} without a confirmation`,
  facts: ['The employer\'s page did not say it arrived. Each person is asked to check; nothing is sent again.'], link});

/** The one stop switch was pressed ({runs, pressed}), or the servers take new runs again (`on`). */
export const formServersCard = ({on = false, runs = 0, pressed = 0, link}) => (on ? card({level: 'green', headline: 'Form servers take new runs again', facts: ['Runs that were stopped do not start again by themselves.'], link})
  : card({level: 'red', headline: 'Form servers stopped for everyone', facts: [`${plural(runs, 'run')} ended. Nothing is filled or sent until you start them again.`, pressed ? `${plural(pressed, 'application')} may already have been sent and ${pressed === 1 ? 'was' : 'were'} left to finish.` : ''].filter(Boolean), link}));

/** Forms not started because our own site did not answer. The words are the owner's (23 Dec 2026). */
export const siteSilentCard = ({forms, link}) => card({level: 'orange', headline: `Our site did not answer: ${forms} forms not started today`, facts: ['Nothing was opened. They can be tried again.'], link});

/** Probe changes not told yet: rows = [{label, state: 'down'|'up', redSince, streak, reason}]. */
export function probeCard(rows, base = SITE) {
  const down = rows.filter(row => row.state === 'down').length;
  const headline = rows.length === 1 ? `${rows[0].label} is ${down ? 'down' : 'back up'}` : `${plural(rows.length, 'probe')} changed: ${down} down, ${rows.length - down} back up`;
  return card({level: down ? 'red' : 'green', headline, why: rows.map(row => ({icon: row.state === 'down' ? '🔴' : '🟢', text: row.state === 'down' ? `${row.label}: ${plural(row.streak, 'red')} in a row since ${clock(row.redSince)} UTC` : `${row.label}: was down since ${clock(row.redSince)} UTC`})), whyTitle: 'Probes',
    verdict: down ? {ok: false, text: String(rows.find(row => row.state === 'down').reason || 'No reason given.').slice(0, 120)} : {ok: true, text: 'All probes answer.'}, link: {text: 'Open the testing overview', url: site('/admin/testing/overview', base)}});
}

/** The night search check dropped: counts only, no persona, job or employer name. */
export function nightCard(verdict) {
  const why = [];
  if (verdict.reasons.includes('local')) why.push({icon: '📉', text: `Relevant local jobs ${verdict.local} against a usual ${Math.round(verdict.usual * 10) / 10}`});
  if (verdict.reasons.includes('employer-sites')) why.push({icon: '⏱', text: `Employer sites out of time in ${verdict.out}`});
  return card({level: 'orange', headline: `Night search: ${verdict.measured} of ${verdict.total} personas measured`, bar: {done: verdict.measured, total: verdict.total, doneWord: 'measured', restWord: 'missing'}, why,
    verdict: {ok: false, text: verdict.reasons.includes('measured') ? `It needs at least ${verdict.need} measured: the night run needs a look.` : 'The night run needs a look.'}, link: {text: 'Open the night search', url: site('/admin/job-search/lab?tab=night')}});
}
/**
 * Sources that brought no right job on the night just uploaded (owner, 11 Nov 2026, asked via AskUserQuestion: "Morning message: a source at 0 (Recommended)"): one row per source, counts only.
 * `lines` = [{label, readers, total, run}]: run is the night in a row at 0 (admin/search-source-zero.js zeroNow).
 */
export function sourceZeroCard(lines) {
  const one = lines.length === 1;
  return card({level: 'orange', headline: one ? `Night search: ${lines[0].label} brought no right job` : `Night search: ${lines.length} sources brought no right job`,
    why: lines.map(line => ({icon: '🔻', text: `${line.label}: 0 right jobs for ${line.readers === line.total ? `all ${line.total}` : `the ${line.readers} who read it of ${line.total}`} people, night ${line.run} in a row`})), whyTitle: '',
    verdict: {ok: false, text: 'A source that brings nothing is lost: its last run needs a look.'}, link: {text: 'Open the finish line', url: site('/admin/job-search/lab?tab=finish')}});
}
export const nightMissingCard = () => card({level: 'red', headline: 'Night search: no result last night', verdict: {ok: false, text: 'No night was filed by 06:30 UTC.'}, link: {text: 'Open the night search', url: site('/admin/job-search/lab?tab=night')}});

/** The employer list: 'copy-failed' {day}, 'publish-refused' {why}, 'kinds-dropped' {withKinds, previousKinds}. */
export function employerCard(kind, facts = {}) {
  if (kind === 'copy-failed') return card({level: 'red', headline: 'Employer list: the day\'s copy was not saved', why: [{icon: '🗂', text: `The copy of ${facts.day} could not be saved`}], verdict: {ok: false, text: 'The publish went through, but this day has no way back.'}});
  if (kind === 'publish-refused') return card({level: 'orange', headline: 'Employer list: a publish was refused', why: [{icon: '🛑', text: String(facts.why || 'a guard stopped it').slice(0, 120)}], verdict: {ok: true, text: 'The list stays as it was. Look at the central scout\'s last run.'}});
  return card({level: 'orange', headline: 'Employer list: most employer kinds were lost', bar: {done: facts.withKinds, total: facts.previousKinds, doneWord: 'feeds kept their kind', restWord: 'lost it'},
    verdict: {ok: false, text: 'It went through. If the scout did not mean it, restore the day before (index copies).'}});
}

/**
 * A line that stops something for everyone (shared/cap-alerts.js): 'approaching' (🟠 medium) or 'reached' (🔴 critical).
 * facts = {title, used, line (words, or null when unknown), done, total, word (the bar's numbers and unit), sees (what people get at the line), fix (what the owner can do, a lower-case phrase),
 *   why: [{icon, text}] and whyTitle (optional: what was hurt, in the body so the headline stays one short line)}.
 */
export function capCard(level, facts) {
  const reached = level === 'reached', measured = facts.used != null && facts.line != null;
  const words = facts.words || {reached: 'reached its stop', approaching: 'is approaching its stop', reopen: 'To reopen it', move: 'To move the stop'};   // shared/cloud-health.js brings its own
  return card({level: reached ? 'red' : 'orange', headline: `${facts.title} ${reached ? words.reached : words.approaching}${measured ? `: ${facts.used} of ${facts.line}` : ''}`,
    bar: measured && Number.isFinite(facts.total) ? {done: Math.min(facts.done, facts.total), total: facts.total, doneWord: `${facts.word} used`, restWord: 'left'} : null,
    why: facts.why || [], whyTitle: facts.whyTitle || '',
    verdict: {ok: false, text: `${reached ? 'Now' : `At ${facts.line ?? 'the stop'}`} ${facts.sees}. ${reached ? words.reopen : words.move}: ${facts.fix}.`}, link: facts.link || {text: 'Open the AI costs', url: site('/admin/ai/costs')}});
}

/**
 * The per-install lines since the last card, every 6 hours (shared/install-caps.js), one card per level: 'approaching' (🟠) or 'reached' (🔴).
 * rows = [{title, sees, fix, installs}], most installs first; a row is one line and how many installs met it (each install once a day per level).
 */
export function capGroupCard(level, rows) {
  const reached = level === 'reached', n = rows.reduce((sum, row) => sum + row.installs, 0);
  return card({level: reached ? 'red' : 'orange', headline: `Per-install lines ${reached ? 'reached' : 'approached'} since the last card (6 h): ${n} install${n === 1 ? '' : 's'}`,
    why: rows.map(row => ({icon: reached ? '🔴' : '🟠', count: row.installs, text: `${row.title}: ${row.sees}`})), whyTitle: '',
    facts: rows.slice(0, 3).map(row => `${row.title}: ${row.fix}`),
    verdict: {ok: false, text: reached ? 'Each of them sees its line now; one person is fine, many at once means a line is too low.' : 'They will see the line when they reach it; nothing to do unless many approach at once.'},
    link: {text: 'Open the AI costs', url: site('/admin/ai/costs')}});
}

/**
 * The person's words cut so that their ESCAPED text (what Telegram counts: "<" is 4 characters) is at most `max`; never inside a surrogate pair. -> {text, cut}.
 * Why (10 Nov 2026, code review of web#509): the sender cut at 3000 raw characters and the card at 1500, and a text heavy in < & > grew past the message limit and lost its whole body; one
 * measure, the escaped length, decides what is shown and whether "Full text" is told.
 */
export function fitWords(text, max = 3000) {
  const all = String(text ?? '');
  if (esc(all).length <= max) return {text: all, cut: false};
  let used = 0, end = 0;
  for (const char of all) {
    used += esc(char).length;
    if (used > max - 1) break;
    end += char.length;
  }
  return {text: `${all.slice(0, end).trimEnd()}…`, cut: true};
}

/** An e-mail address short enough for a card's line ("averylongname…@example.com"), or '' when the value is not one (a handle, or anything that needs escaping). */
export function shortAddress(value) {
  const [, name, host] = /^([\w.+%-]{1,64})@([\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,24})$/.exec(String(value ?? '').trim()) || [];
  return host ? `${name.length > 24 ? `${name.slice(0, 23)}…` : name}@${host.length > 30 ? `…${host.slice(-29)}` : host}` : '';
}

/** A feedback: facts = {version, platform, screen, install, address (a shortAddress, or ''; api/feedback.js decides which), text (already fitted by fitWords), attachments: ['Screenshot', ...], ref}. The person's words are a folded quote. */
export const feedbackCard = facts => card({level: 'grey', headline: `New feedback · v${facts.version} · ${facts.platform}`, body: facts.text, bodyMax: Infinity,
  facts: [`📍 ${facts.screen ? `${facts.screen} · ` : ''}install ${String(facts.install).slice(0, 8)}${facts.address ? ` · ${facts.address}` : ''}`, ...(facts.attachments?.length ? [`📎 ${facts.attachments.join(' · ')}`] : [])], link: {text: 'Open in the inbox', url: site(`/admin/feedback/inbox#${facts.ref}`)}});

/** A form was reported: {cause, requests, who, time}. */
export const formReportedCard = facts => card({level: 'orange', headline: `A form was reported: ${facts.cause}`, facts: [`📍 ${plural(Number(facts.requests) || 0, 'page response')} · install ${String(facts.who).slice(0, 8)} · ${facts.time} UTC`], link: {text: 'Open the reports', url: site('/admin/form-filling/reports')}});
export const formsMoreCard = () => card({level: 'grey', headline: 'More forms were reported today', verdict: {text: 'No more messages until tomorrow.'}, link: {text: 'Open the reports', url: site('/admin/form-filling/reports')}});
/** A report nobody fetched for `days` days: {days, day, cause, requests}, or {count, days} (summary). The fetch is by hand on the owner's Mac, so the card names the command. */
export const reportWaitingCard = facts => card({level: 'orange', headline: facts.count ? `${plural(facts.count, 'reported form')} have waited ${facts.days} days or more` : `A reported form has waited ${facts.days} days`,
  facts: facts.count ? [] : [`📍 ${facts.cause} · ${plural(Number(facts.requests) || 0, 'page response')} · sent ${facts.day}`], verdict: {text: 'Fetch on the Mac: node desktop/e2e/reports-fetch.mjs, then the offline replay.'},
  link: {text: 'Open the reports', url: site('/admin/form-filling/reports')}});

/** An account gave or changed its e-mail: {changed, install, total}. The address itself is on the Admin page. */
export const emailCard = facts => card({level: 'green', headline: `${facts.changed ? 'User e-mail changed' : 'New user e-mail'} · install ${String(facts.install).slice(0, 8)}`, facts: facts.total ? [`📧 ${plural(facts.total, 'install')} ${facts.total === 1 ? 'has' : 'have'} an e-mail`] : [], link: {text: 'Open the people list', url: site('/admin/growth/email?tab=people')}});

/** Feedback with no reply for 24 h: one ref, or a count (summary). */
export const overdueCard = facts => (facts.count ? card({level: 'orange', headline: `${plural(facts.count, 'feedback')} with no reply for 24 h`, link: {text: 'Open the inbox', url: site('/admin/feedback/inbox')}})
  : card({level: 'orange', headline: `Feedback ${facts.ref} has had no reply for 24 h`, facts: [`📍 from v${facts.version}`], link: {text: 'Open it', url: site(`/admin/feedback/inbox#${facts.ref}`)}}));

/** The feedback impact job could not suggest: {kind, failed, last}. */
export const impactDownCard = facts => card({level: 'orange', headline: `AI skipped (${facts.kind}): ${plural(facts.failed, 'feedback')} not rated`, why: [{icon: '🤖', text: String(facts.last || 'no answer').slice(0, 110)}], whyTitle: 'Last answer',
  verdict: {ok: true, text: 'You can still rate them by hand.'}, link: {text: 'Open the inbox', url: site('/admin/feedback/inbox')}});

/** A Pro early-access sign-up: {role, fromApp}. */
export const waitlistCard = facts => card({level: 'green', headline: `Pro early access sign-up${facts.role ? ` · ${facts.role}` : ''}`, facts: [facts.fromApp ? '📍 From the app' : '📍 From the website'], link: {text: 'Open the people list', url: site('/admin/growth/email?tab=people')}});

/** The "What's new" mail draft: {version, headline}. */
export const releaseMailCard = facts => card({level: 'green', headline: `What's new mail for ${facts.version} is ready`, body: facts.headline, verdict: {text: 'Open it, check the content, then ship it.'}, link: {text: 'Open the draft', url: site(`/admin/growth/email?release=${facts.version}`)}});

/** The "What's new" mail sent on its own at a stable release: {version, headline, sent, skipped, refused}. */
export const releaseMailSentCard = facts => card({level: facts.refused ? 'amber' : 'green', headline: facts.refused ? `What's new mail for ${facts.version} was not sent` : `What's new mail for ${facts.version} ${facts.more ? 'is sending: ' : ''}sent to ${facts.sent} ${facts.sent === 1 ? 'person' : 'people'}${facts.more ? ' so far, the rest in the next minutes' : ''}`,
  body: facts.refused ? `Why: ${facts.refused}. It is kept as a draft you can send by hand.` : facts.headline, link: {text: 'Open the mail', url: site(`/admin/growth/email?release=${facts.version}`)}});

/** The release's Instagram story, the caption under its picture: {version, account, state: 'offered' | 'posting' | 'posted' | 'skipped' | 'failed', why}. Pressing Post is the only way it goes out. */
export function storyCard({version, account = '', state = 'offered', why = ''}) {
  const to = account ? `@${account}` : 'Instagram', link = {text: `What's new in ${version}`, url: site('/changelog')};
  if (state === 'posting') return card({level: 'grey', headline: `Posting the ${version} story to ${to}…`, link});
  if (state === 'posted') return card({level: 'green', headline: `The ${version} story is on ${to}`, verdict: {ok: true, text: 'Instagram shows it for 24 hours.'}, link});
  if (state === 'skipped') return card({level: 'grey', headline: `The ${version} story was skipped`, verdict: {text: 'Nothing was posted.'}, link});
  if (state === 'failed') return card({level: 'orange', headline: `The ${version} story is not posted yet`, verdict: {ok: false, text: `Why: ${String(why || 'no reason given').slice(0, 200)}`}, link});
  return card({level: 'green', headline: `Instagram story for ${version} is ready`, verdict: {text: `Post puts it on ${to} for 24 hours.`}, link});
}

/** The story of the day, the caption under its video or picture: {tag, words, number, of, account, state: 'offered' | 'posting' | 'posted' | 'skipped' | 'missed' | 'failed', why, url (the post)}. Pressing Post is the only way it goes out. */
export function seriesCard({tag, words, number, of, account = '', state = 'offered', why = '', url = ''}) {
  const to = account ? `@${account}` : 'Instagram', name = `story ${number} of ${of}: ${tag}`, link = {text: 'Open Instagram stories in Admin', url: site('/admin/growth/instagram-stories')};
  if (state === 'posting') return card({level: 'grey', headline: `Posting ${name}…`, verdict: {text: 'This message says when it is out, or why not.'}, link});
  if (state === 'posted') return card({level: 'green', headline: `Posted ✓ ${name}`, verdict: {ok: true, text: `It is on ${to} for 24 hours.`}, link: url ? {text: 'See it on Instagram', url} : link});
  if (state === 'skipped') return card({level: 'grey', headline: `Skipped today: ${name}`, verdict: {text: 'Nothing was posted. It is offered again tomorrow.'}, link});
  if (state === 'missed') return card({level: 'grey', headline: `Not posted: ${name}`, verdict: {text: 'It is offered again in a newer message.'}, link});
  if (state === 'failed') return card({level: 'orange', headline: `Not posted yet: ${name}`, verdict: {ok: false, text: `Why: ${String(why || 'no reason given').slice(0, 200)}`}, link});
  return card({level: 'green', headline: `Instagram ${name}`, body: words, verdict: {text: `Post puts it on ${to} for 24 hours. Skip offers it again tomorrow.`}, link});
}
/** The list of daily stories ran out: {posted} = how many went out. */
export const storiesRunOutCard = ({posted}) => card({level: 'orange', headline: 'No stories left for tomorrow', facts: [`📸 All ${posted} stories are posted`], verdict: {ok: false, text: 'Ask Claude Code on your Mac for next week\'s stories (the weekly batch): type /instagram-stories weekly'}, link: {text: 'Open Instagram stories in Admin', url: site('/admin/growth/instagram-stories')}});

/** Instagram no longer accepts the token the stories are posted with: {why}. */
export const instagramTokenCard = ({why}) => card({level: 'orange', headline: 'Instagram access stopped working', why: [{icon: '🔑', text: `Instagram said: ${String(why || 'no reason given').slice(0, 160)}`}], whyTitle: '',
  verdict: {ok: false, text: 'Stories cannot be posted. It is checked every day; if this keeps coming, make a new token in the Meta app.'}, link: {text: 'Open the Meta apps', url: 'https://developers.facebook.com/apps/'}});

// The open line without a label of its own: the AI sometimes starts it "Still open:", which the card and the Build log page already say (owner's screenshot, 19 Dec 2026).
export const openLine = text => String(text || '').replace(/^\s*(?:\*\*)?still open\s*:\s*(?:\*\*)?\s*/i, '').trim();

/** The daily Build Log: {day, count, groups: [{emoji, title, lead, more}], open}. One message, top 3 goals + N more. */
export const digestCard = facts => card({level: facts.count ? 'green' : 'grey', headline: facts.count ? `Build log ${facts.day}: about ${plural(facts.count, 'PR')} merged` : `Build log ${facts.day}: nothing merged`,
  why: facts.groups.map(group => ({icon: group.emoji, text: `${group.title}: ${group.lead}${group.more > 0 ? ` +${group.more}` : ''}`})), whyTitle: facts.groups.length ? 'What we achieved' : '',
  verdict: openLine(facts.open) ? {text: `Still open: ${openLine(facts.open)}`} : null, link: {text: 'Open the Build log', url: site('/admin/agents/build-log')}});

/** The Admin "Test" button of a channel. */
export const testCard = name => card({level: 'grey', headline: `Test from Admin → Notifications (${name})`, verdict: {ok: true, text: 'If you read this, the channel works.'}});

// The shared scheduled-job alert (shared/job-alert.js; owner, 12 Nov 2026: "One shared alert"). `facts` = {name, repo, url} (the run's link; '' draws no link).
const jobFacts = facts => [`📦 ${facts.repo}`];
export const jobRedCard = facts => card({level: 'red', headline: `${facts.name} failed`, facts: jobFacts(facts), verdict: {ok: false, text: 'One message per red streak; the next one is when it works again.'},
  link: facts.url ? {text: 'Open the run', url: facts.url} : {text: 'Open Scheduled', url: site('/admin/operations/scheduled')}});
export const jobGreenCard = facts => card({level: 'green', headline: `${facts.name} works again`, facts: jobFacts(facts), verdict: {ok: true, text: 'The last run passed.'},
  link: facts.url ? {text: 'Open the run', url: facts.url} : {text: 'Open Scheduled', url: site('/admin/operations/scheduled')}});
// Why (11 Dec 2026): a workflow whose runs all end in startup_failure (GitHub refused the workflow, no log, no job) was told by nobody for a week (shared/job-alert.js alertNoStart).
export const jobNoStartCard = facts => card({level: 'red', headline: `${facts.name} does not start`, facts: jobFacts(facts), why: [{icon: '🚫', text: `GitHub ended its last ${facts.runs} runs in startup_failure: the workflow is refused before any job runs (the run page's annotation says why).`}], whyTitle: '',
  verdict: {ok: false, text: 'One message per streak; the next one is when it starts again.'}, link: facts.url ? {text: 'Open the run', url: facts.url} : {text: 'Open Scheduled', url: site('/admin/operations/scheduled')}});
export const jobStartsAgainCard = facts => card({level: 'green', headline: `${facts.name} starts again`, facts: jobFacts(facts), verdict: {ok: true, text: 'Its newest run started.'},
  link: facts.url ? {text: 'Open the run', url: facts.url} : {text: 'Open Scheduled', url: site('/admin/operations/scheduled')}});
export const jobNotStartedCard = facts => card({level: 'orange', headline: `Could not start ${facts.name}`, facts: jobFacts(facts), why: [{icon: '🚫', text: facts.why}], whyTitle: '',
  verdict: {ok: false, text: 'The Worker\'s start was refused; this job did not run on time. Once a day per job.'}, link: {text: 'Open Scheduled', url: site('/admin/operations/scheduled')}});

// Who a card is about. Version and system come from outside, so only their plain shape is shown.
const SYSTEMS = {darwin: 'macOS', win32: 'Windows', linux: 'Linux'};
const plain = value => (/^[\w.+-]{1,30}$/.test(String(value ?? '')) ? String(value) : '');
/** {install, version, platform, os, address} -> "install 3f9a21bc · v0.9.55 · Windows 10.0.26100 · ana@example.com"; a part that is not known is left out. */
const whoLine = ({install, version, platform, os, address, own} = {}) => [install && `install ${String(install).slice(0, 8)}`, plain(version) && `v${plain(version)}`,
  Object.hasOwn(SYSTEMS, platform || '') && `${SYSTEMS[platform]} ${plain(os)}`.trim(), address, own && '🧪 our own computer'].filter(Boolean).join(' · ');
/** The people of a card, one row each; the last one says how many more there are. */
const whoRows = facts => (facts.who || []).map((who, i, all) => `👤 ${whoLine(who)}${i === all.length - 1 && facts.installs > all.length ? ` · +${facts.installs - all.length} more` : ''}`);

// A key flow of the app that failed for people (shared/flow-alert.js): {label, version, rule, once, installs, failed, tries, stops: [[where, n]], who: up to 2 for whoLine, before, after}.
// `once`: a step a person does once (Connect Gmail…): yellow, never red (owner, 21 Dec 2026: "Yes, add it (Recommended)").
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const percent = share => `${Math.round(100 * share)}%`;
const flowLink = {text: 'Open Flow health', url: site('/admin/growth/app#flow-health')};
const people = n => plural(n, 'person', 'people');
const failedLast = ({at, version} = {}) => (at ? ` · last failed ${new Date(at).getUTCDate()} ${MONTHS[new Date(at).getUTCMonth()]} ${new Date(at).toISOString().slice(11, 16)} UTC${plain(version) && ` on ${plain(version)}`}` : '');
const flowHeadline = ({rule, once, label, version, installs, before, after}) => (rule === 'rate' ? `${label} works less often: ${percent(after)}, was ${percent(before)}`
  : once ? `${label} failed for ${people(installs)} in ${version}` : `${label} is broken in ${version}`);
// Sent and confirmed by the site, only our record failed: not "broken". Only when every failure is that. The words are the owner's (23 Dec 2026).
const onlyUnsaved = ({rule, failed, stops}) => rule !== 'rate' && failed > 0 && stops.reduce((sum, [where, n]) => sum + (where === 'send: not-saved' ? n : 0), 0) === failed;
export const flowBrokenCard = facts => (onlyUnsaved(facts) ? unsavedCard(facts) : brokenCard(facts));
const unsavedCard = facts => card({level: facts.once ? '🟡' : 'red', headline: `Sent, but not saved as Sent (${facts.version})`,
  facts: [`${facts.failed} of ${plural(facts.tries, 'try', 'tries')}: the site confirmed the application, but Jobadabra could not record it.`, ...whoRows(facts)],
  verdict: {ok: false, text: 'It may still show as not sent.'}, link: flowLink});
const brokenCard = facts => card({level: facts.once ? '🟡' : 'red', headline: flowHeadline(facts),
  facts: [facts.rule === 'rate' ? `📉 Last 7 days against the 7 before${failedLast(facts.lastFailed)}` : `📊 ${facts.failed} of ${plural(facts.tries, 'try', 'tries')} failed in 24 h${facts.installs > 1 ? ` · ${people(facts.installs)}` : ''}`,
    ...whoRows(facts)],
  why: facts.stops.map(([where, n]) => ({icon: '📍', text: `${stopWords(where)} ×${n}`})), whyTitle: 'What went wrong',
  verdict: {ok: false, text: facts.rule === 'rate' ? 'One message until it works again.' : 'One message for each cause until it works again.'}, link: flowLink});
export const flowBackCard = facts => card({level: 'green', headline: facts.rule === 'rate' ? `${facts.label} works as often as before` : `${facts.label} works again in ${facts.version}`,
  verdict: {ok: true, text: facts.rule === 'rate' ? 'The drop is gone.' : facts.once ? 'People get through.' : 'The last 3 tries worked.'}, link: flowLink});

// Applying (shared/reliability-alert.js). The owner's words (23 Dec 2026, on the drawn messages): "Yes, with the 2 texts".
const appNumbers = {text: 'Open the app numbers', url: site('/admin/growth/app#applications')};
const HELD_WHY = {our_mark: 'the answer still had one of our internal notes in it', old_date: 'the answer gave a date that has already passed'};
export const heldCard = ({forms, reasons, version}) => card({level: 'orange', headline: 'An answer was held back before it reached a form',
  facts: [`${plural(forms, 'form')}: ${reasons.map(reason => HELD_WHY[reason]).join('; ') || 'our last check stopped the answer. The reason was not recorded'}.`, `Version ${version}.`], link: appNumbers});
export const checksCard = ({version, after, before}) => card({level: 'orange', headline: `More forms stopped at a site check since ${version}`,
  facts: [`${after.stopped} of ${after.of} applications, it was ${before.stopped} of ${before.of} before.`], link: appNumbers});
export const nothingLearnedCard = ({installs, last}) => card({level: 'orange', headline: '10 forms in a row used AI answers and nothing was learned',
  facts: [`${plural(installs, 'installation')}. The last form was on ${new Date(last).getUTCDate()} ${MONTHS[new Date(last).getUTCMonth()]}.`], link: appNumbers});

// A problem the app noticed by itself (shared/problem-alert.js): {title, where, version, installs, times, who: up to 2 for whoLine}. No rate: a problem has no count of good tries.
// Why these words (21 Dec 2026, owner, asked via AskUserQuestion with the red and green samples, "May it ship with these words?"): "Yes, as written (Recommended)".
const problemLink = {text: 'Open Problems', url: site('/admin/growth/app#problems')};
export const problemCard = facts => card({level: facts.ours ? '🟡' : 'red', headline: `${facts.ours ? 'Our own computer: ' : ''}${facts.title} (${facts.version})`,
  why: facts.where ? [{icon: '📍', text: facts.where}] : [], whyTitle: 'What the app noticed',
  facts: [`📊 ${plural(facts.installs, 'install')}, ${plural(facts.times, 'time')}`, ...whoRows(facts)],
  verdict: {ok: false, text: facts.ours ? 'Ours is told once a week. A real person with it is still told, in red.' : 'One message for this cause until it is quiet for 7 days.'}, link: problemLink});
export const problemQuietCard = facts => card({level: 'green', headline: `Quiet again: ${facts.title} (${facts.version})`, verdict: {ok: true, text: `Not reported for 7 days, and ${facts.version} is still in use.`}, link: problemLink});

// One person's Always on search that failed (shared/always-on-alert.js): the run row {id, error} and `who` it was for whoLine; `error` is masked already (shared/hosted.js reasonOf).
const cloudLogLink = {text: 'Open Cloudflare Observability', url: 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/observability'};
export const alwaysOnFailedCard = run => card({level: 'red', headline: 'An Always on search failed', why: [{icon: '📍', text: run.error || 'It gave no reason: its container stopped, or could not say'}], whyTitle: '',
  facts: [...(whoLine(run.who) ? [`👤 ${whoLine(run.who)}`] : []), `🔎 1 person got no new jobs from it · ${run.id}`], verdict: {ok: false, text: 'At most one message a day for each person.'}, link: cloudLogLink});
export const alwaysOnBackCard = () => card({level: 'green', headline: 'Always on works again', verdict: {ok: true, text: 'The next search of a person whose search had failed ended well.'}, link: cloudLogLink});

// A fixed job source that stopped working (shared/source-alert.js): {label, why, days}. Public site names and counts only.
const sourceLink = {text: 'Open Scouting', url: site('/admin/job-search/scouting')};
export const sourceDownCard = facts => card({level: 'red', headline: `${facts.label} stopped working`, why: [{icon: '📍', text: facts.why}], whyTitle: '',
  verdict: {ok: false, text: `Bad ${plural(facts.days, 'day')} in a row. Searches go on without it, and nobody using the app is told. One message until it is back.`}, link: sourceLink});
export const sourceBackCard = facts => card({level: 'green', headline: `${facts.label} works again`, verdict: {ok: true, text: 'Searches use it again.'}, link: sourceLink});

// The Monday message about how people use the app (shared/app-usage-weekly.js): counts of the last 7 days against the 7 before; `loss` = the step that loses most people over 90 days, or null.
const usageLink = {text: 'Open App usage', url: site('/admin/growth/app-usage')};
// One line, only when 2 or more people met it: {button, screen, people, searches, searchers} from shared/app-usage-weekly.js stuckOf.
const stuckLine = stuck => [stuck.button && `Seems stuck: "${stuck.button}" in ${stuck.screen[0].toUpperCase()}${stuck.screen.slice(1)}, nothing happened for ${people(stuck.people)}`,
  stuck.searches && `${stuck.searches} ⌘K searches found nothing, ${people(stuck.searchers)}`].filter(Boolean).join('. ');
// One line, only when a feature stands out: {name, unseen, unused, used, hidden} from shared/feature-steps.js leastUsed. All time, not the week: a step is told once per person.
const featureLine = ({name, unseen, unused, used, hidden}) => (hidden ? `${name}: ${unseen} of ${unseen + unused + used} people never saw it` : `${name}: ${people(unused + used)} saw it, ${used || 'none'} used it`);
const usageWhy = ({loss, feature}) => {
  const stop = loss && `${loss.lost} of ${loss.of} got to ${loss.after} but not to ${loss.before}`;
  if (!feature) return {why: loss ? [{icon: '📍', text: stop}] : [], whyTitle: 'Where most people stop, 90 days'};
  return {why: [...(loss ? [{icon: '📍', text: `${stop} (90 days)`}] : []), {icon: '💤', text: featureLine(feature)}], whyTitle: 'Worth a look'};
};
export const usageWeekCard = facts => card({level: 'green', headline: `${people(facts.people)} used the app in the last 7 days, ${facts.before} in the 7 before`,
  facts: [`🧭 Setup: ${facts.started} started · ${facts.finished} finished`, `🔎 ${facts.searched} searched · 📄 ${facts.kits} made a kit · ✅ ${facts.applied} applied`, `⏱ ${facts.minutes} min in the app, ${facts.minutesBefore} in the 7 days before`],
  ...(facts.stuck ? {verdict: {ok: false, text: `${stuckLine(facts.stuck)}.`}} : {}),   // not a fact line: the card keeps three of those and drops the rest
  ...usageWhy(facts), link: usageLink});
export const usageWeekUnreadCard = () => card({level: 'orange', headline: 'The app usage of the last 7 days could not be read', verdict: {ok: false, text: 'PostHog did not answer between 9:00 and 12:00.'}, link: usageLink});

// Feature adoption (shared/adoption-watch.js): numbers only, never an install. `watch` is its WATCH (the thresholds), so the words say the same numbers the code judges by.
const adoptionLink = {text: 'Open Feature adoption', url: site('/admin/growth/feature-adoption')};
const moved = points => points > 0 ? `▲${points}` : points < 0 ? `▼${-points}` : '±0';
/** The Monday digest: installs reporting, the key switches with this week's share and its move in points, the best and worst mover. `week` is weekOf()'s answer. */
export function adoptionWeekCard(week, watch) {
  const shown = week.rows.map(row => `${row.label} ${row.share}%${week.judged && row.points !== null ? ` ${moved(row.points)}` : ''}`);
  const rises = week.rises.map(row => `${row.label} ${moved(row.points)} pts`).join(', ');
  const headline = `Feature adoption: ${plural(week.installs, 'install')} reported this week${week.judged ? `, ${week.before} the week before` : ''}${rises ? ` · ${rises}` : ''}`;
  const verdict = !week.judged ? {ok: null, text: `Too few installs to judge (${watch.minInstalls} needed in each week): no trend this week.`}
    : week.best || week.worst ? {ok: !week.worst || week.worst.points > -watch.dropPoints, text: [week.best && `Best: ${week.best.label} ${moved(week.best.points)} pts`, week.worst && `Worst: ${week.worst.label} ${moved(week.worst.points)} pts`].filter(Boolean).join(' · ')}
      : {ok: true, text: 'No key switch moved this week.'};
  return card({level: week.judged && week.rises.length ? 'green' : 'grey', headline, facts: [0, 3, 5].map((from, i) => shown.slice(from, [3, 5, 7][i]).join(' · ')).filter(Boolean), verdict, link: adoptionLink});
}
/** PostHog did not answer between 9:00 and 12:00 on Monday. */
export const adoptionUnreadCard = () => card({level: 'orange', headline: 'Feature adoption of the last week could not be read', verdict: {ok: false, text: 'PostHog did not answer between 9:00 and 12:00.'}, link: adoptionLink});
/** What went bad today: problemsOf()'s rows (a key switch down, or a setting being switched off). */
export function adoptionDropCard(problems, watch) {
  const first = problems[0], headline = first.kind === 'drop' ? `Feature adoption: ${first.label} dropped ${-first.points} points this week` : `Feature adoption: ${first.label} switched off by ${plural(first.recent, 'install')} this week`;
  const why = problems.map(row => row.kind === 'drop' ? {icon: '📉', text: `${row.label}: ${row.was}% → ${row.now}% of ${plural(row.installs, 'install')} (${moved(row.points)} pts)`}
    : {icon: '🔁', text: `${row.label}: switched off by ${row.recent}, ${row.was} the week before`});
  return card({level: 'orange', headline, why, whyTitle: `Last 7 days against the 7 before (alert at ▼${watch.dropPoints} pts, or ${watch.offTimes}× the switch-offs)`, verdict: {ok: false, text: 'The page splits it by version and system: a release or one system points to a bug.'}, link: adoptionLink});
}
