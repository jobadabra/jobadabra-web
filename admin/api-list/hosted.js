import {row} from './row.js';

const on = 'HOSTED_ALWAYS_ON';
const at = (file, fn, takes, out, flag = on) => ({file, fn, in: takes, out, on: flag});

export const HOSTED = [
  row('GET PUT', '/api/hosted/schedule', 'app', 'desktop', 'Switches Always on (search while the computer is off) on or off, and how often.', at('shared/hosted.js', 'schedule', 'on, email?, marketing?, freqHours?', 'state, freqHours, nextRunAt, schedule')),
  row('POST PUT', '/api/hosted/result', 'app', 'cloud', 'A cloud search posts its matches, or why it failed.', at('shared/hosted.js', 'result', 'status, error?, matches [{job, title, company, url, fit, line}], computeSeconds?', 'stored, mailed')),
  row('GET', '/api/hosted/inbox', 'app', 'desktop', 'The matches found while the app was closed.', at('shared/hosted.js', 'inbox', 'after (last id)', 'matches [{id, job, at, ...}]')),
  row('GET PUT', '/api/hosted/state', 'app', 'cloud', "A cloud search reads and keeps its state between runs.", at('api/hosted-state.js', 'state', 'a .tgz file', 'the .tgz file')),
  row('GET PUT', '/api/hosted/config', 'app', 'desktop cloud', 'The app sends the search and profile (no CV); the cloud run reads them.', at('api/hosted-state.js', 'config', 'search, profile, boards?', 'search, profile, boards')),
  row('GET', '/api/hosted/export', 'app', 'desktop', '"Download my hosted data".', at('api/hosted-state.js', 'own', 'nothing', 'inbox, config, stateTgzBase64')),
  row('DELETE', '/api/hosted/data', 'app', 'desktop', '"Delete everything" kept on our servers for Always on.', at('api/hosted-state.js', 'own', 'nothing', 'receipt')),
  row('GET POST', '/api/hosted/test', 'app', 'desktop', 'The Test button: one real cloud run now, with its steps in words.', at('api/hosted-test.js', 'test', 'run (GET)', 'run, joined?, steps')),
  row('PUT DELETE', '/api/hosted/gmail', 'app', 'desktop', 'Lets cloud runs read Gmail, or takes that back.', at('api/hosted-gmail.js', 'connection', 'tenant, account, seen', 'ok')),
  row('POST', '/api/hosted/gmail/read', 'app', 'cloud', "A cloud run's Gmail reads.", at('api/hosted-gmail.js', 'cloudRead', 'path, params', "Gmail's answer")),
  row('GET POST', '/api/hosted/gmail/run', 'app', 'cloud', 'A cloud run gets the handled mail ids and posts its decisions.', at('api/hosted-gmail.js', 'forRun', 'decisions', 'on, seen, kept')),
  row('GET DELETE', '/api/hosted/gmail/decisions', 'app', 'desktop', "The computer takes the cloud's mail decisions.", at('api/hosted-gmail.js', 'decisions', 'ids (DELETE)', 'decisions, removed')),
  row('PUT DELETE', '/api/hosted/phone-telegram', 'app', 'desktop', "Keeps the person's own Telegram bot, for the link to a form held open.", at('shared/phone-telegram.js', 'connection', 'agreed, token, chat', 'ok')),
  row('POST', '/api/linkedin/turn', 'app', 'engine cloud', 'A cloud search asks before each public LinkedIn page: go, wait or no.', at('api/linkedin-turn.js', 'turn', 'url', 'answer, lease?, seconds?, why?', 'LINKEDIN_CLOUD_TRIAL')),
  row('POST', '/api/linkedin/answer', 'app', 'engine cloud', 'It says what LinkedIn answered.', at('api/linkedin-turn.js', 'answer', 'lease, status, word, body?', 'ok', 'LINKEDIN_CLOUD_TRIAL')),
];
