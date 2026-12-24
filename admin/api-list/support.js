import {row} from './row.js';

const at = (file, fn, takes, out, on) => ({file, fn, in: takes, out, on});

export const FEEDBACK = [
  row('POST', '/api/feedback', 'app', 'desktop', '"Send feedback" with an optional screenshot and logs.', at('api/feedback.js', 'feedback', 'install, version, platform, text, contact?, screenshot?, logs?, about?', 'skipped?')),
  row('GET', '/api/feedback/replies', 'app', 'desktop', "The owner's answers to this computer's feedback.", at('api/feedback-replies.js', 'replies', 'nothing', 'replies')),
  row('POST', '/api/feedback/replies/seen', 'app', 'desktop', 'The app says an answer was read.', at('api/feedback-replies.js', 'replies', 'ref', 'ok')),
  row('GET POST', '/api/feedback/released', 'ci', 'ci', ['A release tells the people whose fix it carries.', {GET: 'Lists the pull requests waiting feedback names.', POST: 'A release tells the people whose fix it carries.'}], at('admin/feedback-release.js', 'released', 'version, channel, prs, cutAt', 'prs; counts')),
  row('GET', '/api/feedback/brief', 'ci', 'ci', 'The AI fix run reads what it may about one feedback.', at('admin/feedback-ai.js', 'brief', 'ref', 'brief')),
  row('POST', '/api/feedback/ai-status', 'ci', 'ci', 'The AI fix run reports its steps.', at('admin/feedback-ai.js', 'status', 'ref, status, pr?, verdict?, why?', 'ok')),
  row('POST', '/api/report-form', 'app', 'desktop', '"Report this form": sends a locked recording of a stuck form.', at('shared/report-form.js', 'upload', 'a locked file and its wrapped key', 'id')),
  row('DELETE', '/api/report-form/{id}', 'app', 'desktop', 'Takes a sent report back.', at('shared/report-form.js', 'remove', 'nothing', 'ok')),
  row('GET POST', '/api/report-form/{id}', 'owner', 'owner', ['The owner lists, fetches and closes form reports.', {GET: 'The owner lists or fetches form reports.', POST: 'The owner closes a form report.'}], at('shared/report-form.js', 'reportForm', 'status, why', 'reports, or the file')),
  row('POST', '/report/fill-failure', 'app', 'desktop', 'A form that would not fill: field-level failures only.', at('app-core/src/report.js', 'handleReport', 'site, version, failures', 'ok')),
  row('POST', '/report/telemetry', 'app', 'desktop', "The app's health and usage events.", at('api/telemetry.js', 'collect', 'events [{kind, install, version, platform, at, ...}]', 'stored')),
  row('GET', '/telemetry/version', 'owner', 'owner ci', 'Health numbers of one app version, for promoting it.', at('api/telemetry.js', 'evidence', 'v, compare', 'keptDays, versions')),
  row('GET', '/api/signals', 'owner', 'owner', 'Website, app, waitlist and feedback numbers in one answer.', at('api/signals.js', 'signals', 'days', 'website, app, waitlist, feedback, licenses, setupFunnel')),
  row('POST', '/api/brain/telegram', 'webhook', 'provider', "Telegram: the owner pressed a button of the product brain.", at('api/brain.js', 'brain', "Telegram's update", 'ok')),
  row('POST', '/api/brain/log', 'owner', 'owner ci', 'The product brain writes down what it said.', at('shared/brainlog.js', 'log', 'messages', 'saved, refused')),
  row('GET', '/api/synthetic/last', 'public', 'ci', 'When the newest live probe round ran.', at('shared/synthetic.js', 'lastRoute', 'nothing', 'at')),
];

export const WEBSITE = [
  row('POST', '/api/waitlist', 'public', 'website desktop', 'Sign up for Pro early access.', at('workers/www/index.js', 'waitlist', 'email, role, source', 'ok, already?')),
  row('POST', '/api/hit', 'public', 'website', 'Counts one page view.', at('api/downloads.js', 'hit', 'page, source', 'nothing')),
  row('GET', '/download/{platform}', 'public', 'website', 'Counts the click and sends to the newest installer or store.', at('api/downloads.js', 'download', 'src, from, page', 'a redirect')),
  row('GET HEAD', '/install', 'public', 'website', ['The one-line terminal installer for the Mac.', {GET: 'The one-line terminal installer for the Mac.', HEAD: 'The same, headers only.'}], at('api/install.js', 'install', 'src', 'a shell script')),
  row('GET', '/api/attribution', 'app', 'desktop', "A new app's first start asks which link its download came from.", at('api/attribution.js', 'attribution', 'platform', 'source')),
  row('GET', '/api/releases', 'public', 'desktop', "The app's update check: recent versions.", at('api/releases.js', 'releases', 'nothing', 'releases [{tag_name, name, body, html_url, prerelease}]')),
  row('GET', '/api/releases/latest', 'public', 'desktop', "The app's update check: the newest version.", at('api/releases.js', 'releases', 'nothing', 'one release')),
  row('GET', '/changelog.json', 'public', 'website', "The versions of the What's new page.", at('admin/changelog-store.js', 'list', 'nothing', 'versions')),
  row('GET HEAD', '/changelog/{version}', 'public', 'website', ['One version in full.', {GET: 'One version in full.', HEAD: 'The same, headers only.'}], at('admin/changelog-page.js', 'versionPage', 'nothing', 'a web page')),
  row('GET', '/benchmark-results.json', 'public', 'website', "The public benchmark page's data.", at('admin/benchmark-publish.js', 'results', 'nothing', 'published rounds')),
  row('GET HEAD', '/release-story/{name}', 'public', 'provider', ["A release's Instagram story picture, fetched by Instagram.", {GET: 'A release\'s Instagram story picture, fetched by Instagram.', HEAD: 'The same, headers only.'}], at('shared/release-story.js', 'picture', 'nothing', 'a JPEG')),
  row('GET', '/media/{file}', 'public', 'website', 'Videos and pictures, served in parts so Safari can play them.', at('workers/www/range.js', 'mediaRange', 'nothing', 'the file')),
  row('GET', '/open', 'public', 'website', 'A page that opens the app.', {file: 'workers/www/index.js', in: 'nothing', out: 'a web page'}),
];
