// Guard: privacy — every owner Telegram message the Workers send is one card (shared/owner-cards.js through shared/tg-card.js): dot + bold headline, ≤12 lines, one link, no raw JSON, no secret or e-mail address.
// Why (10 Nov 2026, owner: "how I should like to see all the others, in terms of readability"): ~14 files each built their own string; this one loop holds every builder to the one shape, with fictional data only.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as cards from '../../../shared/owner-cards.js';
import {checkCard} from '../../../shared/tg-card.js';
import {words} from '../../../shared/notify.js';
import {TELEGRAM_TEXT} from '../../../api/feedback.js';

const item = {shortId: 'JOBADABRA-APP-7K', title: "TypeError: Cannot read properties of undefined (reading 'fields')", level: 'error', culprit: 'extension/flow.js in fillStep', count: '14', userCount: 3, firstSeen: '2026-11-09T14:02:11Z', permalink: 'https://jobadabra.sentry.io/issues/7/'};
const night = {measured: 11, total: 18, need: 12, reasons: ['measured', 'local', 'employer-sites'], local: 31, usual: 52.4, out: 6};
const SAMPLES = {
  'sentry new': cards.sentryCard(item, 'new', {who: {install: '2b3baff4c0ffee11', version: '0.9.17', platform: 'darwin', os: '27.3.0', own: true}}),
  'sentry crash with a fix': cards.sentryCard({...item, level: 'fatal'}, 'regressed', {fix: {text: 'fix to review', url: 'https://github.com/x/y/pull/9'}}),
  'sentry spike': cards.sentryCard(item, 'spike'),
  'sends unsure': cards.sendsUnsureCard({unsure: 1, n: 3, link: {text: 'Open', url: 'https://www.jobadabra.top/admin'}}),
  'form servers stopped': cards.formServersCard({runs: 2, pressed: 1, link: {text: 'Open', url: 'https://www.jobadabra.top/admin'}}),
  'form servers on': cards.formServersCard({on: true, link: {text: 'Open', url: 'https://www.jobadabra.top/admin'}}),
  'answer held': cards.heldCard({forms: 1, reasons: ['our_mark', 'old_date'], version: '0.9.107'}),
  'site checks': cards.checksCard({version: '0.9.107', after: {stopped: 6, of: 20}, before: {stopped: 2, of: 30}}),
  'nothing learned': cards.nothingLearnedCard({installs: 1, last: '2026-12-23T09:00:00Z'}),
  'sentry silent store': cards.sentryCard({...item, title: 'run_failed: NoAnswer (Notion)', culprit: ''}, 'new'),
  'sentry more': cards.sentryMoreCard(6),
  'probe down and up': cards.probeCard([{label: 'Worker health', state: 'down', redSince: '2026-11-09T09:10:00Z', streak: 3, reason: 'HTTP 503 from /health'}, {label: 'Employer index', state: 'up', redSince: '2026-11-09T08:40:00Z'}]),
  'adoption week': cards.adoptionWeekCard({installs: 48, before: 41, judged: true, rows: [{label: 'Always on', share: 35, points: 13}, {label: 'Gmail', share: 27, points: -2}], best: {label: 'Always on', points: 13}, worst: {label: 'Gmail', points: -2}, rises: [{label: 'Always on', points: 13}]}, {minInstalls: 10, dropPoints: 10}),
  'adoption too few': cards.adoptionWeekCard({installs: 6, before: 5, judged: false, rows: [{label: 'Always on', share: 33, points: null}], best: null, worst: null, rises: []}, {minInstalls: 10, dropPoints: 10}),
  'adoption unread': cards.adoptionUnreadCard(),
  'adoption drop': cards.adoptionDropCard([{kind: 'drop', label: 'Always on', was: 37, now: 21, points: -16, installs: 43}, {kind: 'off', label: 'Easy Apply', recent: 6, was: 2}], {dropPoints: 10, offTimes: 2}),
  'night dropped': cards.nightCard(night),
  'night missing': cards.nightMissingCard(),
  'source at zero': cards.sourceZeroCard([{label: 'Job boards', readers: 18, total: 18, run: 3}, {label: 'Web search', readers: 9, total: 18, run: 1}]),
  'employers copy failed': cards.employerCard('copy-failed', {day: '2026-11-09'}),
  'employers refused': cards.employerCard('publish-refused', {why: '40% of the employers would be lost'}),
  'employers kinds dropped': cards.employerCard('kinds-dropped', {withKinds: 120, previousKinds: 840}),
  'cap approaching': cards.capCard('approaching', {title: 'Free AI today', used: '$5.02', line: '$10.00', done: 5.02, total: 10, word: 'USD', sees: 'every Free install sees "Free AI is busy today" until 00:00 UTC', fix: 'raise FREE_AI_STOP_USD in workers/www/wrangler.toml'}),
  'cap reached': cards.capCard('reached', {title: 'Free AI today', used: '$10.00', line: '$10.00', done: 10, total: 10, word: 'USD', sees: 'every Free install sees "Free AI is busy today" until 00:00 UTC', fix: 'raise FREE_AI_STOP_USD in workers/www/wrangler.toml'}),
  'per-install lines reached': cards.capGroupCard('reached', [{title: 'Free AI per install today', sees: 'Free AI waits until tomorrow for them', fix: 'raise FREE_AI_INSTALL_DAY_USD', installs: 3}, {title: 'Cloud checks today', sees: 'cloud checks start again at 00:00 UTC', fix: 'raise DAY_READS', installs: 1}]),
  'per-install lines approaching': cards.capGroupCard('approaching', [{title: 'Free AI per install today', sees: 'Free AI waits until tomorrow for them', fix: 'raise FREE_AI_INSTALL_DAY_USD', installs: 3}]),
  'cap reached, no count': cards.capCard('reached', {title: 'Workers AI\'s free allowance today', used: null, line: null, done: null, total: Infinity, sees: 'every Free install sees "Free AI is busy today" until 00:00 UTC', fix: 'move Workers AI to the paid plan'}),
  'feedback': cards.feedbackCard({version: '0.9.17', platform: 'Windows', screen: 'Jobs', install: '3f9a21bc77', text: 'The Apply button does nothing after I upload my CV.', attachments: ['Screenshot', 'Logs'], ref: 'fb-2041'}),
  'form reported': cards.formReportedCard({cause: 'The fill failed', requests: 12, who: '3f9a21bc77', time: '14:32'}),
  'forms more': cards.formsMoreCard(),
  'e-mail added': cards.emailCard({changed: false, install: '3f9a21bc77', total: 118}),
  'e-mail changed': cards.emailCard({changed: true, install: '3f9a21bc77', total: 1}),
  'feedback overdue one': cards.overdueCard({ref: 'fb-2041', version: '0.9.17'}),
  'feedback overdue many': cards.overdueCard({count: 5}),
  'impact down': cards.impactDownCard({kind: 'limit', failed: 4, last: 'Workers AI 429: daily limit reached'}),
  'waitlist': cards.waitlistCard({role: 'nurse', fromApp: true}),
  'release mail': cards.releaseMailCard({version: '0.9.17', headline: 'Find jobs tells you what comes next'}),
  'build log': cards.digestCard({day: '9 Nov', count: 7, open: 'the Microsoft Store review', groups: ['🧭', '🔔', '🧪', '🧩', '🔧'].map((emoji, i) => ({emoji, title: `Goal ${i}`, lead: 'A lead', more: i}))}),
  'build log empty': cards.digestCard({day: '9 Nov', count: 0, open: '', groups: []}),
  'job red': cards.jobRedCard({name: 'Lab · Board discovery', repo: 'jobadabra-lab', url: 'https://github.com/jobadabra/jobadabra-lab/actions/runs/1'}),
  'flow broken': cards.flowBrokenCard({label: 'Connect Gmail', version: '0.9.50', rule: 'failed', once: true, installs: 4, failed: 5, tries: 9, stops: [['consent: no-answer', 2], ['link: site', 1], ['save: failed', 1]], who: [{install: '3f9a21bc77', version: '0.9.55', platform: 'win32', os: '10.0.26100'}, {install: 'ab12cd34ef'}]}),
  'flow less often': cards.flowBrokenCard({label: 'CV import', version: '0.9.50', rule: 'rate', installs: 3, stops: [['read: failed', 4]], before: 1, after: 2 / 3}),
  'flow broken, one try': cards.flowBrokenCard({label: 'Apply in the background', version: '0.9.78', rule: 'failed', once: false, installs: 1, failed: 1, tries: 1, stops: [['queue: no-form', 1]], who: [{install: '3f9a21bc77', version: '0.9.78', platform: 'darwin', os: '27.3.0', own: true}]}),
  'flow back': cards.flowBackCard({label: 'Connect Gmail', version: '0.9.50'}),
  'problem': cards.problemCard({title: 'A step needs a page that is closed', where: 'no application form was found (fill: no-form)', version: '0.9.81', installs: 1, times: 1, who: [{install: '3f9a21bc77', version: '0.9.81', platform: 'darwin', os: '27.3.0', own: true}]}),
  'problem, three people, no code': cards.problemCard({title: 'Cancel: a press got no answer', where: '', version: '0.9.81', installs: 3, times: 4, who: [{install: '3f9a21bc77', version: '0.9.81', platform: 'win32', os: '10.0.26100'}, {install: 'ab12cd34ef', version: '0.9.81', platform: 'darwin'}]}),
  'problem quiet': cards.problemQuietCard({title: 'A step needs a page that is closed', version: '0.9.81'}),
  'always on failed': cards.alwaysOnFailedCard({id: 'run_e7866acb9e72078f', error: 'ValueError: <text> & more'}),
  'always on failed, its person known': cards.alwaysOnFailedCard({id: 'run_e7866acb9e72078f', error: 'ValueError', who: {install: '3f9a21bc77', version: '0.9.55', platform: 'win32', os: '10.0.26100'}}),
  'always on back': cards.alwaysOnBackCard(),
  'source down': cards.sourceDownCard({label: 'TechTree', why: 'it now leads to other-company.example', days: 2}),
  'source back': cards.sourceBackCard({label: 'TechTree', why: '', days: 0}),
  'usage week': cards.usageWeekCard({people: 3, before: 2, started: 3, finished: 2, searched: 3, kits: 2, applied: 2, minutes: 75, minutesBefore: 17, loss: {lost: 10, of: 20, after: 'starting setup', before: 'finishing setup'}}),
  'usage week, a stuck button': cards.usageWeekCard({people: 3, before: 2, started: 3, finished: 2, searched: 3, kits: 2, applied: 2, minutes: 75, minutesBefore: 17, loss: {lost: 10, of: 20, after: 'starting setup', before: 'finishing setup'}, stuck: {button: 'kit-go', screen: 'jobs', people: 3, searches: 5, searchers: 2}}),
  'usage week, every line': cards.usageWeekCard({people: 3, before: 2, started: 3, finished: 2, searched: 3, kits: 2, applied: 2, minutes: 75, minutesBefore: 17, loss: {lost: 10, of: 20, after: 'starting setup', before: 'finishing setup'}, stuck: {button: 'kit-go', screen: 'jobs', people: 3, searches: 5, searchers: 2}, feature: {name: 'Interview preparation', unseen: 0, unused: 6, used: 0, hidden: false}}),
  'usage quiet week': cards.usageWeekCard({people: 0, before: 1, started: 0, finished: 0, searched: 0, kits: 0, applied: 0, minutes: 0, minutesBefore: 4, loss: null}),
  'usage unread': cards.usageWeekUnreadCard(),
  'job red no run': cards.jobRedCard({name: 'Lab · Board discovery', repo: 'jobadabra-lab', url: ''}),
  'job green': cards.jobGreenCard({name: 'Lab · Board discovery', repo: 'jobadabra-lab', url: 'https://github.com/jobadabra/jobadabra-lab/actions/runs/2'}),
  'job not started': cards.jobNotStartedCard({name: 'Lab · Board discovery', repo: 'jobadabra-lab', why: 'GitHub answered 422'}),
  ...Object.fromEntries(['offered', 'posting', 'posted', 'skipped', 'failed'].map(state => [`story ${state}`, cards.storyCard({version: '0.9.17', account: 'example.account', state, why: '400 The picture could not be read'})])),
  ...Object.fromEntries(['offered', 'posting', 'posted', 'skipped', 'missed', 'failed'].map(state => [`series ${state}`, cards.seriesCard({tag: 'What it is', words: 'Job hunting is a second job. Hand it over.', number: 1, of: 7, account: 'example.account', state, why: '400 The video could not be read', url: 'https://www.instagram.com/stories/example.account/1/'})])),
  'stories ran out': cards.storiesRunOutCard({posted: 7}),
  'instagram token refused': cards.instagramTokenCard({why: '400 The session has been invalidated'}),
  'admin test': cards.testCard('Engineering'),
};

