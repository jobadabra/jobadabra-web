// The owner's own actions and private reads. The /admin pages themselves are listed from the admin menu (admin/admin.js PAGES), not here.
import {row} from './row.js';

const own = (methods, path, does, file, fn, takes, out) => row(methods, path, 'owner', 'owner', does, {file, fn, in: takes, out});

export const OWNER = [
  own('GET', '/admin/join', 'Opens an invite link to the admin pages.', 'shared/auth.js', 'join', 'the invite', 'a session, then the pages'),
  own('GET', '/admin/hop', 'Carries the sign-in from an old address to the new one.', 'shared/admin-hop.js', 'hopIn', 'from the redirect', 'a redirect'),
  own('POST', '/admin/mail/launch', 'Counts, or sends, the Pro launch mail.', 'admin/signups.js', 'launchRoute', 'send?', 'counts'),
  own('POST', '/admin/mail/release', "Reviews, edits and sends the What's new mail.", 'admin/release-mail.js', 'releaseRoute', 'version, headline?, send?', 'draft, audience'),
  {...own('POST', '/admin/store/put-back', 'Put one account\'s database back to a moment in the last 30 days, or undo that.', 'admin/store-put-back.js', 'storePutBack', 'account, at | undo', 'ok, undo'),
    shape: {POST: {in: {type: 'object', properties: {account: {type: 'string'}, at: {type: 'string'}, undo: {type: 'string'}}, required: ['account']}, out: {type: 'object', properties: {ok: {type: 'boolean'}, undo: {type: 'string'}}, required: ['ok']}}}},
  own('GET', '/admin/test-mail', 'Mail received by the test addresses.', 'admin/test-mail.js', 'view', 'to, since', 'messages'),
  own('GET', '/admin/e2e', 'Old address of the end-to-end runs; goes to the E2E page.', 'admin/e2e-report.js', 'view', 'nothing', 'a redirect'),
  own('GET', '/admin/e2e/run/{run}', "One run's HTML report.", 'admin/e2e-report.js', 'view', 'nothing', 'a report'),
  own('GET', '/admin/operations/e2e/run/{run}', "One run's HTML report (older address).", 'admin/e2e-report.js', 'view', 'nothing', 'a report'),
  own('GET', '/admin/e2e/report/{file}', "Files of a run's report.", 'admin/e2e-report.js', 'reportFile', 'the address', 'a file'),
  own('GET', '/admin/operations/e2e/report/{file}', "Files of a run's report (older address).", 'admin/e2e-report.js', 'reportFile', 'the address', 'a file'),
  {...own('GET', '/admin/operations/endpoints/swagger', 'The endpoint list in Swagger UI, read only.', 'admin/api-viewer.js', 'view', 'nothing', 'a web page'),
    shape: {GET: {out: {type: 'string'}}}},
  {...own('GET', '/admin/operations/endpoints/openapi.json', 'The endpoint list as an OpenAPI file.', 'admin/openapi.js', 'view', 'nothing', 'an OpenAPI 3.1 document'),
    shape: {GET: {out: {type: 'object', required: ['openapi', 'info', 'paths']}}}},
  own('GET', '/admin/form-filling/real-users/digest.json', 'The form-filling digest as data.', 'admin/real-form-filling.js', 'digestView', 'nothing', 'a digest'),
  own('GET', '/admin/form-filling/real-users/digest.md', 'The form-filling digest as text.', 'admin/real-form-filling.js', 'digestView', 'nothing', 'a digest'),
  own('GET', '/admin/bug-bundle/{id}', "One bug bundle, opened from a GitHub issue's link.", 'admin/bug-bundle.js', 'shell', 'nothing', 'a web page'),
  own('GET', '/admin/ai-persona/data', 'The AI tester runs and one record.', 'shared/agent-runs.js', 'runData', 'index or run', 'runs, or a record'),
  own('GET', '/admin/ai-persona/file', "A run's video or screenshot.", 'shared/agent-runs.js', 'runFile', 'run, name', 'a file'),
  own('GET', '/admin/form-filling/lab/video', 'A test row’s fill video.', 'admin/lab-video.js', 'videoView', 'index or name', 'videos, or a video'),
  own('POST', '/admin/job-search/scouting/boards', 'Rules on a job board people asked for.', 'admin/added-boards.js', 'boardsAct', 'form fields', 'a redirect'),
  own('POST', '/admin/growth/feedback/act', 'One action on one feedback.', 'admin/feedback.js', 'actRoute', 'ref, action, ...', 'the new state'),
  own('GET', '/admin/growth/feedback/file', "A feedback's screenshot or logs.", 'admin/feedback.js', 'file', 'ref, kind', 'a file'),
  own('POST', '/admin/growth/email/switch', 'Turns a mail switch on or off.', 'admin/email-switches.js', 'switchPress', 'name, state', 'a redirect'),
  own('POST', '/admin/growth/email/rule', 'Turns one kind of mail on or off.', 'admin/email-rules.js', 'rulePress', 'id, state', 'a redirect'),
  own('POST', '/admin/form-filling/benchmark/publish', 'Publishes a form-filling benchmark round.', 'admin/benchmark-publish.js', 'publishPress', 'kind, action', 'a redirect'),
  own('POST', '/admin/job-search/benchmark/publish', 'Publishes a job-search benchmark round.', 'admin/benchmark-publish.js', 'publishPress', 'kind, action', 'a redirect'),
  own('POST', '/admin/operations/form-servers', 'Stop everything on the form servers, or start again.', 'admin/form-servers.js', 'view', 'do', 'the page'),
  own('POST', '/admin/operations/gmail-push', 'Sets up or checks Gmail push.', 'admin/gmail-push.js', 'view', 'form fields', 'the page'),
];
