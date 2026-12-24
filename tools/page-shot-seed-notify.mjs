// Demo data for Admin → Operations → Notifications and the Scheduled page's Notify column (5 Nov 2026, spec 2026-11-05-ops-notifications-design.md): two demo bots, a few switches changed,
// a week of made-up sends. Only api.telegram.org is faked (getMe/getChat/sendMessage answer for the demo tokens); every other host is untouched. Tokens and names are invented.
import {connect, notify, saveSetting} from '../shared/notify.js';

const DEMO = {'111111111': {bot: 'demo_ci_bot', chat: 'Demo · CI alerts'}, '222222222': {bot: 'demo_brain_bot', chat: 'Demo · Brain'}};
const answer = result => new Response(JSON.stringify({ok: true, result}), {headers: {'Content-Type': 'application/json'}});
function fakeTelegram(url, init) {
  const [, id, method] = /bot(\d+):[^/]+\/(\w+)$/.exec(String(url)), demo = DEMO[id];
  if (!demo) return new Response(JSON.stringify({ok: false, description: 'Unauthorized'}), {status: 401});
  return answer(method === 'getMe' ? {username: demo.bot} : method === 'getChat' ? {title: demo.chat} : method === 'getUpdates' ? [{message: {chat: {id: -1001}}}] : {message_id: 1});
}
// Made-up alert texts for the "Sent in the last 30 days" list (8 Dec 2026): no real person, address or run.
const TEXTS = {'beta-published': '🧪 Beta 0.9.41 is out\nmacOS and Windows · 3 fixes, 1 new screen', 'stable-promoted': '✅ Stable 0.9.40 promoted from beta after 2 days without a crash',
  'main-red': '🔴 main is red: e2e · apply-flow (step "fill form") failed on macOS\nLast green: 2 commits ago', 'feedback-received': '💬 New feedback (Demo user, Windows)\n"The Apply button stays grey after I pick a CV."',
  'form-reported': '📝 A form fill was reported: stalled on page 3 of 4', 'sentry-issue': '🐞 Sentry · TypeError: cannot read "jobs" of undefined · 12 events in 1 h',
  'ai-fixer-round': '🤖 AI fixer round 4: 2 of 3 fixes passed their tests', 'site-probe': '🌐 Site probe: /pricing answered 502 twice, then 200',
  'free-ai-spend': '💸 Free AI spend this week: 61% of the budget', 'pro-waitlist': '⭐ 3 new people on the Pro waitlist today', 'chrome-store-failed': '🧩 Chrome Web Store upload refused: version already exists'};