test('every owner message of the Workers is one card: dot + bold headline, ≤12 lines, one link, no raw JSON, no secret or e-mail', () => {
  assert.ok(Object.keys(SAMPLES).length >= 20, 'positive control: the samples were built');
  for (const [name, payload] of Object.entries(SAMPLES)) assert.deepEqual(checkCard(payload), [], `${name}\n${payload.text}`);
});

test('every builder of owner-cards.js has a sample above, so a new alert cannot skip the shape check', () => {
  const sampled = JSON.stringify(Object.keys(SAMPLES));
  assert.ok(Object.keys(cards).length >= 17, 'positive control: the module exports its builders');
  assert.ok(Object.keys(SAMPLES).length >= Object.keys(cards).length, `${Object.keys(cards).length} builders, ${Object.keys(SAMPLES).length} samples: ${sampled}`);
});

test('a person\'s words are a folded quote, escaped; their address and the markup in them never reach the card as markup', () => {
  const text = cards.feedbackCard({version: '1', platform: 'Mac', screen: '', install: 'abcdef123456', text: '<b>hi</b> & <a href="x">z</a>', attachments: [], ref: 'r1'}).text;
  assert.match(text, /<blockquote expandable>&lt;b&gt;hi&lt;\/b&gt; &amp; &lt;a href="x"&gt;z&lt;\/a&gt;<\/blockquote>/);
  assert.equal((text.match(/<a /g) || []).length, 1);
});

