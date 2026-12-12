// Demo data for tools/page-shot.mjs: made-up flow reports (shared/flow-report.js) of made-up installs, for the Flow health card on /admin/growth/app. Sent through the real route.
const ATTEMPTS = [   // flow, outcome (null: still running), step, reason, times
  ['gmail', 'ok', 'save', '', 2], ['gmail', 'abandoned', 'consent', '', 2], ['gmail', 'failed', 'link', 'site', 1], ['gmail', 'cancelled', 'consent', '', 1],
  ['google', 'ok', 'save', '', 3], ['google', 'failed', 'consent', 'timeout', 1],
  ['ai', 'ok', 'verify', '', 5], ['ai', 'failed', 'install', 'offline', 1],
  ['tailor', 'ok', 'print', '', 7], ['background', 'ok', 'ready', '', 6], ['background', 'handoff', 'fill', 'captcha_runtime', 2],
  ['search', 'ok', 'score', '', 31], ['search', null, '', '', 1],
];

/** Sends the attempts above as start and end reports of four demo installs. Takes the seed's {call}. */
export async function flowHealth({call}) {
  const events = [];
  let n = 0;
  for (const [flow, outcome, step, reason, times] of ATTEMPTS) for (let i = 0; i < times; i++) {
    const at = minute => new Date(Date.now() - (n * 47 + 60 - minute) * 60000).toISOString(), envelope = {kind: 'flow', install: `demo-install-${n % 4}`, version: n % 3 ? '0.9.49' : '0.9.48', platform: n % 4 ? 'darwin' : 'win32', flow, attempt: `demo${String(n).padStart(4, '0')}`};
    events.push({...envelope, act: 'start', at: at(0)});
    if (outcome) events.push({...envelope, act: 'end', at: at(2), outcome, seconds: 120, ...(step ? {step} : {}), ...(reason ? {reason} : {})});
    n++;
  }
  // Setup is told from its own steps (kind "setup"), one attempt per install: two finished, one left at the CV, one still in it.
  for (const [who, hours, ...steps] of [[0, 60, 'ai', 'cv', 'draft', 'done'], [1, 50, 'ai', 'cv', 'draft', 'done'], [2, 40, 'ai', 'cv'], [3, 2, 'ai']]) {
    steps.forEach((step, i) => events.push({kind: 'setup', install: `demo-install-${who}`, version: '0.9.49', platform: who ? 'darwin' : 'win32', at: new Date(Date.now() - hours * 3600_000 + i * 180_000).toISOString(), step, minutes: i * 3}));
  }
  for (let i = 0; i < events.length; i += 50) await call('/report/telemetry', {method: 'POST', body: JSON.stringify({events: events.slice(i, i + 50)})});
}
