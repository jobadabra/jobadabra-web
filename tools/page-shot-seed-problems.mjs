// Demo data for tools/page-shot.mjs: made-up problem reports (shared/problem-report.js) of made-up installs and one person's report of the same attempt, for the Problems card on /admin/growth/app and the inbox. Sent through the real routes.
import {flowHealth} from './page-shot-seed-flow-health.mjs';

const SEEN = [   // installs, hours ago, fields
  [[0, 1, 2], 5, {signal: 'state', check: 'step-without-page', flow: 'background', step: 'fill', code: 'no-form', trail: [['queue', 0], ['fill', 41]]}],
  [[1, 3], 9, {signal: 'state', check: 'ready-open-question', flow: 'background', step: 'ready', code: 'unclear', trail: [['queue', 0], ['fill', 64], ['ready', 3]]}],
  [[2], 20, {signal: 'silent', button: 'cancel', flow: 'cancel', step: 'close', seconds: 14}],
  [[0], 31, {signal: 'struggle', button: 'answer', n: 4}],
];

/** Sends the reports above beside the flow health demo data. Takes the seed's {call}. */
export async function problems({call}) {
  await flowHealth({call});
  let n = 0;
  const events = SEEN.flatMap(([installs, hours, fields]) => installs.map(who => ({kind: 'problem', install: `demo-install-${who}`, version: '0.9.81', platform: who ? 'darwin' : 'win32',
    at: new Date(Date.now() - (hours + who) * 3600_000).toISOString(), attempt: `prob${String(n++).padStart(4, '0')}`, ...fields})));
  await call('/report/telemetry', {method: 'POST', body: JSON.stringify({events})});
  await call('/api/feedback', {method: 'POST', body: JSON.stringify({text: 'The row tells me to bring the tab to the front, but there is no tab.', install: 'demo-install-0', version: '0.9.81', platform: 'win32', about: 'application', attempt: 'prob0000', chips: ['stuck', 'what-next']})});
}