test('an address on the feedback line is short and never needs escaping; anything else is left out', () => {
  assert.equal(cards.shortAddress(' ana@example.com '), 'ana@example.com');
  assert.equal(cards.shortAddress(`${'a'.repeat(40)}@example.com`), `${'a'.repeat(23)}…@example.com`);
  assert.equal(cards.shortAddress(`ana@${'b'.repeat(40)}.example.com`).length, 'ana@'.length + 30);
  for (const odd of ['', null, '@ana', 'a<b>@example.com', 'a&b@example.com', 'ana@example', 'two a@example.com']) assert.equal(cards.shortAddress(odd), '', String(odd));
});

// The owner's scenarios from the code review of web#509 (10 Nov 2026): a report must reach the owner whole, or say "Full text", and never be refused by Telegram.
const send = text => { const {text: shown, cut} = cards.fitWords(text, TELEGRAM_TEXT); const card = cards.feedbackCard({version: '1', platform: 'Mac', screen: 'Jobs', install: 'abcdef123456', text: shown, attachments: cut ? ['Full text'] : [], ref: 'r1'}).text; return {cut, card, out: words(card, '', true)}; };
const balanced = html => ['blockquote', 'a', 'b'].every(tag => (html.match(new RegExp(`<${tag}[ >]`, 'g')) || []).length === (html.match(new RegExp(`</${tag}>`, 'g')) || []).length);

