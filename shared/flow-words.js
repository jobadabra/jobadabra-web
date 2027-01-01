// The app's flow reasons in plain words, for the owner's alert (shared/owner-cards.js flowBrokenCard): "queue: no-form" → "no application form was found (queue: no-form)".
// Why (21 Dec 2026, owner's alert "read: no-answer ×1"): the line under "broken" must say what happened; the code stays beside it, to search the reports by. A reason not listed here shows as its code alone.
// The codes are the app's own (public repo, desktop/lib/flow-health.js FLOWS). Guard: test/unit/shared/flow-alert.test.js.
const WORDS = {
  failed: 'it stopped with an error', 'no-answer': 'it never finished', 'app-closed': 'the app closed in the middle', other: 'a reason the app has no word for', 'gave up': 'the person cancelled after more than a minute',
  timeout: 'the time ran out', unreachable: 'the service did not answer', blocked: 'the network blocked it', refused: 'it was refused', site: 'our website did not answer', limit: 'the AI limit was reached',
  browser: 'the browser did not open', 'no-browser': 'no browser was found', account: 'the site asks for an account', missing: 'a permission was not given', password: 'the password was not accepted', 'all-mail': 'Gmail hides "All Mail" from apps',
  'no-app': 'the Google sign-in is not set up', token: 'Google gave no key', check: 'the check after the sign-in failed', 'sign-in': 'the AI is not signed in', 'signed-out': 'the AI is signed out',
  'not-found': 'the AI program was not found', unsupported: 'this computer is not supported', 'free-failed': 'Free AI did not start', broken: 'the AI program does not run', 'too-old': 'the AI program is too old', 'check-failed': 'the AI check failed',
  'needs-git': 'the AI program needs Git', 'no-ai': 'no AI is set up', 'did-not-start': 'the AI did not start', 'ai-unusable': "the AI's answers could not be used", 'ai-not-ready': 'the AI is not ready', 'ai-limit': 'the AI limit was reached',
  'no-form': 'no application form was found', 'nothing-filled': 'the form was found, nothing was filled in', unclear: 'the page was unclear, no way to apply was found', 'site-broken': "the employer's site is broken", 'extension-stopped': 'the extension stopped',
  'never-started': 'the background browser took no job for 10 minutes', 'incomplete-or-uncertain': 'nothing was filled in', 'page-changed-or-incomplete': 'the page changed before the send', 'submission-outcome-unknown': 'it is not known if the application was sent',
  'attempt-already-reserved': 'the application was already being sent', 'browser-session-unavailable': 'the background browser did not start', 'judgment-unavailable': 'the AI did not answer', 'page-unavailable': 'the page did not open',
  'page-moved': 'the page moved on by itself', 'submit-not-pressed': 'Submit could not be pressed', 'no-progress': 'the fill stood still',
  'not-prepared': 'no job could be prepared', 'not-read': 'the jobs could not be read', 'not-saved': 'the application could not be saved', 'form-check': 'the form check failed',
  'store-refused': 'the change was not saved', 'form-not-closed': 'the open form was not closed',
  'answers-lost': 'the form started empty although it had answers', 'never-opened': 'no form opened', 'browser-silent': 'the background browser did not answer', 'no-session': 'the application was no longer in the list',
  'check-again': 'the site asked for its check again after the person solved it',
  'no-room': 'too many forms were open', 'sent-unsure': 'Submit may already have been pressed', 'linkedin-paused': 'LinkedIn was paused', held: 'the application is held somewhere else', 'none-to-start': 'there was no job to start',
  'went-quiet': 'the search went quiet', 'not-delivered': 'the results were not saved', 'no-jobs': 'no jobs were found', 'nothing-scored': 'jobs were found, none was scored',
  'no-cv': 'the CV could not be read', 'no-posting': 'the job posting could not be read', 'not-finished': 'not finished within 24 hours',
  'answers-offered': 'the restored form only offered the earlier answers', 'run-unreadable': "the run's list could not be read", 'not-eligible': 'the job is marked not eligible', 'still-asked': 'the site still asks for its check', 'not-started': 'the batch did not start',
  'opened-page': "the program's install page was opened", nothing: 'no AI program is installed', elsewhere: 'the chosen AI program is gone', 'app-only': 'only the AI chat app is installed', checking: 'the AI was not checked yet',
  'by-email': 'the application goes by email', told: 'the page tells the person what to do instead', cloud: 'it was handed to our cloud browser',
  'captcha-preflight': 'a robot check before the fill', 'captcha-runtime': 'a robot check during the fill', 'bot-check-unknown': 'it is not known if the page has a robot check', 'send-not-allowed-here': 'sending is not allowed from here',
  'needs-user': 'the form needs the person', 'review-requested': 'the person asked to look first', 'opened-in-browser': 'it was opened in the browser', 'sign-in-required': 'the site asks for a sign-in',
  'linkedin-not-confirmed': 'LinkedIn did not confirm the send', 'linkedin-send-off': 'LinkedIn sending is off', 'linkedin-send-paused': 'LinkedIn sending is paused', 'kit-unread': "the job's answers could not be read",
  'review-page-silent': 'the page did not answer the review', 'review-no-answers': 'there were no answers to review', 'review-answer-unread': 'an answer could not be read back', 'review-correction-refused': 'the form refused a correction',
  'send-form-changed': 'the form changed before the send', 'send-slow': 'the send took long', 'app-updated': 'the app was updated in the middle', 'posting-gone': 'the job posting is gone',
  'filled-on-server': 'it was filled on our server', 'server-needs-you': 'the form on our server needs the person', slept: 'the computer went to sleep', 'not-connected': 'it is not connected', 'google-expired': 'the Google sign-in expired',
  'load-failed': 'the sign-in page did not load', 'popup-ended': 'the sign-in in the popup did not come through', 'needs-signin': 'the person is not signed in', 'not-kept': 'the sign-in could not be kept',
  'no-keychain': 'the Keychain could not be used', 'no-notion': 'Notion is not connected', 'no-installer': 'the download had no installer', server: 'the server answered with an error', 'still-old': 'the app is still the old version',
  unavailable: 'the form never received the answer', gone: 'the page was closed', 'menu-armed': "the field's menu stayed open", 'not-taken': 'the field did not take the answer',
  terminated: 'the download was cut off', 'no-space': 'the disk is full', offline: 'the computer was offline', signature: "the update's signature was not accepted",
};

/** "step: reason" as the owner reads it. */
export function stopWords(stop) {
  const reason = String(stop).split(': ').at(-1);
  return Object.hasOwn(WORDS, reason) ? `${WORDS[reason]} (${stop})` : String(stop);
}
