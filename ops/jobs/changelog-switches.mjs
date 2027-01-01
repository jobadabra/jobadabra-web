// Which features are switched off for everyone, so the What's new writer (jobs/changelog-publish.mjs) leaves them out, and tells each once, in the first version published after its switch goes on.
// Why (23 Dec 2026): the writer sees commit titles only, and 0.9.100 told everyone "Continue forms filled in the cloud" while READY_CLOUD was off. A title cannot say its feature is closed; the site's settings can.
// "On" means on for everyone: only the exact word "on" in [vars] of workers/www/wrangler.toml. "off", a missing line, the owner's install or a list of installs all count as closed.
// Guard: test/unit/jobs/changelog-switches.test.js (a new setting that is "off" fails it until it is named here).
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';

const FILE = 'workers/www/wrangler.toml';
const SERVERS = /\bservers?\b|\bcloud\b/i;

// covers: what the AI must leave out. floor: used on the titles only when the AI cannot be reached. announce: the line for the day it opens (the page's own word rules hold). named: its "on" reaches named test installs only.
// The announce words are NOT YET APPROVED by the owner (23 Dec 2026): show them to the owner before a switch goes on for everyone; nothing uses them until then.
export const SWITCHES = {
  READY_CLOUD: {covers: 'application forms that Jobadabra\'s own servers (the cloud) fill while the person\'s computer is off: asking for the agreement, preparing, filling, keeping, showing, continuing or checking such a form', floor: SERVERS,
    announce: {emoji: '☁️', lead: 'Forms filled with your computer off', text: 'With Always on, our servers can fill your application forms while your computer is off, once you agree in the app.'}},
  READY_AUTO: {covers: 'applications that Jobadabra\'s own servers (the cloud) send by themselves while the person\'s computer is off, and what the app shows about them (receipts, results, limits)', floor: SERVERS,
    announce: {emoji: '📨', lead: 'Apply for me with your computer off', text: 'If you turned on Apply for me and Always on, scheduled applications can also go out while your computer is off.'}},
  READY_HOLD: {named: true, covers: 'a form kept open on Jobadabra\'s own servers (the cloud) for the person to continue or send later', floor: SERVERS,
    announce: {emoji: '📝', lead: 'Continue a form later', text: 'A form our servers filled stays open for a day, so you can finish it when you are back.'}},
  READY_PHONE: {named: true, covers: 'opening, checking or sending from a phone a form that is kept open on Jobadabra\'s own servers (the cloud), and the e-mail with its link', floor: SERVERS,
    announce: {emoji: '📱', lead: 'Finish a form from your phone', text: 'When a form waits for you, we e-mail you a link. Check the answers on your phone and press Send.'}},
  READY_HELD_COPY: {named: true, covers: 'keeping a copy of a filled, unsent form on Jobadabra\'s own servers (the cloud) for 7 more days', floor: SERVERS,
    announce: {emoji: '🗂️', lead: 'An unsent form waits longer', text: 'If you agree in the app, a filled form you have not sent stays 7 more days on our servers.'}},
  READY_PHONE_TELEGRAM: {named: true, covers: 'getting the link to a form kept open on Jobadabra\'s own servers (the cloud) in Telegram, beside the e-mail', floor: SERVERS,
    announce: {emoji: '💬', lead: 'The link in Telegram too', text: 'When a form waits for you, you can get its link in Telegram as well as by e-mail.'}},
  GMAIL_PUSH: {covers: 'seeing a new Gmail reply within about a minute, without waiting for the next Gmail check', floor: /\bgmail push\b|\bpush(es)?\b.*\b(gmail|mail)\b/i,
    announce: {emoji: '📬', lead: 'Replies show up sooner', text: 'With Gmail connected and the app open, a new reply shows up shortly after it arrives.'}},
  READY_PHONE_NET: {named: true, covers: 'a form kept open on Jobadabra\'s own servers (the cloud) reaching the employer through the person\'s own phone and its mobile data', floor: SERVERS,
    announce: {emoji: '📶', lead: 'Send through your phone\'s network', text: 'While you watch a waiting form on your phone, it can reach the employer through your own mobile network.'}},
  HOSTED_RESTORE: {covers: 'getting the profile, search settings and found jobs back on a new computer from Always on, with a code sent by e-mail', floor: /\brestor(e|es|ed|ing)\b.*\balways on\b|\balways on\b.*\brestor(e|es|ed|ing)\b/i,
    announce: {emoji: '🛟', lead: 'Get your profile back after losing a computer', text: 'With Always on, restore your profile, search and found jobs on a new computer with a code we e-mail you.'}},
  PHONE_COPY: {covers: 'seeing Focus, Jobs and Applying in Jobadabra\'s iPhone app: connecting an iPhone to the computer, the locked copy of the lists, and saving or dismissing a job on the phone', floor: /\biphones?\b|\bphones?\b/i,
    announce: {emoji: '📱', lead: 'Your lists on your iPhone', text: 'Connect your iPhone in Settings to see Focus, Jobs and Applying on it.'}},
  STORE: {covers: 'keeping a copy of the person\'s profile, CV, letters, answers, jobs and applications on Jobadabra\'s own servers (the account\'s store): syncing it, getting it back on another computer, or deleting it', floor: /\bserver store\b|\baccount'?s? (copy|store)\b/i,
    announce: {emoji: '🗄️', lead: 'A copy kept for your account', text: 'If you agree in the app, your jobs and applications are kept on our servers too, so you get them back on a new computer.'}},
};
/** Settings that are "off" and are no feature a person would read about. */
export const INTERNAL = new Set(['LEARNING_CANARY', 'FREE_AI_NEURONS', 'TRIAL_REMINDERS', 'STRONG_ON', 'READY_UNNAMED', 'HOSTED_EXPORT', 'PROOF_GATE', 'STORE_SENDS', 'DEVICE_SIGNIN', 'SEND_RECORD']);