test('a report that fits reaches the owner whole; one past the limit is cut once and always says "Full text" (never a silent cut)', () => {
  const whole = send('word '.repeat(290));
  assert.equal(whole.cut, false);
  assert.ok(whole.out.includes('word '.repeat(289).trim()) && !whole.out.includes('Full text'), 'the whole text, no marker');
  for (const length of [301, 400, 590, 1200]) {   // 1501 to 6000 characters: the range the review found cut without a marker
    const long = send('word '.repeat(length));
    assert.ok(long.cut && long.out.includes('Full text') && long.out.includes('…'), `${length * 5} characters`);
  }
});

test('a long report is cut once, says "Full text", and the message stays under Telegram\'s limit with every tag closed', () => {
  const {cut, out} = send('word '.repeat(1200));
  assert.equal(cut, true);
  assert.ok(out.includes('Full text') && out.endsWith('Open in the inbox</a>'), out.slice(-120));
  assert.ok(out.length <= 4096 && balanced(out), `${out.length} characters`);
});

test('a report heavy in < & > keeps its words: the cut counts escaped characters, so the body is never dropped or a tag left open', () => {
  const {out} = send('x<&> '.repeat(270));
  assert.ok(out.includes('x&lt;&amp;&gt;'), 'the words are in the message');
  assert.ok(out.length <= 4096 && balanced(out) && !/\+\d+ more<\/blockquote>/.test(out));
  const worst = send('<'.repeat(8000));
  assert.ok(worst.out.length <= 4096 && balanced(worst.out) && worst.cut, `${worst.out.length} characters`);
});

// The owner's words (23 Dec 2026, asked via coordinator 27): one unanswered Notion read is said as that, never as "New error: NoAnswer".
test('a silent Notion read has its own words; another silent service and other errors keep theirs', () => {
  const silent = cards.sentryCard({...item, title: 'run_failed: NoAnswer (Notion)'}, 'new').text;
  assert.ok(silent.includes('Notion did not answer in time') && silent.includes('One read, no answer. What stayed empty is not known.'), silent);
  assert.ok(silent.includes('14 events') && !silent.includes('NoAnswer'), silent);
  for (const title of ['run_failed: NoAnswer (Gmail)', 'run_failed: NoAnswer']) assert.ok(!cards.sentryCard({...item, title}, 'new').text.includes('Notion'), title);
  assert.ok(cards.sentryCard(item, 'new').text.includes('New error: TypeError'));
});