export const notifySeeds = {
  // Admin → Form filling → Reports: made-up reports, one per status; the "cannot replay" row carries its reason word (a database without the column keeps it fetched: the page before 10 Nov 2026).
  'form-reports': async ({env}) => {
    const day = days => new Date(Date.now() - days * 86400e3).toISOString().slice(0, 10);
    for (const [id, days, requests, cause, status] of [['demo-1', 0, 18, 'stalled', 'new'], ['demo-2', 3, 21, 'person', 'fetched'], ['demo-3', 6, 40, 'failed', 'fixed'], ['demo-4', 9, 12, 'unsure', 'fetched']]) {
      await env.STATS.prepare('INSERT INTO form_reports (id, day, who, bytes, requests, cause, status) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, day(days), `demo${id}0000000000`, 250000, requests, cause, status).run();
    }
    await env.STATS.prepare("UPDATE form_reports SET status = 'unreplayable', why = 'no-page' WHERE id = 'demo-2'").run().catch(() => {});
  },
  notifications: async ({env}) => {
    env.NOTIFY_SECRET = 'page-shot-vault';
    await (await import('./page-shot-seeds.mjs')).seeds.schedules({env});   // the Scheduled page needs jobs to hang its Notify column on
    const real = globalThis.fetch;
    globalThis.fetch = (url, init) => (/^https:\/\/api\.telegram\.org\//.test(String(url)) ? Promise.resolve(fakeTelegram(url, init)) : real(url, init));
    const now = Date.now(), ago = hours => new Date(now - hours * 3600000), fetcher = async (url, init) => fakeTelegram(url, init);
    await connect(env, 'engineering', '111111111:DEMODEMODEMODEMODEMODEMO', '-1001', fetcher, ago(60));
    await connect(env, 'users', '222222222:DEMODEMODEMODEMODEMODEMO', '-1002', fetcher, ago(60));
    for (const [event, patch] of [['broker-fallback', {enabled: false}], ['main-red', {mode: 'every'}], ['release-mail-draft', {channel: 'engineering'}], ['sentry-issue', {mode: 'every'}], ['daily-build-digest', {enabled: false}]]) await saveSetting(env, event, patch, ago(50));
    const send = (event, hours, extra = {}) => notify(env, {event, text: TEXTS[event] || 'Demo alert', link: 'https://www.jobadabra.top/admin/operations/notifications', ...extra}, {now: ago(hours), fetcher});
    for (const [event, hours] of [['beta-published', 9], ['beta-published', 31], ['stable-promoted', 12], ['main-red', 20], ['feedback-received', 1.2], ['feedback-received', 30], ['form-reported', 52], ['sentry-issue', 3], ['sentry-issue', 5], ['ai-fixer-round', 7], ['site-probe', 80], ['free-ai-spend', 100], ['pro-waitlist', 140]]) await send(event, hours);
    await send('chrome-store-failed', 160);
    await send('main-red', 6, {fallback: true});
  },
  // Admin → Operations → Form servers: two forms filling, one waiting, one kept open; `form-servers-stopped`: after a press, one application may already be out.
  'form-servers': async ({env}) => {
    const at = new Date(Date.now() - 4 * 60000).toISOString(), add = (sql, ...of) => env.STATS.prepare(sql).bind(...of).run();
    for (const [id, state, jobs, held] of [['demo-run-1', 'running', ['filling', 'queued'], 0], ['demo-run-2', 'running', ['filling'], 0], ['demo-run-3', 'finished', ['prepared'], 1]]) {
      await add('INSERT INTO ready_batches (id, install, night, created_at, task, state, held) VALUES (?, ?, ?, ?, ?, ?, ?)', id, `install-${id}`, at.slice(0, 10), at, 'fill', state, held);
      for (const [n, each] of jobs.entries()) await add('INSERT INTO ready_jobs (batch, job, host, state) VALUES (?, ?, ?, ?)', id, `job-${n}`, 'jobs.example', each);
    }
  },
  'form-servers-stopped': async ({env}) => { await env.STATS.prepare('INSERT INTO ready_stop (id, at, runs, pressed) VALUES (1, ?, 2, 1)').bind(new Date(Date.now() - 12 * 60000).toISOString()).run(); },
  // Admin → Operations → Gmail push: set up, on for the owner, four made-up mailboxes, one in each state.
  'gmail-push': async ({env}) => {
    const ago = hours => new Date(Date.now() - hours * 3600000).toISOString(), day = ago(0).slice(0, 10);
    Object.assign(env, {GMAIL_PUSH: 'owner', READY_OWNER: '11111111-2222-4333-8444-555555555555'});
    await env.STATS.prepare("INSERT INTO gmail_push_setup (name, secret, at) VALUES ('model', NULL, ?), ('webhook', 'demo', ?)").bind(ago(30), ago(29.9)).run();
    for (const [n, install, watched, pushed, failed, reads] of [[1, env.READY_OWNER, ago(9), ago(0.2), null, 14], [2, 'demo-install-2', ago(5), ago(20), null, 3], [3, 'demo-install-3', ago(26), ago(27), 'watch 500', 0], [4, 'demo-install-4', null, null, null, 0]]) {
      await env.STATS.prepare('INSERT INTO gmail_push (account, install, watched_at, pushed_at, failed, day, reads, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(`demo-account-${n}`, install, watched, pushed, failed, day, reads, ago(n / 10)).run();
    }
  },
};
