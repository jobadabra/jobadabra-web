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
  terminated: 'the download was cut off', 'no-space': 'the disk is full', offline: 'the computer was offline', signature: "the update's signature was not accepted",
};

/** "step: reason" as the owner reads it. */
export function stopWords(stop) {
  const reason = String(stop).split(': ').at(-1);
  return Object.hasOwn(WORDS, reason) ? `${WORDS[reason]} (${stop})` : String(stop);
}
