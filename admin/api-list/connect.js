import {row} from './row.js';

const at = (file, fn, takes, out, on) => ({file, fn, in: takes, out, on});
const gmail = (fn, takes, out) => at('api/gmail-truto.js', fn, takes, out);
const push = (fn, takes, out) => at('api/gmail-push.js', fn, takes, out, 'GMAIL_PUSH');

export const CONNECT = [
  row('POST', '/api/gmail/link', 'app', 'desktop', 'Makes the one-time "Connect Gmail" page.', gmail('link', 'tenant, state', 'url')),
  row('GET', '/api/gmail/callback', 'public', 'provider', 'Gmail connect comes back here and hands the result to the app.', gmail('callback', 'state, result, integrated_account_id', 'a page that opens the app')),
  row('POST', '/api/gmail/session', 'app', 'engine', 'A short-lived pass for the app to call the Gmail connector itself.', gmail('session', 'tenant', 'token, expires_in')),
  row('POST', '/api/gmail/read', 'app', 'engine', "Passes on the app's Gmail reads.", gmail('read', 'tenant, account, path, params', "Gmail's answer")),
  row('GET POST DELETE', '/api/gmail/push', 'app', 'desktop', ['Asks to be told when new mail arrives, and whether it was.', {GET: 'Says whether new mail arrived.', POST: 'Asks to be told when new mail arrives.', DELETE: 'Stops being told.'}], push('app', 'tenant, account', 'on, known, working, history')),
  row('POST', '/api/gmail/push/changes', 'app', 'desktop', "Reads what is new since the mailbox last changed.", push('changes', 'tenant, account, start, page?', "Gmail's history")),
  row('POST', '/api/gmail/push/event', 'webhook', 'provider', 'The Gmail connector tells us a mailbox changed.', push('event', "the provider's event", 'ok')),
  row('GET', '/api/notion/start', 'public', 'desktop', '"Connect with Notion": goes to Notion\'s consent page.', at('api/notion.js', 'start', 'state', 'a redirect')),
  row('GET', '/api/notion/callback', 'public', 'provider', 'Notion comes back here; the result goes to the app.', at('api/notion.js', 'callback', 'code, state', 'a page that opens the app')),
  row('POST', '/api/notion/token', 'public', 'desktop', 'For old app versions only: tells them to update.', at('api/notion.js', 'collect', 'unknown', 'an update message')),
  row('GET', '/api/linkedin/start', 'public', 'desktop', '"Sign in with LinkedIn": goes to LinkedIn\'s consent page.', at('api/linkedin.js', 'start', 'state', 'a redirect')),
  row('GET', '/api/linkedin/callback', 'public', 'provider', 'LinkedIn comes back here; the basic profile goes to the app.', at('api/linkedin.js', 'callback', 'code, state', 'a page that opens the app')),
  row('POST', '/api/linkedin/token', 'public', 'desktop', 'For old app versions only: tells them to update.', at('api/linkedin.js', 'collect', 'unknown', 'an update message')),
  row('GET', '/api/linkedin-import/start', 'public', 'desktop', "Import your own LinkedIn profile: goes to LinkedIn's consent page.", at('api/linkedin-import.js', 'start', 'state', 'a redirect')),
  row('GET', '/api/linkedin-import/callback', 'public', 'provider', 'LinkedIn comes back here; the access goes to the app.', at('api/linkedin-import.js', 'callback', 'code, state', 'a page that opens the app')),
  row('POST', '/api/linkedin-import/revoke', 'app', 'desktop', 'Takes the LinkedIn access back.', at('api/linkedin-import.js', 'revoke', 'the LinkedIn access to end', 'ok')),
];