/** [vars] of a wrangler.toml -> {NAME: 'value'}. Pure. */
export function valuesIn(toml) {
  const vars = String(toml).split(/^\[vars\][^\n]*$/m)[1]?.split(/^\[/m)[0] || '';
  return Object.fromEntries([...vars.matchAll(/^([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"/gm)].map(([, name, value]) => [name, value]));
}

/** The switches that are not on for everyone now. Pure. */
export const closedNow = values => Object.keys(SWITCHES).filter(name => SWITCHES[name].named || values[name] !== 'on');

/** history: [{at, value}], newest first -> when the switch last went to "on" (an edit of the line that keeps "on" is no opening), or null when it is not on. Pure. */
export function openedAt(history) {
  const before = history.findIndex(({value}) => value !== 'on');
  return (before < 0 ? history.at(-1) : history[before - 1])?.at ?? null;
}

/** For the version published at `to`, after the one published at `from`: {closed: left out, opened: announced in it}. A switch that opened after `to` was still closed for that version. Pure but for history(name). */
export function switchesFor({from, to, values, history}) {
  const closed = closedNow(values), opened = [], end = Date.parse(to);
  for (const name of Object.keys(SWITCHES).filter(item => !closed.includes(item))) {
    const at = Date.parse(openedAt(history(name)) ?? '');
    if (at > end) closed.push(name); else if (at > Date.parse(from)) opened.push(name);
  }
  return {closed, opened};
}

/** The site's settings now and each switch's past, from this repo's own git (CI: .private; tools/site-run.sh: SITE_REPO_DIR). */
export function siteSwitches(repo = process.env.SITE_REPO_DIR || (existsSync('.private') ? '.private' : '.')) {
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], {encoding: 'utf8', maxBuffer: 1 << 26}).trim();
  const values = valuesIn(readFileSync(`${repo}/${FILE}`, 'utf8'));
  const history = name => {
    // With one commit of history every line looks born today, and an old feature would be announced as new.
    if (git('rev-parse', '--is-shallow-repository') === 'true') throw new Error('the switches need this repo\'s whole history (fetch-depth: 0)');
    return git('log', '--first-parent', '--format=%H %cI', `-G^${name}[ =]`, '--', FILE).split('\n').filter(Boolean)
      .map(line => { const [sha, at] = line.split(' '); return {at, value: valuesIn(git('show', `${sha}:${FILE}`))[name]}; });
  };
  return ({from, to}) => switchesFor({from, to, values, history});
}

const NONE = {closed: [], opened: []};
/** The words added to the AI's question: what this version must not tell. A feature announced here is left out too: it is told in fixed words. Pure. */
export function leaveOut({closed, opened} = NONE) {
  const names = [...closed, ...opened];
  return names.length ? `\n\nLeave out EVERY change that is only about one of these, whatever its title says (nobody can use it yet, or it is told elsewhere):\n${names.map(name => `- ${SWITCHES[name].covers}`).join('\n')}` : '';
}
/** Without the AI: the titles that may be told. Pure. */
export const openTitles = (subjects, {closed, opened} = NONE) => subjects.filter(subject => ![...closed, ...opened].some(name => SWITCHES[name].floor.test(subject)));

/** A draft with the features that just opened told first, also when it had nothing else to say. Pure. */
export function announced(done, {version, date, channel}, {opened} = NONE) {
  if (!opened.length || (!done.entry && !done.hidden)) return done;
  const {hidden: _hidden, ...rest} = done, groups = done.entry?.groups || [], items = opened.map(name => ({...SWITCHES[name].announce}));
  const features = [...items, ...groups.filter(group => group.kind === 'features').flatMap(group => group.items)].slice(0, 6);
  return {...rest, entry: {...(done.entry || {version, date, channel}), groups: [{kind: 'features', items: features}, ...groups.filter(group => group.kind !== 'features')]}};
}
